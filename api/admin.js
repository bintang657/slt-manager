const crypto = require('crypto'), st = require('../lib/store');
const USER = process.env.ADMIN_USER || 'bintang';
const PH = process.env.ADMIN_PASS_SHA256 || '93e5fc591a86047853c561b083b7dd79d9da25b7c58150cc82ec6ec3e5ce18bf'; // SHA-256 kata sandi, bukan teks asli
const SEC = process.env.SESSION_SECRET || PH + (process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN || '');
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const sign = d => crypto.createHmac('sha256', SEC).update(d).digest('hex');
const eq = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const authed = req => { const [e, s] = (req.headers.authorization || '').slice(7).split('.'); return !!(e && s && +e > Date.now() && eq(sign(e), s)); };
const cut = (v, n) => String(v || '').trim().slice(0, n);
module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'POST saja' });
  let b = req.body; if (typeof b === 'string') { try { b = JSON.parse(b); } catch { b = {}; } } b = b || {};
  if (b.a === 'login') {
    const u = eq(String(b.u || ''), USER), p = eq(sha(String(b.p || '')), PH);
    if (!(u && p)) { await new Promise(r => setTimeout(r, 900)); return res.status(401).json({ error: 'Username atau password salah' }); }
    const e = String(Date.now() + 12 * 3600e3); return res.json({ token: e + '.' + sign(e) });
  }
  if (!authed(req)) return res.status(401).json({ error: 'Sesi berakhir, silakan masuk lagi' });
  if (b.a === 'health') {
    const connected = await st.ping();
    return res.json({ health: { storage: connected ? 'connected' : 'disconnected', checkedAt: Date.now(), features: { notices: true, maintenance: true, deviceCommands: false, deviceHeartbeat: false, websiteHeartbeat: true } } });
  }
  if (b.a === 'providers') {
    if (!st.ok) return res.status(503).json({ error: 'Penyimpanan bersama belum terhubung' });
    const U = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
    const T = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
    const key = 'slate:providers';
    const command = async args => {
      const r = await fetch(U, { method: 'POST', headers: { Authorization: 'Bearer ' + T, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(4000) });
      const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || 'Storage error'); return j.result;
    };
    try {
      const currentRaw = await command(['GET', key]);
      const current = currentRaw ? JSON.parse(currentRaw) : { gemini: true, groq: true };
      if (typeof b.gemini === 'boolean' || typeof b.groq === 'boolean') {
        const next = { gemini: typeof b.gemini === 'boolean' ? b.gemini : current.gemini !== false, groq: typeof b.groq === 'boolean' ? b.groq : current.groq !== false };
        if (!next.gemini && !next.groq) return res.status(400).json({ error: 'Minimal satu provider harus aktif.' });
        await command(['SET', key, JSON.stringify(next)]);
        return res.json({ providers: next, configured: { gemini: !!process.env.GEMINI_API_KEY, groq: !!process.env.GROQ_API_KEY }, updatedAt: Date.now() });
      }
      return res.json({ providers: { gemini: current.gemini !== false, groq: current.groq !== false }, configured: { gemini: !!process.env.GEMINI_API_KEY, groq: !!process.env.GROQ_API_KEY }, updatedAt: Date.now() });
    } catch (e) { return res.status(503).json({ error: 'Gagal membaca atau menyimpan status provider.' }); }
  }
  if (b.a === 'telemetry') {
    if (!st.ok) return res.status(503).json({ error: 'Penyimpanan belum terhubung' });
    const U = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
    const T = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
    const read = async args => {
      const r = await fetch(U, { method: 'POST', headers: { Authorization: 'Bearer ' + T, 'Content-Type': 'application/json' }, body: JSON.stringify(args), signal: AbortSignal.timeout(4000) });
      const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || 'Storage error'); return j.result;
    };
    try {
      const now = Date.now();
      const [visits, online] = await Promise.all([
        read(['GET', 'slate:telemetry:visits']),
        read(['ZCOUNT', 'slate:telemetry:online', now - 90000, '+inf'])
      ]);
      return res.json({ telemetry: { visits: Number(visits) || 0, online: Number(online) || 0, checkedAt: now, windowSeconds: 90 } });
    } catch { return res.status(503).json({ error: 'Data aktivitas belum tersedia' }); }
  }
  if (!st.ok) return res.status(500).json({ error: 'UPSTASH_REDIS_REST_URL dan UPSTASH_REDIS_REST_TOKEN (atau KV_REST_API_URL/KV_REST_API_TOKEN) belum diatur di Vercel' });
  const s = await st.get();
  if (b.a === 'notice') {
    const title = cut(b.title, 80), body = cut(b.body, 500);
    if (!title && !body) return res.status(400).json({ error: 'Isi judul atau pesan' });
    s.notices.unshift({ id: Date.now().toString(36), title, body, kind: ['info', 'warn', 'ok'].includes(b.kind) ? b.kind : 'info', ts: Date.now() });
    s.notices = s.notices.slice(0, 20);
  } else if (b.a === 'del') s.notices = s.notices.filter(n => n.id !== b.id);
  else if (b.a === 'maint') s.maint = { mode: ['off', 'soon', 'on'].includes(b.mode) ? b.mode : 'off', msg: cut(b.msg, 300), at: +b.at || 0, v: Date.now() };
  else if (b.a !== 'state') return res.status(400).json({ error: 'Aksi tidak dikenal' });
  if (b.a !== 'state') await st.set(s);
  res.json(s);
};
