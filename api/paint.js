// The Art Studio — Mr. Paul's painting maker, with Google's Gemini picture AI.
// Three jobs: paint a new picture from the learner's idea (no image sent), make one change to a painting,
// or repaint a painting or selfie in another style. Only happens when the learner taps a button.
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

  if (overLimit(req)) return json(res, 429, { error: "Mr. Paul has painted a lot for you this hour. Please take a short break and try again soon." });
  let body = req.body || {};
  if (typeof body === "string") { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const image = body.image && /^image\/(png|jpeg|webp)$/.test(String(body.image.type || "")) && body.image.data ? body.image : null;
  if (image && String(image.data).length > 4000000) return json(res, 400, { error: "That picture is too big. Try a smaller one." });
  const clean = (v, n) => String(v || "").replace(/\s+/g, " ").trim().slice(0, n);
  const style = clean(body.style, 80);
  const change = clean(body.change, 300);
  const idea = clean(body.idea, 400);
  const extras = (Array.isArray(body.extras) ? body.extras : []).map(x => clean(x, 120)).filter(Boolean).slice(0, 6);
  if (!image && idea.length < 3) return json(res, 400, { error: "Tell Mr. Paul what to paint first." });
  if (image && !style && !change) return json(res, 400, { error: "Pick a painting style first." });
  if (BAD.test([style, change, idea].concat(extras).join(" "))) return json(res, 400, { error: "That can't be painted here. Try something else." });

  const rules = "Keep it family-friendly. If there are people, keep them the same people, fully clothed and natural, and never change their age or body. Absolutely no text, letters, signatures, logos or watermarks anywhere. Do not copy any specific famous painting; make an original picture in the style.";
  const text = !image
    ? `Paint an original ${style || "painterly"} painting of: ${idea}.${extras.length ? " Also include: " + extras.join("; ") + "." : ""} Make it look truly painted in the ${style || "chosen"} style, with that style's typical colors, brushwork or marks, materials and surface. ${look(style)} Use a wide landscape (4:3) composition with one clear main subject, a believable background, and good light and shadow. ${rules}`
    : change
    ? `This picture is a painting${style ? " in the style of " + style : ""}. Make this one change: ${change}. Keep everything else the same, including the subject, the layout and the painting style. ${rules}`
    : `Completely repaint this picture in a different art style: ${style}. Keep the same subject and the same basic layout, so it is clearly the same scene, but throw away the old painting technique entirely: do NOT keep its brushwork, color palette, lighting treatment or surface. The result must look unmistakably like ${style} at first glance, and clearly different from the original. ${look(style)} ${rules}`;
  const parts = image ? [{ text }, { inline_data: { mime_type: image.type, data: image.data } }] : [{ text }];
  const gen = { responseModalities: ["TEXT", "IMAGE"] };
  if (!image) gen.imageConfig = { aspectRatio: "4:3" };
  try {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${IMAGE_MODEL}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": process.env.GEMINI_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts }], generationConfig: gen }),
    });
    const data = await r.json();
    if (!r.ok) { console.error("gemini error:", JSON.stringify(data).slice(0, 400)); return json(res, 502, { error: "The painting couldn't be made this time. Please try again." }); }
    const outParts = (data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts) || [];
    const img = outParts.map(p => p.inlineData || p.inline_data).find(d => d && d.data);
    if (!img) return json(res, 200, { declined: true, error: "Mr. Paul couldn't paint that one. Try wording it a little differently, or pick another style." });
    return json(res, 200, { type: img.mimeType || img.mime_type || "image/png", data: img.data });
  } catch (e) {
    console.error("paint error:", e && e.message);
    return json(res, 502, { error: "The painting couldn't be made this time. Please try again." });
  }
};

// What each style must look like, so a restyle really changes the painting
const LOOKS = {
  "renaissance": "Smooth, invisible brushwork, soft sfumato blending, calm balanced composition, rich earthy colors and glowing natural light, like an oil painting from 1500s Italy.",
  "baroque": "Dramatic chiaroscuro: deep dark shadows and a strong spotlight, rich golds and deep reds, theatrical movement and emotion.",
  "romanticism": "Sweeping, emotional scene with dramatic stormy skies, powerful nature, glowing light breaking through clouds, loose expressive oil paint.",
  "realism": "Honest, everyday look with natural muted colors, careful accurate detail and plain daylight, no glamour or exaggeration.",
  "impressionism": "Short broken dabs of pure color side by side, shimmering natural light, soft edges, colorful shadows in blues and purples.",
  "pointillism": "Made entirely of tiny separate dots of pure color that blend in the eye; no lines or blended strokes anywhere.",
  "post-impressionism": "Thick, bold, swirling or directional brushstrokes, strong outlines, vivid unnatural colors and a personal, expressive, almost rhythmic surface.",
  "cubism": "Broken into flat geometric planes and angular facets, shown from several viewpoints at once, muted browns, grays and ochres, sharp edges.",
  "surrealism": "Dreamlike and strange but painted very smoothly and realistically: impossible scale, floating or melting objects, long shadows, eerie clear light.",
  "abstract expressionism": "Wild, energetic gestural paint: big drips, splatters and slashing strokes, bold color fields; the subject only loosely suggested.",
  "pop art": "Flat bold primary colors, thick black comic-book outlines, Ben-Day halftone dots, high contrast, graphic poster look with no soft blending.",
  "watercolor": "Transparent watery washes, soft bleeding edges, white paper showing through for highlights, light airy colors, visible paper texture.",
  "oil painting": "Rich, buttery oil paint with visible thick strokes and texture, deep saturated colors and glossy depth on canvas.",
  "charcoal": "Black and white charcoal drawing only, no color at all: smudged soft shading, strong dark blacks, rough paper texture, loose sketchy lines.",
  "pastel": "Soft chalky pastel sticks on toned paper: powdery texture, gentle blended colors, visible strokes and paper grain.",
  "cartoonish": "Bright cheerful cartoon illustration: simple rounded shapes, clean bold outlines, flat bright colors, friendly and playful.",
};
function look(style) { const k = String(style || "").toLowerCase().replace(/\s*\(.*\)\s*/g, "").trim(); return LOOKS[k] ? "Signs of " + style + " to show clearly: " + LOOKS[k] : ""; }

// Per-visitor limit: paintings per hour (each one is a paid picture)
const HOURLY_LIMIT = Number(process.env.PAINT_HOURLY_LIMIT || 40);
const hits = new Map();
function overLimit(req) {
  const ip = String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() || "x";
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 3600e3);
  if (list.length >= HOURLY_LIMIT) { hits.set(ip, list); return true; }
  list.push(now); hits.set(ip, list);
  if (hits.size > 20000) hits.clear();
  return false;
}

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
