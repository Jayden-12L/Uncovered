// Uncovered song deep-dive engine
// Required Supabase Edge Function secrets:
// GROQ_API_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
// Never put these secrets in the website or public GitHub frontend.

const corsHeaders = {
  "Access-Control-Allow-Origin": "https://jayden-12l.github.io",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}


// Serialize MusicBrainz calls inside each warm function instance.
let musicBrainzQueue: Promise<unknown> = Promise.resolve();
let lastMusicBrainzRequestAt = 0;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  const apiKey = Deno.env.get("GROQ_API_KEY");
  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  try {
    const body = await req.json();
    const title = String(body.title || "").trim().slice(0, 180);
    const artist = String(body.artist || "").trim().slice(0, 180);
    const album = String(body.album || "").trim().slice(0, 180);
    const year = String(body.year || "").trim().slice(0, 12);
    const genre = String(body.genre || "").trim().slice(0, 100);
    if (!title || !artist) return json({ error: "A song title and artist are required." }, 400);

    // Credits are fetched server-side so MusicBrainz receives an identifiable User-Agent
    // and requests are spaced to respect its one-request-per-second limit.
    if (body.action === "credits") {
      const headers = {
        "Accept": "application/json",
        "User-Agent": "Uncovered/1.1 (https://jayden-12l.github.io/Uncovered/)",
      };
      const cacheKey = await sha256((title + "|" + artist).toLowerCase());
      const cacheUrl = supabaseUrl && serviceRoleKey
        ? supabaseUrl.replace(/\/$/, "") + "/rest/v1/musicbrainz_credit_cache?cache_key=eq." + cacheKey + "&select=payload,expires_at&limit=1"
        : "";
      // A successful lookup is cached in Supabase so repeat searches do not hit MusicBrainz.
      if (cacheUrl) {
        try {
          const cachedResponse = await fetch(cacheUrl, { headers: { apikey: serviceRoleKey!, Authorization: "Bearer " + serviceRoleKey! } });
          if (cachedResponse.ok) {
            const rows = await cachedResponse.json();
            if (rows[0]?.payload && rows[0]?.expires_at && new Date(rows[0].expires_at).getTime() > Date.now()) {
              return json(rows[0].payload);
            }
          }
        } catch (error) {
          console.warn("Credits cache read skipped:", error);
        }
      }

      const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
      const retryDelay = (response: Response, attempt: number) => {
        const retryAfter = response.headers.get("retry-after");
        if (retryAfter) {
          const seconds = Number(retryAfter);
          if (Number.isFinite(seconds)) return Math.min(30000, Math.max(1100, seconds * 1000));
          const date = Date.parse(retryAfter);
          if (Number.isFinite(date)) return Math.min(30000, Math.max(1100, date - Date.now()));
        }
        return Math.min(12000, 1800 * (2 ** attempt)) + Math.floor(Math.random() * 500);
      };
      // Serialize requests within this running Edge Function instance and keep at least
      // 1.1 seconds between MusicBrainz calls, as required by its API policy.
      const requestMusicBrainz = async (url: string) => {
        const task = musicBrainzQueue.then(async () => {
          for (let attempt = 0; attempt < 4; attempt++) {
            const spacing = Math.max(0, 1100 - (Date.now() - lastMusicBrainzRequestAt));
            if (spacing) await sleep(spacing);
            lastMusicBrainzRequestAt = Date.now();
            const response = await fetch(url, { headers });
            if (response.ok) return response;
            const retryable = [429, 500, 502, 503, 504].includes(response.status);
            if (!retryable || attempt === 3) return response;
            const delay = retryDelay(response, attempt);
            console.warn("MusicBrainz temporary response:", response.status, "retrying after", delay, "ms");
            await sleep(delay);
          }
          throw new Error("MusicBrainz request attempts exhausted.");
        });
        musicBrainzQueue = task.then(() => undefined, () => undefined);
        return task;
      };

      const terms = 'recording:"' + title.replace(/["\\]/g, " ") + '" AND artist:"' + artist.replace(/["\\]/g, " ") + '"';
      const searchUrl = "https://musicbrainz.org/ws/2/recording/?query=" + encodeURIComponent(terms) + "&fmt=json&limit=5";
      const searchResponse = await requestMusicBrainz(searchUrl);
      if (!searchResponse.ok) {
        console.error("MusicBrainz search failed:", searchResponse.status);
        return json({ error: "MusicBrainz recording search failed (HTTP " + searchResponse.status + "). Please try again shortly." }, 502);
      }
      const searchData = await searchResponse.json();
      const match = (searchData.recordings || []).sort((a: any, b: any) => (b.score || 0) - (a.score || 0))[0];
      if (!match?.id) return json({ credits: [], artistCredit: artist, release: "", recordingUrl: "" });

      const detailUrl = "https://musicbrainz.org/ws/2/recording/" + encodeURIComponent(match.id) + "?inc=artist-credits+releases+work-rels+work-level-rels+artist-rels&fmt=json";
      const detailResponse = await requestMusicBrainz(detailUrl);
      if (!detailResponse.ok) {
        console.error("MusicBrainz detail lookup failed:", detailResponse.status);
        return json({ error: "MusicBrainz credit details failed (HTTP " + detailResponse.status + "). Please try again shortly." }, 502);
      }
      const detail = await detailResponse.json();
      const creditTypes = ["composer", "lyricist", "writer", "producer", "engineer", "arranger"];
      const credits: { type: string; name: string }[] = [];
      const workIds = new Set<string>();
      const addCredit = (type: string, name: string) => {
        if (name && creditTypes.some((t) => type.toLowerCase().includes(t))) {
          credits.push({ type, name });
        }
      };
      const collectRelations = (relations: any[]) => {
        for (const rel of relations || []) {
          addCredit(rel.type || "", rel.artist?.name || rel.label?.name || "");
          // MusicBrainz often returns the linked work's MBID but not its artist
          // relationships. Fetch each work directly below to retrieve writers.
          if (rel.work?.id) workIds.add(rel.work.id);
          if (rel.work?.relations) collectRelations(rel.work.relations);
        }
      };

      // First use relationships attached directly to the recording.
      collectRelations(detail.relations || []);

      // MusicBrainz sometimes exposes useful recording/work relationships only
      // when the recording is expanded through one of its releases.
      const normalizeCreditText = (value: string) =>
        value.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
      const normalizedSongTitle = normalizeCreditText(title);
      const candidateReleases = [...(detail.releases || [])];

      // The recording search result may omit the best-documented album release.
      // Search by the selected album + artist as a second route to its track credits.
      if (album) {
        const releaseTerms = 'release:"' + album.replace(/["\\\\]/g, " ") +
          '" AND artist:"' + artist.replace(/["\\\\]/g, " ") + '"';
        const releaseSearchUrl = "https://musicbrainz.org/ws/2/release/?query=" +
          encodeURIComponent(releaseTerms) + "&fmt=json&limit=5";
        try {
          const releaseSearchResponse = await requestMusicBrainz(releaseSearchUrl);
          if (releaseSearchResponse.ok) {
            const releaseSearchData = await releaseSearchResponse.json();
            const knownReleaseIds = new Set(candidateReleases.map((r: any) => r.id));
            for (const release of releaseSearchData.releases || []) {
              if (release.id && !knownReleaseIds.has(release.id)) {
                candidateReleases.push(release);
                knownReleaseIds.add(release.id);
              }
            }
          } else {
            console.warn("MusicBrainz album release search skipped:", releaseSearchResponse.status);
          }
        } catch (error) {
          console.warn("MusicBrainz album release search failed; continuing:", error);
        }
      }

      candidateReleases.sort((a: any, b: any) => {
        const albumNeedle = normalizeCreditText(album);
        if (!albumNeedle) return 0;
        const aTitle = normalizeCreditText(a.title || "");
        const bTitle = normalizeCreditText(b.title || "");
        const aMatch = aTitle.includes(albumNeedle) || albumNeedle.includes(aTitle);
        const bMatch = bTitle.includes(albumNeedle) || albumNeedle.includes(bTitle);
        return Number(bMatch) - Number(aMatch);
      });
      candidateReleases.splice(12);
      for (const releaseSummary of candidateReleases) {
        if (!releaseSummary.id) continue;
        const releaseUrl = "https://musicbrainz.org/ws/2/release/" +
          encodeURIComponent(releaseSummary.id) +
          "?inc=recordings+artist-credits+recording-level-rels+work-rels+work-level-rels+artist-rels+label-rels&fmt=json";
        try {
          const releaseResponse = await requestMusicBrainz(releaseUrl);
          if (!releaseResponse.ok) {
            console.warn("MusicBrainz release lookup skipped:", releaseResponse.status);
            continue;
          }
          const releaseDetail = await releaseResponse.json();

          // Only collect recording relationships from the exact matched recording,
          // not credits belonging to unrelated tracks on the same album.
          for (const medium of releaseDetail.media || []) {
            for (const track of medium.tracks || []) {
              const trackRecording = track.recording || {};
              const trackTitle = track.title || trackRecording.title || "";
              const sameRecording = trackRecording.id === match.id;
              const sameExactTitle = normalizeCreditText(trackTitle) === normalizedSongTitle;
              const trackArtistCredit = (track["artist-credit"] || trackRecording["artist-credit"] || [])
                .map((x: any) => x.name || x.artist?.name || "")
                .filter(Boolean)
                .join(" ");
              const normalizedTrackArtist = normalizeCreditText(trackArtistCredit);
              const normalizedRequestedArtist = normalizeCreditText(artist);
              const artistMatches = !normalizedTrackArtist ||
                normalizedTrackArtist.includes(normalizedRequestedArtist) ||
                normalizedRequestedArtist.includes(normalizedTrackArtist);
              // Some MusicBrainz releases link the same titled track to a different
              // recording MBID. Fall back to exact title + compatible artist credit.
              if (sameRecording || (sameExactTitle && artistMatches)) {
                collectRelations(trackRecording.relations || []);
                collectRelations(track.relations || []);
              }
            }
          }

          // Release-level relationships can include production/engineering credits
          // for the release itself. They are retained with their MusicBrainz relation type.
          collectRelations(releaseDetail.relations || []);
        } catch (error) {
          console.warn("MusicBrainz release lookup failed; continuing:", error);
        }
      }
      // Work-level songwriter credits are returned by a separate Work lookup.
      // MusicBrainz docs specify inc=artist-rels for writers on a work.
      for (const workId of workIds) {
        try {
          const workUrl = "https://musicbrainz.org/ws/2/work/" +
            encodeURIComponent(workId) + "?inc=artist-rels&fmt=json";
          const workResponse = await requestMusicBrainz(workUrl);
          if (!workResponse.ok) {
            console.warn("MusicBrainz work lookup skipped:", workResponse.status, workId);
            continue;
          }
          const workDetail = await workResponse.json();
          collectRelations(workDetail.relations || []);
        } catch (error) {
          console.warn("MusicBrainz work lookup failed; continuing:", workId, error);
        }
      }

      const unique = [...new Map(credits.map((x) => [(x.type + "|" + x.name).toLowerCase(), x])).values()];
      const artistCredit = (detail["artist-credit"] || []).map((x: any) => x.name || x.artist?.name).filter(Boolean).join(", ");
      const release = (detail.releases || [])[0]?.title || "";
      const result = { credits: unique, artistCredit: artistCredit || artist, release, recordingUrl: "https://musicbrainz.org/recording/" + match.id };
      // Cache positive results for 30 days to avoid repeat API calls.
      if (cacheUrl && unique.length) {
        try {
          await fetch(supabaseUrl!.replace(/\/$/, "") + "/rest/v1/musicbrainz_credit_cache", {
            method: "POST",
            headers: { apikey: serviceRoleKey!, Authorization: "Bearer " + serviceRoleKey!, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates,return=minimal" },
            body: JSON.stringify({ cache_key: cacheKey, payload: result, expires_at: new Date(Date.now() + 30 * 86400000).toISOString() }),
          });
        } catch (error) { console.warn("Credits cache write skipped:", error); }
      }
      return json(result);
    }

    // Only the AI deep-dive path needs Groq and the service-role key.
    // Keep the MusicBrainz credits path independent of AI/rate-limit secrets.
    if (!apiKey || !supabaseUrl || !serviceRoleKey) {
      return json({ error: "The AI engine is not fully configured. Check the Supabase function secrets." }, 503);
    }

    // Use a hashed client IP so the rate-limit table does not store raw IP addresses.
    const forwardedFor = req.headers.get("x-forwarded-for") || "";
    const clientIp = req.headers.get("cf-connecting-ip") || forwardedFor.split(",")[0].trim() || "unknown";
    const ipHash = await sha256(clientIp + (Deno.env.get("RATE_LIMIT_SALT") || serviceRoleKey));
    const limitResponse = await fetch(supabaseUrl.replace(/\/$/, "") + "/rest/v1/rpc/consume_deep_dive_slot", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": serviceRoleKey,
        "Authorization": "Bearer " + serviceRoleKey,
      },
      body: JSON.stringify({ p_ip_hash: ipHash, p_limit: 8, p_window_minutes: 60 }),
    });
    if (!limitResponse.ok) {
      console.error("Rate-limit check failed:", limitResponse.status);
      return json({ error: "The service is temporarily unavailable. Please try again later." }, 503);
    }
    if (await limitResponse.json() !== true) {
      return json({ error: "You've reached the temporary deep-dive limit. Please try again in an hour." }, 429);
    }

    const prompt = `Create a thoughtful, accurate music deep-dive for this song:
Title: ${title}
Artist: ${artist}
Album: ${album || "Unknown"}
Release year: ${year || "Unknown"}
Genre: ${genre || "Unknown"}

Use web research. Prefer primary sources: artist/songwriter interviews, official artist or label pages, reputable music journalism, and reliable music reference sources. Research the exact song; do not confuse it with another track or similarly named song.

Return ONLY valid JSON with these keys:
{
 "overview": "A compelling 2-3 sentence reading of what makes this song interesting beneath the surface.",
 "background": "Only documented context that genuinely helps explain the song: its creation, inspiration, release-era context, or story. If reliable information is unavailable, say so.",
 "themes": [{"name":"specific theme","analysis":"thoughtful original analysis explaining how the song develops this theme"}],
 "close_reading": "A detailed, original close reading of the song’s lyrical ideas: imagery, metaphors, symbols, contrasts, narrative voice, emotional shifts, repetition, and structure. Explain how the parts connect. Never quote or reproduce lyrics.",
 "interpretations": [{"reading":"a distinct, thoughtful interpretation","reasoning":"specific clues in the song that support this reading, plus what remains uncertain"}],
 "cleanliness_rating": {
   "score": 1, // Return an integer from 1 to 5, or null only when there is no reasonable basis to estimate.
   "reasoning": "Briefly explain the rating based on verified profanity, sexual innuendo, and mature lyrical themes. Keep it neutral and non-graphic. Do not rate the artist or listener.",
   "confidence": "High, medium, low, or unable to verify; reflect how much of the song's content could actually be checked."
 },
 "explicit_language": {
   "level": "None, mild, moderate, or strong; use 'Unable to verify' if reliable evidence is insufficient",
   "words": ["briefly list only profanity or vulgar terms you can confidently verify are actually used; otherwise return an empty array"],
   "context": "Explain where the language functions in the song's tone or message without quoting any lyric; if uncertain, say so.",
   "impact": "Explain whether the language adds emphasis, emotion, humor, realism, or another effect; avoid assuming intent.",
   "clean_version": "Mention an officially documented clean/radio edit only when verified; otherwise say not verified."
 },
 "content_guide": ["brief, neutral advisories only when supported by sources or clearly apparent in the work; otherwise say no reliable advisory found"],
 "confidence_notes": "Clearly separate documented facts from your interpretation. Explain what evidence supports the reading and what cannot be confirmed."
}

Rules:
- Prioritize meaningful interpretation over generic biography or surface-level summaries.
- Make each theme and interpretation specific to this song, not interchangeable observations that could fit any song.
- Ground interpretations in imagery, contrasts, narrative perspective, repetition, and changes in tone, without quoting lyrics.
- Offer multiple plausible readings when the song supports them; do not force a single definitive meaning.
- Separate documented facts from interpretations.
- Never claim to know a songwriter's private intention unless a reliable source explicitly documents what they said.
- Do not invent interviews, quotes, credits, dates, or events. Cite sources for factual background and distinguish sourced facts from analysis.
- If sources disagree, mention the uncertainty.
- For explicit_language, identify individual profanity/vulgar terms only when you can confidently verify they occur in this exact recording from reliable accessible evidence; never infer words from the artist, genre, title, or an explicit label. If you cannot verify the language, set level to "Unable to verify", words to [], and explain the limitation in context.
- For cleanliness_rating, provide a best-effort estimate on the 1–5 scale when you have a reasonable basis from reliable song-specific knowledge, reputable content descriptions, or well-established familiarity with the exact song. Consider profanity, sexual innuendo, and mature lyrical themes together; a song can be clean of swear words but still be suggestive. Base the score on the actual song, not its genre, artist, popularity, or platform label. Do not claim that every lyric was independently verified. If you have a reasonable basis but incomplete evidence, still give the estimate and set confidence to "low" or "medium", explaining the limitation. Use score null only if the song identity is ambiguous or you genuinely have no song-specific basis to estimate.
- Keep the explanation neutral, brief, and non-graphic; this is an informational content estimate, not an official rating.
- Do not quote lyric lines or provide surrounding lyric text. A short list of isolated profanity terms is allowed only when verified; keep the discussion neutral and non-graphic.
- Do not claim a clean/radio edit exists unless you can verify it from a reliable source.
- Do not include copyrighted lyrics or long quotations.
- Keep the writing accessible, nuanced, and non-graphic.
- Content guide is informational, not an official age rating.`;

    const upstream = await fetch("https://api.groq.com/openai/v1/responses", {
      method: "POST",
      headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "openai/gpt-oss-20b",
        tools: [{ type: "browser_search" }],
        tool_choice: "required",
        reasoning: { effort: "low" },
        input: prompt,
      }),
    });
    const result = await upstream.json();
    if (!upstream.ok) {
      console.error("Groq request failed:", result?.error?.message || upstream.status);
      return json({ error: "The research service couldn't complete this request. Please try again later." }, 502);
    }

    const textOutput = result.output_text || (result.output || [])
      .filter((item: any) => item.type === "message")
      .flatMap((item: any) => item.content || [])
      .filter((part: any) => part.type === "output_text" || part.type === "text")
      .map((part: any) => part.text || "")
      .join("\n");
    const annotations = [];
    for (const item of (result.output || [])) {
      if (item.type !== "message") continue;
      for (const part of (item.content || [])) {
        for (const annotation of (part.annotations || [])) {
          if (annotation.type === "url_citation" && annotation.url) {
            annotations.push({ title: annotation.title || annotation.url, url: annotation.url });
          }
        }
      }
    }
    let analysis;
    const candidates = [
      textOutput.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim(),
    ];
    // Some model responses include a short preface or trailing note around the JSON.
    // Try each balanced object rather than treating the whole response as JSON.
    for (const candidate of candidates) {
      try { analysis = JSON.parse(candidate); break; } catch { /* try extracting an object below */ }
    }
    if (!analysis) {
      for (let start = textOutput.indexOf("{"); start !== -1 && !analysis; start = textOutput.indexOf("{", start + 1)) {
        let depth = 0;
        let inString = false;
        let escaped = false;
        for (let i = start; i < textOutput.length; i++) {
          const ch = textOutput[i];
          if (inString) {
            if (escaped) escaped = false;
            else if (ch === "\\\\") escaped = true;
            else if (ch === '"') inString = false;
          } else {
            if (ch === '"') inString = true;
            else if (ch === "{") depth++;
            else if (ch === "}" && --depth === 0) {
              try {
                const parsed = JSON.parse(textOutput.slice(start, i + 1));
                if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) analysis = parsed;
              } catch { /* continue searching */ }
              break;
            }
          }
        }
      }
    }
    if (!analysis || typeof analysis !== "object") {
      console.error("Could not parse structured deep-dive output:", textOutput.slice(0, 1200));
      return json({ error: "The research service returned an unexpected format. Please try again." }, 502);
    }
    const sources = [...new Map(annotations.map((s) => [s.url, s])).values()];
    return json({ analysis, sources, generatedAt: new Date().toISOString() });
  } catch (error) {
    console.error("Deep-dive error:", error);
    return json({ error: "Something went wrong while creating this deep-dive." }, 500);
  }
});
