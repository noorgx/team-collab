// Search quality: seeds evals/search.json into a fresh workspace through the API, waits for the AI
// worker to embed every message, then asks each question in keyword, semantic and hybrid mode.
// hit@1 and hit@5 per mode, split by question type. Writes artifacts/search_eval.json.
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
const BASE = process.env.BASE ?? 'http://127.0.0.1:8030';
const data = JSON.parse(readFileSync(new URL('../evals/search.json', import.meta.url)));
const call = async (m, p, t, b) => (await fetch(BASE + p, { method: m, headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: b && JSON.stringify(b) })).json();
const tag = randomUUID().slice(0, 6);
const { token } = await call('POST', '/auth/register', null, { email: `eval.${tag}@example.com`, name: 'Eval', password: 'correct-horse-battery' });
const ws = await call('POST', '/workspaces', token, { name: 'Eval', slug: `eval-${tag}` });
const ids = {};
const chans = {};
for (const [ch, key, body] of data.messages) {
  chans[ch] ??= (await call('POST', `/workspaces/${ws.id}/channels`, token, { name: ch })).id;
  ids[(await call('POST', `/channels/${chans[ch]}/messages`, token, { body, clientMsgId: randomUUID() })).message.id] = key;
}
// Wait until semantic search can see all of them (the worker embeds asynchronously).
for (let i = 0; i < 120; i++) {
  const r = await call('GET', `/workspaces/${ws.id}/search?q=${encodeURIComponent('anything at all')}&mode=semantic&limit=50`, token);
  if (r.length >= data.messages.length) break;
  await new Promise((s) => setTimeout(s, 1000));
}
const out = { questions: data.queries.length, modes: {} };
for (const mode of ['keyword', 'semantic', 'hybrid']) {
  const rows = [];
  for (const [q, want, type] of data.queries) {
    const hits = await call('GET', `/workspaces/${ws.id}/search?q=${encodeURIComponent(q)}&mode=${mode}&limit=5`, token);
    const rank = hits.findIndex((h) => ids[h.id] === want);
    rows.push({ q, type, rank: rank < 0 ? null : rank + 1 });
  }
  const rate = (f, k) => {
    const r = rows.filter(f);
    return Number((r.filter((x) => x.rank && x.rank <= k).length / r.length).toFixed(2));
  };
  out.modes[mode] = {
    hit_at_1: rate(() => true, 1),
    hit_at_5: rate(() => true, 5),
    keyword_phrased_hit_at_5: rate((x) => x.type === 'keyword', 5),
    meaning_phrased_hit_at_5: rate((x) => x.type === 'semantic', 5),
    misses: rows.filter((x) => !x.rank).map((x) => x.q),
  };
}
console.log(JSON.stringify(out, null, 1));
writeFileSync(new URL('../artifacts/search_eval.json', import.meta.url), JSON.stringify(out, null, 1));
