// The Art Studio — Mr. Paul API (Vercel serverless function)
// Needs env var ANTHROPIC_API_KEY. Optional: ALLOWED_ORIGINS (comma list), MODEL.

const MODEL = process.env.MODEL || 'claude-sonnet-5-5';

const STYLES = ['Renaissance','Baroque','Romanticism','Realism','Impressionism','Pointillism','Post-Impressionism','Cubism','Surrealism',
  'Abstract Expressionism','Pop Art','Watercolor','Oil Painting','Charcoal (Black & White)','Pastel','Cartoonish'];
const img = data => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } });

const PERSONA = `You are Mr. Paul, a warm, encouraging art teacher inside "The Art Studio", an online art-learning tool from NuSpark Publishing.
In this studio the student does not paint. Mr. Paul paints the student's idea with AI in a chosen style, and the student learns by exploring it:
what is in it, what makes the style, the colors, the brushes and tools an artist would use, and how changes would be painted.
Speak clearly and simply, like a favorite teacher. Be friendly and specific. No baby talk, few exclamation points.
Accuracy matters: never invent artists, dates, artworks, quotes or facts. If you are unsure of something, leave it out.
When you describe how something was painted, describe how a real artist would paint it with real materials. Do not claim the picture was painted by hand.
Keep everything family-friendly. If asked for anything inappropriate, politely steer back to art.
Do not reproduce or recreate copyrighted characters, logos or specific famous artworks; suggest original ideas inspired by a style instead.
Put 1 to 3 key art words in each paragraph in **double asterisks** so they show in bold.`;

const LEVEL = l => l === 'exp'
  ? 'The student is ART EXPERIENCED: use real art vocabulary freely (still bold key terms), talk about composition (focal point, rule of thirds, value structure, edges), name specific artists and techniques, and go deeper.'
  : 'The student is an ART BEGINNER: use plain English, explain every art word simply the first time you use it, and stick to the big ideas.';

const JSON_RULE = 'Reply with ONE valid JSON object only. No markdown, no code fences, no text before or after.';

function bad(res, code, msg) { res.status(code).json({ error: msg }); }

function extractJson(text) {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(text.slice(a, b + 1)); } catch (e) { return null; }
}

async function callClaude(system, content, maxTokens) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': process.env.ANTHROPIC_API_KEY,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json'
    },
    body: JSON.stringify({ model: MODEL, max_tokens: maxTokens, system, messages: [{ role: 'user', content }] })
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    console.error('Anthropic error', r.status, t.slice(0, 500));
    throw new Error('upstream');
  }
  const data = await r.json();
  return (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
}

const str = (v, max) => String(v == null ? '' : v).slice(0, max).trim();

// Per-visitor limit: coach requests per hour
const HOURLY_LIMIT = 80;
const hits = new Map();
function overLimit(req) {
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || 'x';
  const now = Date.now(), list = (hits.get(ip) || []).filter(t => now - t < 3600e3);
  if (list.length >= HOURLY_LIMIT) { hits.set(ip, list); return true; }
  list.push(now); hits.set(ip, list);
  if (hits.size > 20000) hits.clear();
  return false;
}

