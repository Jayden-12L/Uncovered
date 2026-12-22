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
        "User-Agent": "Uncovered/1.0 (https://jayden-12l.github.io/Uncovered/)",
      };
      const terms = 'recording:"' + title.replace(/["\\]/g, " ") + '" AND artist:"' + artist.replace(/["\\]/g, " ") + '"';
      const searchUrl = "https://musicbrainz.org/ws/2/recording/?query=" + encodeURIComponent(terms) + "&fmt=json&limit=5";
      const searchResponse = await fetch(searchUrl, { headers });
      if (!searchResponse.ok) {
        console.error("MusicBrainz search failed:", searchResponse.status);
        return json({ error: "MusicBrainz recording search failed (HTTP " + searchResponse.status + "). Please try again shortly." }, 502);
      }
      const searchData = await searchResponse.json();
      const match = (searchData.recordings || []).sort((a: any, b: any) => (b.score || 0) - (a.score || 0))[0];
      if (!match?.id) return json({ credits: [], artistCredit: artist, release: "", recordingUrl: "" });

      const detailUrl = "https://musicbrainz.org/ws/2/recording/" + encodeURIComponent(match.id) + "?inc=artist-credits+releases+work-level-rels+artist-rels&fmt=json";
      let detailResponse: Response | null = null;
      // Allow extra time between requests and retry transient MusicBrainz throttling/server errors.
      for (let attempt = 0; attempt < 3; attempt++) {
        await new Promise((resolve) => setTimeout(resolve, attempt === 0 ? 1600 : 2200 * attempt));
        detailResponse = await fetch(detailUrl, { headers });
        if (detailResponse.ok) break;
        const retryable = [429, 500, 502, 503, 504].includes(detailResponse.status);
        if (!retryable || attempt === 2) break;
      }
      if (!detailResponse?.ok) {
        const status = detailResponse?.status ?? "no response";
        console.error("MusicBrainz detail lookup failed:", status);
        return json({ error: "MusicBrainz credit details failed (HTTP " + status + "). Please try again shortly." }, 502);
      }
      const detail = await detailResponse.json();
      const relations = detail.relations || [];
      const creditTypes = ["composer", "lyricist", "writer", "producer", "engineer", "arranger"];
      const credits: { type: string; name: string }[] = [];
      relations.forEach((rel: any) => {
        const type = (rel.type || "").toLowerCase();
        const person = rel.artist?.name || rel.work?.title;
        if (person && creditTypes.some((t) => type.includes(t))) credits.push({ type: rel.type, name: person });
        (rel.work?.relations || []).forEach((wr: any) => {
          if (wr.artist?.name && creditTypes.some((t) => (wr.type || "").toLowerCase().includes(t))) credits.push({ type: wr.type, name: wr.artist.name });
        });
      });
      const unique = [...new Map(credits.map((x) => [(x.type + "|" + x.name).toLowerCase(), x])).values()];
      const artistCredit = (detail["artist-credit"] || []).map((x: any) => x.name || x.artist?.name).filter(Boolean).join(", ");
      const release = (detail.releases || [])[0]?.title || "";
      return json({ credits: unique, artistCredit: artistCredit || artist, release, recordingUrl: "https://musicbrainz.org/recording/" + match.id });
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
 "overview": "2-3 sentence introduction",
 "background": "What is documented about the song's creation, context, or inspiration. If no reliable information is found, say so plainly. Never invent artist intentions.",
 "themes": [{"name":"theme","analysis":"original analysis in your own words"}],
 "close_reading": "Discuss imagery, narrative, structure, and lyrical ideas at a high level. Do NOT quote or reproduce lyrics.",
 "interpretations": [{"reading":"possible interpretation","reasoning":"why this reading is plausible"}],
 "content_guide": ["brief, neutral advisories only when supported by sources or clearly apparent in the work; otherwise say no reliable advisory found"],
 "confidence_notes": "Explain what is confirmed versus interpretive, and note important information that could not be verified."
}

Rules:
- Separate documented facts from interpretations.
- Do not claim to know the songwriter's private intention.
- Do not invent interviews, quotes, credits, dates, or events.
- If sources disagree, mention the uncertainty.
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
