// Replace each seeded recipe's photo with the corrected (re-cropped) tile.
// Matches DB recipes to tiles by (name, category) via the manifest, uploads
// the new tile, updates recipe.photo, then deletes the old tile from Storage.
//
//   DRY=1 node rephoto_recipes.mjs   → report matches, no upload/write/delete
//   node rephoto_recipes.mjs         → backup, upload, update photo refs, write, delete old
//
// Env: ADMIN_EMAIL, ADMIN_PASSWORD.
import { readFile, writeFile, mkdir, access } from 'node:fs/promises';

const ROOT = new URL('./', import.meta.url);
const DRY = process.env.DRY === '1';
const EMAIL = process.env.ADMIN_EMAIL, PASSWORD = process.env.ADMIN_PASSWORD;
if (!EMAIL || !PASSWORD) { console.error('Set ADMIN_EMAIL and ADMIN_PASSWORD.'); process.exit(1); }

const cfg = await readFile(new URL('config.js', ROOT), 'utf8');
const URL_ = cfg.match(/SUPABASE_URL\s*=\s*'([^']+)'/)[1];
const ANON = cfg.match(/SUPABASE_ANON_KEY\s*=\s*'([^']+)'/)[1];
const norm = (s) => String(s || '').trim().toLowerCase();
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const api = (path, opts = {}) => fetch(URL_ + path, opts);

// auth
const authRes = await api('/auth/v1/token?grant_type=password', {
  method: 'POST', headers: { apikey: ANON, 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
});
if (!authRes.ok) { console.error('Auth failed:', authRes.status, await authRes.text()); process.exit(1); }
const auth = await authRes.json();
const TOKEN = auth.access_token, USER_ID = auth.user?.id || null;
const authHdr = { apikey: ANON, Authorization: 'Bearer ' + TOKEN };
console.log('signed in as', USER_ID);

// read state
const stRes = await api('/rest/v1/archive?id=eq.1&select=state', { headers: authHdr });
const state = (await stRes.json())[0]?.state;
if (!Array.isArray(state.recipes)) { console.error('no recipes'); process.exit(1); }
console.log('recipes in archive:', state.recipes.length);

// build (name|category) -> tileUrl from manifest
const manifest = JSON.parse(await readFile(new URL('recipes_manifest.json', ROOT), 'utf8'));
const tileMap = new Map();
for (const p of manifest.posters) {
  p.names.forEach((name, i) => {
    if (!name) return;
    const r = Math.floor(i / 3), c = i % 3;
    tileMap.set(norm(name) + '|||' + norm(p.category), new URL(`crop-debug/tiles-${p.n}/r${r}c${c}.jpg`, ROOT));
  });
}

// match DB recipes to tiles
const exists = async (u) => { try { await access(u); return true; } catch { return false; } };
const jobs = [];
const unmatched = [];
for (const rec of state.recipes) {
  const key = norm(rec.name) + '|||' + norm(rec.category);
  const tile = tileMap.get(key);
  if (!tile) { unmatched.push(`${rec.name} [${rec.category}]`); continue; }
  if (!(await exists(tile))) { unmatched.push(`${rec.name} (tile missing)`); continue; }
  jobs.push({ rec, tile, oldPath: rec.photo?.path || null });
}
console.log(`matched ${jobs.length} recipes to tiles; unmatched/skipped: ${unmatched.length}`);
if (unmatched.length) console.log('  (left as-is):', unmatched.join(', '));

if (DRY) { console.log('\nDRY RUN — would re-upload', jobs.length, 'tiles and update their photo refs.'); process.exit(0); }

// backup
await mkdir(new URL('backups/', ROOT), { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
await writeFile(new URL(`backups/state-backup-${stamp}.json`, ROOT), JSON.stringify(state));
console.log('backed up state →', `backups/state-backup-${stamp}.json`);

async function upload(tile) {
  const buf = await readFile(tile);
  for (let a = 1; a <= 4; a++) {
    const path = `recipes/${Date.now()}-${Math.random().toString(36).slice(2, 9)}.jpg`;
    try {
      const res = await api(`/storage/v1/object/family-photos/${path}`, {
        method: 'POST', headers: { ...authHdr, 'Content-Type': 'image/jpeg', 'x-upsert': 'false' }, body: buf,
      });
      if (res.ok) return path;
      const t = await res.text();
      if (res.status < 500 && res.status !== 429) { console.warn('upload', res.status, t); return null; }
    } catch (e) { if (a === 4) { console.warn('upload net err', e.message); return null; } }
    await sleep(300 * a);
  }
  return null;
}

// upload pool
const POOL = 4; let done = 0;
async function worker(start) {
  for (let i = start; i < jobs.length; i += POOL) {
    const newPath = await upload(jobs[i].tile);
    jobs[i].newPath = newPath;
    if (newPath) jobs[i].rec.photo = { bucket: 'family-photos', path: newPath };
    if (++done % 25 === 0 || done === jobs.length) console.log(`  uploaded ${done}/${jobs.length}`);
  }
}
await Promise.all(Array.from({ length: POOL }, (_, k) => worker(k)));
const ok = jobs.filter(j => j.newPath).length;
console.log(`re-uploaded ${ok}/${jobs.length}`);

// write state
const patch = await api('/rest/v1/archive?id=eq.1', {
  method: 'PATCH', headers: { ...authHdr, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
  body: JSON.stringify({ state, updated_at: new Date().toISOString(), updated_by: USER_ID }),
});
if (!patch.ok) { console.error('WRITE FAILED', patch.status, await patch.text()); process.exit(1); }
console.log('archive updated. PATCH', patch.status);

// delete old tiles (only those we replaced)
const oldPaths = jobs.filter(j => j.newPath && j.oldPath).map(j => j.oldPath);
let del = 0;
for (let i = 0; i < oldPaths.length; i += POOL) {
  await Promise.all(oldPaths.slice(i, i + POOL).map(async (path) => {
    try {
      const res = await api(`/storage/v1/object/family-photos/${path}`, { method: 'DELETE', headers: authHdr });
      if (res.ok) del++;
    } catch {}
  }));
}
console.log(`deleted ${del}/${oldPaths.length} old tiles from storage`);

// verify
const v = (await (await api('/rest/v1/archive?id=eq.1&select=state', { headers: authHdr })).json())[0]?.state;
const withPhoto = v.recipes.filter(r => r.photo?.path).length;
console.log('VERIFY: recipes', v.recipes.length, '| with photo', withPhoto);
