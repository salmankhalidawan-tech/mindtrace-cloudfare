const MODEL = '@cf/huggingface/distilbert-sst-2-int8';

const EMOTION_KEYWORDS = {
  anxious: ['anxious','anxiety','worried','nervous','panic','stress','stressed','tense','uneasy','dread','fear','scared','restless'],
  hopeful: ['hope','hopeful','optimistic','excited','looking forward','better','improve','positive','motivated','inspired','confident'],
  sad: ['sad','unhappy','cry','crying','depressed','depression','empty','lonely','grief','heartbroken','miserable','down'],
  angry: ['angry','anger','furious','frustrated','rage','annoyed','irritated','mad','upset','resentful'],
  calm: ['calm','relaxed','peaceful','serene','content','tranquil','comfortable','at ease','settled','mindful'],
  tired: ['tired','exhausted','fatigued','drained','sleepy','weary','burnout','lethargic','weak','no energy'],
  grateful: ['grateful','thankful','blessed','appreciate','appreciation','gratitude','fortunate','lucky'],
  pain: ['pain','aching','hurt','sore','discomfort','chronic','symptoms','headache','nausea','fatigue','illness']
};

const POSITIVE_EMOTIONS = new Set(['hopeful','calm','grateful']);
const NEGATIVE_EMOTIONS = new Set(['anxious','sad','angry','pain','tired']);
const STOPWORDS = new Set(`a an the and or but if then than that this these those is are was were be been being have has had do does did i me my mine we us our you your he him his she her they them their it its of to in on for from with at by as about into over after before during through very just also more some such when where what which who how why not no nor so too can could would should will may might must am`.split(/\s+/));

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...extraHeaders }
  });
}

