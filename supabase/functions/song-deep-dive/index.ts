// Uncovered song deep-dive engine
// Set OPENAI_API_KEY in Supabase Edge Function secrets. Never put it in the website.
const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Use POST." }, 405);

  const apiKey = Deno.env.get("OPENAI_API_KEY");
  if (!apiKey) return json({ error: "The AI engine is not configured yet. Add the OpenAI secret in Supabase." }, 503);

  try {
    const body = await req.json();
    const title = String(body.title || "").trim().slice(0, 180);
    const artist = String(body.artist || "").trim().slice(0, 180);
    const album = String(body.album || "").trim().slice(0, 180);
    const year = String(body.year || "").trim().slice(0, 12);
    const genre = String(body.genre || "").trim().slice(0, 100);
    if (!title || !artist) return json({ error: "A song title and artist are required." }, 400);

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
 "close_reading": "Discuss imagery, narrative, structure, and lyrical ideas at a high level. Do NOT quote or reproduce lyrics. Do not imply access to full lyrics if not verified.",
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

    const upstream = await fetch("https://api.openai.com/v1/responses", {
      method: "POST",
      headers: { "Authorization": `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "gpt-6.3-astra",
        tools: [{ type: "web_search", search_context_size: "medium" }],
        max_tool_calls: 5,
        input: prompt,
      }),
    });
    const result = await upstream.json();
    if (!upstream.ok) {
      console.error("OpenAI request failed:", result?.error?.message || upstream.status);
      return json({ error: "The research service couldn't complete this request. Please try again later." }, 502);
    }

    const textOutput = result.output_text || "";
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
    try {
      const cleaned = textOutput.replace(/^\s*```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "");
      analysis = JSON.parse(cleaned);
    } catch {
      analysis = { overview: textOutput, background: "", themes: [], close_reading: "", interpretations: [], content_guide: [], confidence_notes: "The response could not be formatted into sections." };
    }
    const sources = [...new Map(annotations.map((s) => [s.url, s])).values()];
    return json({ analysis, sources, generatedAt: new Date().toISOString() });
  } catch (error) {
    console.error("Deep-dive error:", error);
    return json({ error: "Something went wrong while creating this deep-dive." }, 500);
  }
});
