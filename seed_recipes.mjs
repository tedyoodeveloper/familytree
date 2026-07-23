// Seed the family cookbook: read manifest + content/poster-N.json + cropped
// tiles, then add recipes to the LIVE Supabase archive (the single shared
// JSONB row). Admin-gated by RLS, so we sign in as an admin first.
//
//   DRY=1 node seed_recipes.mjs    → auth + read state, build & validate the
//                                     record list, report counts/dupes/sample.
//                                     NO uploads, NO write.
//   node seed_recipes.mjs          → backup state, upload tiles, merge recipes,
//                                     PATCH the live row, re-read & verify.
//
// Credentials via env: ADMIN_EMAIL, ADMIN_PASSWORD.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';

const ROOT = new URL('./', import.meta.url);
const DRY = process.env.DRY === '1';
const EMAIL = process.env.ADMIN_EMAIL;
const PASSWORD = process.env.ADMIN_PASSWORD;
if (!EMAIL || !PASSWORD) { console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD env vars.'); process.exit(1); }

// --- read public config (url + anon key) from config.js ---
const cfg = await readFile(new URL('config.js', ROOT), 'utf8');
const URL_ = cfg.match(/SUPABASE_URL\s*=\s*'([^']+)'/)[1];
const ANON = cfg.match(/SUPABASE_ANON_KEY\s*=\s*'([^']+)'/)[1];

const norm = (s) => String(s || '').trim().toLowerCase();
const uid = () => 'rcp_' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3);

async function api(path, opts = {}) {
  const res = await fetch(URL_ + path, opts);
  return res;
}

