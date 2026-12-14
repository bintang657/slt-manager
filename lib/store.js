// Penyimpanan bersama (Upstash Redis REST). Isi file ini sama di app Slate dan Admin.
const U = process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL, T = process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN, K = 'slate:notice';
const DEF = { maint: { mode: 'off', msg: '', at: 0 }, notices: [] };
async function cmd(a) {
  const r = await fetch(U, { method: 'POST', headers: { Authorization: 'Bearer ' + T }, body: JSON.stringify(a), signal: AbortSignal.timeout(4000) });
  const j = await r.json(); if (j.error) throw new Error(j.error); return j.result;
}
exports.ok = !!(U && T);
exports.ping = async () => { if (!U || !T) return false; try { return (await cmd(['PING'])) === 'PONG'; } catch { return false; } };
exports.get = async () => { if (!U || !T) return DEF; try { const v = await cmd(['GET', K]); return v ? { ...DEF, ...JSON.parse(v) } : DEF; } catch { return DEF; } };
exports.set = s => cmd(['SET', K, JSON.stringify(s)]);
