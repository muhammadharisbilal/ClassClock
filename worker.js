// Cloudflare Worker: keeps the Gemini key on the server.
// Add the key in the Worker's settings as a Secret named GEMINI_API_KEY.
const SITE = "https://muhammadharisbilal.github.io";
const MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];

export default {
  async fetch(request, env) {
    const cors = {
      "Access-Control-Allow-Origin": SITE,
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Content-Type"
    };
    const reply = (body, status) => new Response(body, { status, headers: { ...cors, "Content-Type": "application/json" } });
    if (request.headers.get("Origin") !== SITE) return reply('{"error":{"message":"Not allowed"}}', 403);
    if (request.method === "OPTIONS") return new Response(null, { headers: cors });
    const model = new URL(request.url).searchParams.get("model");
    if (request.method !== "POST" || !MODELS.includes(model)) return reply('{"error":{"message":"Bad request"}}', 400);
    const body = await request.text();
    if (body.length > 6_000_000) return reply('{"error":{"message":"Picture too large"}}', 413);
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
      body
    });
    return reply(res.body, res.status);
  }
};