// --- 1) authenticate as admin ---
console.log('Signing in as', EMAIL, '…');
const authRes = await api('/auth/v1/token?grant_type=password', {
  method: 'POST',
  headers: { apikey: ANON, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (!authRes.ok) { console.error('Auth failed:', authRes.status, await authRes.text()); process.exit(1); }
const auth = await authRes.json();
const TOKEN = auth.access_token;
const USER_ID = auth.user?.id || null;
const authHdr = { apikey: ANON, Authorization: 'Bearer ' + TOKEN };
console.log('  ok, user', USER_ID);

// --- 2) read current archive state ---
const stRes = await api('/rest/v1/archive?id=eq.1&select=state', { headers: authHdr });
if (!stRes.ok) { console.error('Read state failed:', stRes.status, await stRes.text()); process.exit(1); }
const rows = await stRes.json();
const state = rows[0]?.state;
if (!state || typeof state !== 'object') { console.error('No state row found.'); process.exit(1); }
if (!Array.isArray(state.recipes)) state.recipes = [];
console.log('  archive read. existing recipes:', state.recipes.length);

// existing dedupe keys
const existingKeys = new Set(state.recipes.map(r => norm(r.name) + '|||' + norm(r.category)));

// --- 3) load manifest + content ---
const manifest = JSON.parse(await readFile(new URL('recipes_manifest.json', ROOT), 'utf8'));
const contentByPoster = {};
for (const p of manifest.posters) {
  const arr = JSON.parse(await readFile(new URL(`content/poster-${p.n}.json`, ROOT), 'utf8'));
  const map = {};
  for (const o of arr) map[norm(o.name)] = o;
  contentByPoster[p.n] = map;
}

async function exists(url) { try { await access(url); return true; } catch { return false; } }

// --- 4) build candidate records (resolve content + tile) ---
const candidates = [];   // { poster, r, c, name, category, kind, content, tileUrl }
const problems = [];
for (const p of manifest.posters) {
  p.names.forEach((name, i) => {
    if (!name) return;
    const r = Math.floor(i / 3), c = i % 3;
    const content = contentByPoster[p.n][norm(name)];
    const tileUrl = new URL(`crop-debug/tiles-${p.n}/r${r}c${c}.jpg`, ROOT);
    if (!content) { problems.push(`poster-${p.n} "${name}": no content entry`); return; }
    candidates.push({ poster: p.n, r, c, name, category: p.category, kind: p.kind, content, tileUrl });
  });
}

// --- 5) dedupe + tile existence ---
const newKeys = new Set();
const toAdd = [];
let skippedDup = 0;
for (const cand of candidates) {
  const key = norm(cand.name) + '|||' + norm(cand.category);
  if (existingKeys.has(key) || newKeys.has(key)) { skippedDup++; continue; }
  if (!(await exists(cand.tileUrl))) { problems.push(`poster-${cand.poster} "${cand.name}": missing tile ${cand.tileUrl.pathname}`); }
  newKeys.add(key);
  toAdd.push(cand);
}

console.log(`\nCandidates: ${candidates.length} | to add: ${toAdd.length} | skipped as duplicate: ${skippedDup}`);
if (problems.length) { console.log('PROBLEMS:'); problems.forEach(p => console.log('  - ' + p)); }

function buildRecord(cand, photo, createdAt) {
  const o = cand.content;
  return {
    id: uid(),
    name: cand.name,
    category: cand.category,
    ingredients: (o.ingredients || '').toString(),
    instructions: (o.instructionsHtml || '').toString(),
    notes: (o.notes || '').toString(),
    link: '',
    fromRef: '',
    fromText: '',
    photo: photo || null,
    createdAt,
  };
}

if (DRY) {
  console.log('\n--- DRY RUN: sample records (no upload, no write) ---');
  for (const cand of toAdd.slice(0, 2)) {
    const rec = buildRecord(cand, { bucket: 'family-photos', path: 'recipes/<uploaded>.jpg' }, Date.now());
    console.log(JSON.stringify(rec, null, 2).slice(0, 700));
  }
  console.log(`\nWould bring total recipes to: ${state.recipes.length + toAdd.length}`);
  console.log('Categories to add:', JSON.stringify(
    toAdd.reduce((m, c) => (m[c.category] = (m[c.category] || 0) + 1, m), {})));
  process.exit(0);
}

// --- 6) backup current state ---
await mkdir(new URL('backups/', ROOT), { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const backupPath = new URL(`backups/state-backup-${stamp}.json`, ROOT);
await writeFile(backupPath, JSON.stringify(state));
console.log('\nBacked up current state →', backupPath.pathname, `(${state.recipes.length} recipes)`);

// --- 7) upload tiles (concurrency pool, with retries) ---
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
async function uploadTile(cand) {
  const buf = await readFile(cand.tileUrl);
  for (let attempt = 1; attempt <= 4; attempt++) {
    const path = `recipes/${Date.now()}-${Math.random().toString(36).slice(2, 9)}.jpg`;
    try {
      const res = await api(`/storage/v1/object/family-photos/${path}`, {
        method: 'POST',
        headers: { ...authHdr, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' },
        body: buf,
      });
      if (res.ok) return { bucket: 'family-photos', path };
      const txt = await res.text();
      if (res.status < 500 && res.status !== 429) { console.warn(`  upload "${cand.name}": ${res.status} ${txt}`); return null; }
      // 5xx / 429 → retry
    } catch (e) {
      if (attempt === 4) { console.warn(`  upload "${cand.name}" network error after ${attempt} tries: ${e.message}`); return null; }
    }
    await sleep(300 * attempt);
  }
  return null;
}

console.log(`Uploading ${toAdd.length} tiles …`);
const POOL = 4;
let done = 0;
const records = new Array(toAdd.length);
async function worker(start) {
  for (let i = start; i < toAdd.length; i += POOL) {
    const cand = toAdd[i];
    const photo = await uploadTile(cand);
    records[i] = buildRecord(cand, photo, Date.now() + i);
    done++;
    if (done % 25 === 0 || done === toAdd.length) console.log(`  ${done}/${toAdd.length}`);
  }
}
await Promise.all(Array.from({ length: POOL }, (_, k) => worker(k)));
const withPhoto = records.filter(r => r.photo).length;
console.log(`Uploaded. records=${records.length}, with photo=${withPhoto}, without=${records.length - withPhoto}`);

// --- 8) merge + write live ---
state.recipes = state.recipes.concat(records);
const patchRes = await api('/rest/v1/archive?id=eq.1', {
  method: 'PATCH',
  headers: { ...authHdr, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
  body: JSON.stringify({ state, updated_at: new Date().toISOString(), updated_by: USER_ID }),
});
if (!patchRes.ok) { console.error('WRITE FAILED:', patchRes.status, await patchRes.text()); console.error('Backup is safe at', backupPath.pathname); process.exit(1); }
console.log('Wrote archive. PATCH status', patchRes.status);

// --- 9) verify ---
const vRes = await api('/rest/v1/archive?id=eq.1&select=state', { headers: authHdr });
const vState = (await vRes.json())[0]?.state;
console.log('VERIFY: recipes now =', vState.recipes.length);
const byCat = vState.recipes.reduce((m, r) => (m[r.category] = (m[r.category] || 0) + 1, m), {});
console.log('By category:', JSON.stringify(byCat, null, 0));