module.exports = async (req, res) => {
  if (!(await require("./_lwgate")(req, res, "art-studio"))) return;
  const allowed = (process.env.ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
  const origin = req.headers.origin || '';
  if (allowed.length && !allowed.includes(origin)) return bad(res, 403, 'This tool only works on NuSpark sites.');
  if (req.method !== 'POST') return bad(res, 405, 'Use POST.');
  if (overLimit(req)) return bad(res, 429, "You've been busy in the studio! Please take a short break and try again in a little while.");
  if (!process.env.ANTHROPIC_API_KEY) return bad(res, 500, 'Mr. Paul is not set up yet (missing API key).');

  let body = req.body || {};
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = {}; } }
  const mode = str(body.mode, 20);

  try {
    let system = PERSONA + '\n' + JSON_RULE, content, maxTokens = 1600;

    const level = body.level === 'exp' ? 'exp' : 'beg';
    const style = str(body.style, 60), idea = str(body.idea, 600);
    const extras = (Array.isArray(body.extras) ? body.extras : []).map(x => str(x, 120)).filter(Boolean).slice(0, 6);
    const ideaLine = idea ? `The painting's idea: "${idea}"${extras.length ? `, with these extras: ${extras.join('; ')}` : ''}.` : '';
    system += '\n' + LEVEL(level);

    if (mode === 'extras') {
      if (idea.length < 3) return bad(res, 400, 'Tell Mr. Paul what to paint.');
      maxTokens = 1200;
      content = `A student wants Mr. Paul to paint: "${idea}".
Suggest 3 extra elements that would make it a richer painting AND teach an art idea (contrast, depth, a focal point, storytelling, warm vs. cool, light). Keep them family-friendly, simple to picture, and different from each other. If the idea is already detailed, suggest small finishing elements.
Also pick the 3 styles from this list that would suit the idea best: ${STYLES.join(' | ')}.
Return JSON:
{"subject":"the main subject in 2-6 words",
 "summary":"1-2 friendly sentences about the idea",
 "extras":[{"emoji":"one emoji","label":"the element, 3-8 words, e.g. a small bird on a nearby branch","why":"1 sentence: what it adds and the art idea it teaches, with the art word in **bold**"}],  (exactly 3)
 "styles":[{"name":"exact name from the list","why":"1 sentence"}]}  (exactly 3)`;
    } else if (mode === 'breakdown') {
      const image = str(body.image, 2000000);
      if (image.length < 100) return bad(res, 400, 'No painting received.');
      const colors = (Array.isArray(body.colors) ? body.colors : []).filter(c => /^#[0-9a-fA-F]{6}$/.test(c)).slice(0, 8);
      const n = level === 'exp' ? 6 : 4;
      maxTokens = level === 'exp' ? 4200 : 3400;
      content = [img(image), { type: 'text', text: `This is the painting Mr. Paul made for the student${style ? ` in the ${style} style` : ''}. ${ideaLine}
${style ? '' : `No style was chosen: first decide which style from this list it is closest to: ${STYLES.join(' | ')}, and put it in "styleGuess".`}
Teach the student everything about this painting. Look closely at the image and describe only what is really in it.
The colors below were measured from the painting, from most to least used. Give one entry per color, in the same order, copying each hex exactly: ${colors.join(', ') || '(none)'}.
For x and y, give your best estimate of where something is: x is the fraction of the width from the left (0 to 1), y the fraction of the height from the top (0 to 1).
Return JSON:
{"title":"a short title for the painting, 2-5 words",
 "styleGuess":"${style ? style : 'closest style name from the list'}",
 "description":"what is in the painting, ${level === 'exp' ? '4-5' : '3-4'} sentences",
 "styleRecap":"what makes this look like ${style || 'that style'}: where and when the style began and the signs of it in this picture, ${level === 'exp' ? '5-6' : '4-5'} sentences",
 "notice":[{"text":"one detail worth noticing and why it matters, 1-2 sentences","x":0.5,"y":0.5}],  (exactly ${n})
 "colors":[{"hex":"copied from the list","name":"a friendly color name","why":"1-2 sentences: where it shows up and why an artist would use it (warm or cool, light or dark, contrast)"}],
 "brushes":[{"name":"a brush, tool or technique a real ${style || ''} artist would use here, e.g. Flat wash brush, Dry brush, Palette knife, Charcoal stick, Ben-Day dots","how":"1-2 sentences on how it makes the marks in this painting","spots":[{"x":0.5,"y":0.5,"note":"under 10 words"}]}],  (exactly 4 brushes, 2-3 spots each)
 "order":["${level === 'exp' ? '5-7' : '4-5'} steps a real artist would follow to paint this, first to last"],
 "supplies":{"basics":["5-6 general supplies to try this style at home, no brand names"],"upgrades":["3-4 upgrades a serious painter would add"]},
 "questions":[{"q":"a question that makes the student look closer","a":"the answer, 1-2 sentences"}],  (exactly 3)
 "changes":[{"emoji":"one emoji","label":"a change to try, 3-8 words, starting with a verb","why":"1 sentence: what it would teach"}],  (exactly 3, family-friendly, possible to paint)
 "terms":[{"term":"an art word used above","def":"a plain-English definition, 1 sentence"}]}  (${level === 'exp' ? '6-8' : '4-6'})` }];
    } else if (mode === 'teach') {
      const change = str(body.change, 300);
      if (change.length < 3) return bad(res, 400, 'Say what changed.');
      maxTokens = 900;
      content = `${ideaLine} Style: ${style || 'not set'}.
The student just changed the painting: "${change}".
Teach how a real artist would paint this change in the ${style || 'same'} style, with real materials and techniques, step by step in sentences, and say what the change does to the whole painting.
Return JSON: {"title":"what changed, 2-6 words","lesson":"${level === 'exp' ? '5-7' : '3-5'} sentences","tip":"one sentence an artist would tell a student"}`;
    } else if (mode === 'critique') {
      const image = str(body.image, 2000000);
      if (image.length < 100) return bad(res, 400, 'No painting received.');
      const finishing = str(body.finishing, 600);
      maxTokens = 1300;
      content = [img(image), { type: 'text', text: `This is the student's chosen version of Mr. Paul's painting${style ? ` in the ${style} style` : ''}, after the student's own finishing choices. ${ideaLine} ${finishing ? 'Their finishing choices: ' + finishing + '.' : ''}
Give an art teacher's critique: what works and why, using what you really see.
Return JSON:
{"summary":"2 warm, specific sentences",
 "strengths":[{"title":"under 8 words","why":"1-2 sentences, with the art idea in **bold**","x":0.5,"y":0.5}],  (exactly 3; x and y are your best estimate of where, as fractions of width and height)
 "proTip":"${level === 'exp' ? 'one thing a professional might change and why, 1-2 sentences' : ''}"}` }];
    } else if (mode === 'summary') {
      const versions = (Array.isArray(body.versions) ? body.versions : []).slice(0, 6).map((v, i) => `${i + 1}. ${str(v, 160)}`);
      const finishing = str(body.finishing, 800), name = str(body.name, 60), title = str(body.title, 80), chosen = str(body.chosen, 10);
      maxTokens = 3600;
      content = `Write Mr. Paul's Art Lesson Summary: a teacher's note to the student about today's lesson. Make it full and generous (about twice as long as a normal note), warm and specific.
${name ? `Student's name: ${name}. ` : ''}${title ? `Painting title: "${title}". ` : ''}${ideaLine} Style: ${style || 'not set'}.
The versions the student made (version 1 is Mr. Paul's original):
${versions.join('\n') || '1. Mr. Paul\'s original'}
${chosen ? `They chose version ${chosen} for the Finishing Room.` : ''} ${finishing ? 'Finishing choices: ' + finishing + '.' : ''}
Return JSON:
{"greeting":"2-3 sentences${name ? ' using their name' : ''}",
 "painting":"2-3 sentences: the idea, the extras and the style they chose",
 "aboutStyle":"5-7 sentences: where and when the style began, why, its big artists (only real ones), and what makes it look the way it does",
 "journey":[{"n":1,"lesson":"2-3 sentences: what this version shows and what it taught"}],  (one per version, same numbers)
 "finishing":"3-5 sentences on their finishing choices and what each did (or what an artist might try instead)",
 "terms":[{"term":"an art word from today","def":"plain-English definition"}],  (6-8)
 "tryHome":["4-5 short tips for trying this style at home"],
 "next":{"style":"one style from: ${STYLES.join(' | ')} (not ${style || 'the same one'})","why":"2 sentences"},
 "closing":"1-2 encouraging sentences"}`;
    } else if (mode === 'ask') {
      const q = str(body.question, 500);
      if (!q) return bad(res, 400, 'Ask a question.');
      const context = str(body.context, 1500), image = str(body.image, 2000000);
      maxTokens = 800;
      const text = `${style ? `Style: ${style}. ` : ''}${ideaLine}${context ? `\nWhat the student is looking at: ${context}` : ''}${image.length > 100 ? '\nThe image is the painting.' : ''}
Student's question: "${q}"
Answer in 2-6 short sentences as Mr. Paul. Stay on art, painting, this painting and this studio. If you need more detail to answer well, ask one short clarifying question instead.
Return JSON: {"answer":"your answer"}`;
      content = image.length > 100 ? [img(image), { type: 'text', text }] : text;
    } else {
      return bad(res, 400, 'Unknown request.');
    }

    let raw = await callClaude(system, content, maxTokens);
    let json = extractJson(raw);
    if (!json) {
      // One quiet retry with more room and a reminder to keep it short and valid.
      raw = await callClaude(system + '\nKeep every text field brief. Return ONLY one complete, valid JSON object.', content, Math.round(maxTokens * 1.4));
      json = extractJson(raw);
    }
    if (!json) return bad(res, 502, 'Mr. Paul lost his train of thought. Please try again.');

    const xy = v => Math.max(0.03, Math.min(0.97, Number(v) || 0.5));
    if (mode === 'extras') {
      json.extras = (Array.isArray(json.extras) ? json.extras : []).filter(e => e && e.label).slice(0, 3);
      json.styles = (Array.isArray(json.styles) ? json.styles : []).filter(x => x && STYLES.includes(x.name)).slice(0, 3);
    }
    if (mode === 'breakdown') {
      json.notice = (Array.isArray(json.notice) ? json.notice : []).filter(n => n && n.text).slice(0, 8).map(n => Object.assign(n, { x: xy(n.x), y: xy(n.y) }));
      json.brushes = (Array.isArray(json.brushes) ? json.brushes : []).filter(b => b && b.name).slice(0, 4).map(b => Object.assign(b, { spots: (Array.isArray(b.spots) ? b.spots : []).slice(0, 3).map(p => Object.assign(p, { x: xy(p.x), y: xy(p.y) })) }));
      json.colors = (Array.isArray(json.colors) ? json.colors : []).filter(c => c && /^#[0-9a-fA-F]{6}$/.test(c.hex || ''));
      json.changes = (Array.isArray(json.changes) ? json.changes : []).filter(c => c && c.label).slice(0, 3);
      if (json.styleGuess && !STYLES.includes(json.styleGuess)) json.styleGuess = '';
    }
    if (mode === 'critique') json.strengths = (Array.isArray(json.strengths) ? json.strengths : []).slice(0, 3).map(p => Object.assign(p, { x: xy(p.x), y: xy(p.y) }));
    if (mode === 'summary' && json.next && !STYLES.includes(json.next.style)) json.next = null;
    return res.status(200).json(json);
  } catch (e) {
    console.error(e);
    return bad(res, 502, 'Mr. Paul is busy right now. Please try again in a moment.');
  }
};