function csvEscape(value) {
  const s = value == null ? '' : String(value);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function topWords(text, limit = 6) {
  const words = (text.toLowerCase().match(/[a-zA-Z]+/g) || [])
    .filter(w => w.length > 3 && !STOPWORDS.has(w));
  const counts = new Map();
  for (const w of words) counts.set(w, (counts.get(w) || 0) + 1);
  return [...counts.entries()].sort((a,b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(x => x[0]);
}

function classifyEmotion(text, compound) {
  const lower = text.toLowerCase();
  const hits = [];
  for (const [emotion, keywords] of Object.entries(EMOTION_KEYWORDS)) {
    let count = 0;
    for (const kw of keywords) {
      const pattern = new RegExp(`\\b${kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      if (pattern.test(lower)) count++;
    }
    if (count) hits.push([emotion, count]);
  }
  hits.sort((a,b) => b[1] - a[1]);
  if (hits.length) return { primary: hits[0][0], secondary: hits[1]?.[0] || null };
  if (compound >= 0.35) return { primary: 'hopeful', secondary: null };
  if (compound >= 0.05) return { primary: 'calm', secondary: null };
  if (compound <= -0.5) return { primary: 'sad', secondary: null };
  if (compound <= -0.2) return { primary: 'anxious', secondary: null };
  return { primary: 'neutral', secondary: null };
}

function wellness(compound, emotion) {
  const base = Math.trunc((compound + 1) / 2 * 7) + 2;
  const boosts = { hopeful: 1, grateful: 1, calm: 0 };
  const drops = { sad: -2, angry: -1, pain: -1, tired: -1, anxious: -1 };
  return Math.max(1, Math.min(10, base + (boosts[emotion] || 0) + (drops[emotion] || 0)));
}

function fallbackSentiment(text) {
  const positive = new Set('good great happy love loved excellent amazing awesome wonderful hopeful hope progress productive proud grateful thankful calm peaceful excited confident improve better success successful enjoy enjoyed fun positive motivated inspired'.split(/\s+/));
  const negative = new Set('bad sad hate hated terrible awful horrible angry anger anxious anxiety worried worry stress stressed panic depressed lonely empty miserable pain hurt tired exhausted frustrated failure failed difficult hard worse worst negative upset'.split(/\s+/));
  const words = (text.toLowerCase().match(/[a-zA-Z]+/g) || []);
  let p = 0, n = 0;
  for (const w of words) { if (positive.has(w)) p++; if (negative.has(w)) n++; }
  const total = Math.max(words.length, 1);
  const raw = Math.max(-1, Math.min(1, (p - n) / Math.sqrt(total)));
  const pos = Math.max(0, Math.min(1, (raw + 1) / 2));
  const neg = 1 - pos;
  return { compound: Number(raw.toFixed(3)), pos: Number(pos.toFixed(2)), neg: Number(neg.toFixed(2)), neu: 0 };
}

async function sentiment(text, env) {
  if (!env.AI) return fallbackSentiment(text);
  try {
    const result = await env.AI.run(MODEL, { text });
    const rows = Array.isArray(result) ? result : (result?.result || []);
    let pos = 0, neg = 0;
    for (const row of rows) {
      if ((row.label || '').toUpperCase() === 'POSITIVE') pos = Number(row.score || 0);
      if ((row.label || '').toUpperCase() === 'NEGATIVE') neg = Number(row.score || 0);
    }
    const sum = pos + neg;
    if (!sum) return fallbackSentiment(text);
    pos /= sum; neg /= sum;
    const compound = Math.max(-1, Math.min(1, pos - neg));
    return { compound: Number(compound.toFixed(3)), pos: Number(pos.toFixed(2)), neg: Number(neg.toFixed(2)), neu: 0 };
  } catch (e) {
    console.error('Workers AI sentiment failed:', e);
    return fallbackSentiment(text);
  }
}

async function analyze(text, env) {
  const s = await sentiment(text, env);
  const emo = classifyEmotion(text, s.compound);
  return {
    compound: s.compound,
    pos: s.pos,
    neg: s.neg,
    neu: s.neu,
    emotion: emo.primary,
    secondary: emo.secondary,
    wellness: wellness(s.compound, emo.primary),
    keywords: topWords(text, 6)
  };
}

async function allEntries(env, { limit = 200, q = '', emotion = '' } = {}) {
  limit = Math.max(1, Math.min(Number(limit) || 200, 500));
  let sql = 'SELECT id,text,emotion,secondary,sentiment,wellness,created,edited FROM entries WHERE 1=1';
  const params = [];
  if (q) { sql += ' AND text LIKE ?'; params.push(`%${q}%`); }
  if (emotion && emotion !== 'all') { sql += ' AND emotion = ?'; params.push(emotion); }
  sql += ' ORDER BY created DESC LIMIT ?';
  params.push(limit);
  const result = await env.DB.prepare(sql).bind(...params).all();
  return result.results || [];
}

function daySet(rows) {
  return new Set(rows.map(r => String(r.created).slice(0,10)));
}

function computeStreaks(rows) {
  const dates = [...daySet(rows)].sort();
  if (!dates.length) return { current: 0, longest: 0 };
  const set = new Set(dates);
  const now = new Date();
  const iso = d => d.toISOString().slice(0,10);
  let cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (!set.has(iso(cursor))) cursor.setUTCDate(cursor.getUTCDate() - 1);
  let current = 0;
  while (set.has(iso(cursor))) { current++; cursor.setUTCDate(cursor.getUTCDate() - 1); }
  let longest = 1, run = 1;
  for (let i=1;i<dates.length;i++) {
    const a = new Date(`${dates[i-1]}T00:00:00Z`);
    const b = new Date(`${dates[i]}T00:00:00Z`);
    if ((b-a) / 86400000 === 1) run++; else run = 1;
    longest = Math.max(longest, run);
  }
  return { current, longest };
}

async function apiStats(env) {
  const result = await env.DB.prepare('SELECT emotion,sentiment,wellness,created FROM entries ORDER BY created ASC').all();
  const rows = result.results || [];
  if (!rows.length) return { total: 0, avg_sent: 0, avg_well: 0, dominant: null, emotions: {}, trend_dates: [], trend_scores: [], streak: 0, longest_streak: 0, best_time: null, time_buckets: {night:0,morning:0,afternoon:0,evening:0}, pos_count:0, neg_count:0 };
  const total = rows.length;
  const avg_sent = Number((rows.reduce((s,r)=>s+Number(r.sentiment||0),0)/total).toFixed(3));
  const avg_well = Number((rows.reduce((s,r)=>s+Number(r.wellness||0),0)/total).toFixed(1));
  const emotions = {};
  for (const r of rows) emotions[r.emotion] = (emotions[r.emotion] || 0) + 1;
  const dominant = Object.entries(emotions).sort((a,b)=>b[1]-a[1])[0]?.[0] || null;
  const cutoff = new Date(Date.now() - 14*86400000).toISOString().slice(0,10);
  const recent = rows.filter(r => String(r.created).slice(0,10) >= cutoff);
  const buckets = {night:0,morning:0,afternoon:0,evening:0};
  for (const r of rows) {
    const hour = Number(String(r.created).slice(11,13));
    if (hour >= 5 && hour < 12) buckets.morning++;
    else if (hour >= 12 && hour < 17) buckets.afternoon++;
    else if (hour >= 17 && hour < 22) buckets.evening++;
    else buckets.night++;
  }
  const best_time = Object.values(buckets).some(Boolean) ? Object.entries(buckets).sort((a,b)=>b[1]-a[1])[0][0] : null;
  return {
    total, avg_sent, avg_well, dominant, emotions,
    trend_dates: recent.map(r=>String(r.created).slice(0,10)),
    trend_scores: recent.map(r=>Number(r.sentiment)),
    streak: computeStreaks(rows).current,
    longest_streak: computeStreaks(rows).longest,
    best_time, time_buckets: buckets,
    pos_count: rows.filter(r=>POSITIVE_EMOTIONS.has(r.emotion)).length,
    neg_count: rows.filter(r=>NEGATIVE_EMOTIONS.has(r.emotion)).length
  };
}

async function weeklyComparison(env) {
  const result = await env.DB.prepare(`
    SELECT CASE WHEN date(created) >= date('now','-6 days') THEN 'this' ELSE 'last' END AS bucket,
           COUNT(*) AS count, AVG(sentiment) AS avg_sent, AVG(wellness) AS avg_well
    FROM entries
    WHERE date(created) >= date('now','-13 days')
    GROUP BY bucket`).all();
  const out = { has_data: false, this_week: {count:0,avg_sent:null,avg_well:null}, last_week:{count:0,avg_sent:null,avg_well:null} };
  for (const r of result.results || []) {
    const key = r.bucket === 'this' ? 'this_week' : 'last_week';
    out[key] = { count: Number(r.count), avg_sent: r.avg_sent == null ? null : Number(Number(r.avg_sent).toFixed(2)), avg_well: r.avg_well == null ? null : Number(Number(r.avg_well).toFixed(1)) };
    out.has_data = true;
  }
  return out;
}

async function correlations(env) {
  const result = await env.DB.prepare('SELECT text,wellness FROM entries ORDER BY created DESC LIMIT 500').all();
  const rows = result.results || [];
  if (rows.length < 4) return { low: [], high: [] };
  const avg = rows.reduce((s,r)=>s+Number(r.wellness||0),0)/rows.length;
  const groups = { low: [], high: [] };
  for (const r of rows) groups[Number(r.wellness) <= avg ? 'low' : 'high'].push(r.text);
  const rank = texts => {
    const counts = new Map();
    for (const text of texts) {
      for (const w of topWords(text, 30)) counts.set(w, (counts.get(w)||0)+1);
    }
    return [...counts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,8).map(([word,count])=>({word,count}));
  };
  return { low: rank(groups.low), high: rank(groups.high) };
}

async function calendar(env, days = 98) {
  days = Math.max(1, Math.min(Number(days) || 98, 365));
  const result = await env.DB.prepare(`SELECT substr(created,1,10) AS day, COUNT(*) AS count, AVG(wellness) AS avg_wellness FROM entries WHERE date(created) >= date('now', ?) GROUP BY day ORDER BY day`).bind(`-${days-1} days`).all();
  const out = {};
  for (const r of result.results || []) out[r.day] = { count: Number(r.count), avg_wellness: Number(Number(r.avg_wellness).toFixed(1)) };
  return out;
}

async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  try {
    if (path === '/api/analyze' && request.method === 'POST') {
      const body = await request.json();
      const text = String(body?.text || '').trim();
      if (text.length < 5) return json({error:'Too short'}, 400);
      const result = await analyze(text, env);
      const inserted = await env.DB.prepare(`INSERT INTO entries (text,emotion,secondary,sentiment,wellness,created) VALUES (?,?,?,?,?,datetime('now'))`).bind(text,result.emotion,result.secondary,result.compound,result.wellness).run();
      result.id = inserted.meta?.last_row_id ?? inserted.meta?.last_row_id;
      return json(result);
    }
    if (path.match(/^\/api\/entries\/\d+$/) && request.method === 'PUT') {
      const id = Number(path.split('/').pop());
      const body = await request.json();
      const text = String(body?.text || '').trim();
      if (text.length < 5) return json({error:'Too short'}, 400);
      const result = await analyze(text, env);
      const updated = await env.DB.prepare(`UPDATE entries SET text=?,emotion=?,secondary=?,sentiment=?,wellness=?,edited=datetime('now') WHERE id=?`).bind(text,result.emotion,result.secondary,result.compound,result.wellness,id).run();
      if (!updated.meta?.changes) return json({error:'Entry not found'}, 404);
      result.id = id;
      return json(result);
    }
    if (path.match(/^\/api\/entries\/\d+$/) && request.method === 'DELETE') {
      const id = Number(path.split('/').pop());
      const result = await env.DB.prepare('DELETE FROM entries WHERE id=?').bind(id).run();
      return json({ok: true, deleted: Number(result.meta?.changes || 0)});
    }
    if (path === '/api/entries' && request.method === 'GET') {
      return json(await allEntries(env, {limit:url.searchParams.get('limit') || 100, q:url.searchParams.get('q') || '', emotion:url.searchParams.get('emotion') || ''}));
    }
    if (path === '/api/stats' && request.method === 'GET') return json(await apiStats(env));
    if (path === '/api/calendar' && request.method === 'GET') return json(await calendar(env, url.searchParams.get('days') || 98));
    if (path === '/api/heatmap' && request.method === 'GET') return json(await calendar(env, url.searchParams.get('days') || 91));
    if (path === '/api/weekly-comparison' && request.method === 'GET') return json(await weeklyComparison(env));
    if (path === '/api/correlations' && request.method === 'GET') return json(await correlations(env));
    if (path === '/api/export' && request.method === 'GET') {
      const fmt = url.searchParams.get('format') || 'csv';
      const result = await env.DB.prepare('SELECT id,created,edited,emotion,secondary,sentiment,wellness,text FROM entries ORDER BY created ASC').all();
      const rows = result.results || [];
      if (fmt === 'json') return new Response(JSON.stringify(rows,null,2), {headers:{'content-type':'application/json; charset=utf-8','content-disposition':'attachment; filename="mindtrace_export.json"'}});
      const header = ['id','created','edited','emotion','secondary','sentiment','wellness','text'];
      const lines = [header.join(',')];
      for (const r of rows) lines.push(header.map(k=>csvEscape(r[k])).join(','));
      return new Response(lines.join('\n'), {headers:{'content-type':'text/csv; charset=utf-8','content-disposition':'attachment; filename="mindtrace_export.csv"'}});
    }
    return json({error:'API route not found'}, 404);
  } catch (error) {
    console.error(error);
    return json({error:'Server error', detail:String(error?.message || error)}, 500);
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return handleApi(request, env);
    return env.ASSETS.fetch(request);
  }
};
