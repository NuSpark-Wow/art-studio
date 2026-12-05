// Photo Styling Room — repaints the learner's photo in a painting style, or changes one thing in it,
// with Google's Gemini picture AI, right on the page. Only happens when the learner taps a button.
// Nothing is saved: the picture comes straight back to the page.
//
// Vercel settings:
//   GEMINI_API_KEY        required (your Google AI Studio key)
//   GEMINI_IMAGE_MODEL    optional (default gemini-2.5-flash-image)

const IMAGE_MODEL = process.env.GEMINI_IMAGE_MODEL || "gemini-2.5-flash-image";
const BAD = /\b(nude|naked|nsfw|sex|sexy|erotic|lingerie|undress|corpse|gore|blood|weapon|gun|bomb|explosive|execution|torture|drug)\b/i;

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "OPTIONS") { res.statusCode = 204; return res.end(); }
  if (req.method !== "POST") return json(res, 405, { error: "Method not allowed" });
  if (!(await require("./_lwgate")(req, res, "art-studio"))) return;
  if (!allowedRequest(req)) return json(res, 403, { error: "not_allowed", message: "This tool only works on NuSpark websites." });
  if (!process.env.GEMINI_API_KEY) return json(res, 500, { error: "Painting with AI isn't set up yet." });

  let body = req.body || {};
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const image = body.image && /^image\/(png|jpeg|webp)$/.test(String(body.image.type || "")) && body.image.data ? body.image : null;
  if (!image) return json(res, 400, { error: "Upload a photo first." });
  if (String(image.data).length > 4000000) return json(res, 400, { error: "That photo is too big. Try a smaller one." });
  const style = String(body.style || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const change = String(body.change || "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!style && !change) return json(res, 400, { error: "Pick a painting style first." });
  if (BAD.test(style + " " + change)) return json(res, 400, { error: "That can't be painted here. Try something else." });

  const rules = "Keep it family-friendly. If there are people, keep them the same people, fully clothed and natural, and never change their age or body. Absolutely no text, letters, signatures, logos or watermarks anywhere. Do not copy any specific famous painting; make an original picture in the style.";
  const text = change
    ? `This picture is a painting${style ? " in the style of " + style : ""}. Make this one change: ${change}. Keep everything else the same, including the subject, the layout and the painting style. ${rules}`
    : `Repaint this photo as a ${style} painting. Keep the same subject, layout and composition, so it is clearly the same scene, but make it look truly painted in the ${style} style, with that style's colors, brushwork and materials. ${rules}`;
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_MODEL}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": process.env.GEMINI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text }, { inline_data: { mime_type: image.type, data: image.data } }] }], generationConfig: { responseModalities: ["TEXT", "IMAGE"] } }),
    });
    const data = await r.json();
    if (!r.ok) { console.error("gemini error:", JSON.stringify(data).slice(0, 400)); return json(res, 502, { error: "The painting couldn't be made this time. Please try again." }); }
    const outParts = (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
    const img = outParts.map(p => p.inlineData || p.inline_data).find(d => d && d.data);
    if (!img) return json(res, 200, { declined: true, error: "The picture AI couldn't paint this one. Try another photo or style." });
    return json(res, 200, { type: img.mimeType || img.mime_type || "image/png", data: img.data });
  } catch (e) {
    console.error("paint error:", e && e.message);
    return json(res, 502, { error: "The painting couldn't be made this time. Please try again." });
  }
};

function json(res, code, obj) {
  res.statusCode = code;
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(obj));
}

// ---------- website lock (same as the rest of this tool) ----------
function allowedRequest(req) {
  if (String(process.env.LOCK_OFF || "") === "1") return true;
  const sites = ["nusparkpublishing.com", "nusparkmarketing.com", "nusparklearnwow.com"]
    .concat(String(process.env.ALLOWED_SITES || "").split(",").map(s => s.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")).filter(Boolean));
  const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").toLowerCase().split(":")[0];
  const ok = u => {
    try {
      const h = new URL(u).hostname.toLowerCase();
      return h === host || h === "localhost" || h === "127.0.0.1" || sites.some(d => h === d || h.endsWith("." + d));
    } catch (e) { return false; }
  };
  const origin = req.headers.origin, ref = req.headers.referer || req.headers.referrer;
  if (origin && origin !== "null") return ok(origin);
  if (ref) return ok(ref);
  return false;
}
