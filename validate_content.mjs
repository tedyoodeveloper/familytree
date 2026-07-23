// Validate the agent-authored content/poster-N.json files against the manifest.
import { readFile } from 'node:fs/promises';

const ROOT = new URL('./', import.meta.url);
const manifest = JSON.parse(await readFile(new URL('recipes_manifest.json', ROOT), 'utf8'));

const norm = (s) => String(s || '').trim().toLowerCase();
let totalOk = 0, problems = 0;

for (const p of manifest.posters) {
  const names = p.names.filter(Boolean);
  let arr;
  try {
    arr = JSON.parse(await readFile(new URL(`content/poster-${p.n}.json`, ROOT), 'utf8'));
  } catch (e) {
    console.log(`❌ poster-${p.n}: JSON parse failed — ${e.message}`);
    problems++; continue;
  }
  if (!Array.isArray(arr)) { console.log(`❌ poster-${p.n}: not an array`); problems++; continue; }

  const issues = [];
  if (arr.length !== names.length) issues.push(`count ${arr.length} != expected ${names.length}`);

  // name alignment (order-independent set check + per-index check)
  const expectedSet = new Set(names.map(norm));
  const gotSet = new Set(arr.map(o => norm(o && o.name)));
  for (const n of names) if (!gotSet.has(norm(n))) issues.push(`MISSING name: "${n}"`);
  for (const o of arr) if (o && !expectedSet.has(norm(o.name))) issues.push(`EXTRA name: "${o.name}"`);

  for (const o of arr) {
    if (!o || typeof o !== 'object') { issues.push('non-object entry'); continue; }
    for (const f of ['name','ingredients','instructionsHtml','notes'])
      if (typeof o[f] !== 'string') issues.push(`"${o.name}": field ${f} not a string`);
    if (p.kind === 'recipe') {
      if (!o.ingredients || o.ingredients.trim().length < 5) issues.push(`"${o.name}": empty ingredients`);
      if (!/<ol>[\s\S]*<li>[\s\S]*<\/li>[\s\S]*<\/ol>/i.test(o.instructionsHtml || '')) issues.push(`"${o.name}": instructionsHtml not <ol><li>…`);
      // tag allowlist check
      const tags = [...(o.instructionsHtml||'').matchAll(/<\/?([a-z0-9]+)/gi)].map(m => m[1].toLowerCase());
      const bad = tags.filter(t => !['ol','li','strong','b','em'].includes(t));
      if (bad.length) issues.push(`"${o.name}": disallowed tags ${[...new Set(bad)].join(',')}`);
    } else { // takeout
      if (!o.notes || o.notes.trim().length < 5) issues.push(`"${o.name}": empty notes`);
    }
  }

  if (issues.length) { console.log(`⚠️  poster-${p.n} (${p.category}): ` + issues.join(' | ')); problems += issues.length; }
  else { console.log(`✓ poster-${p.n} (${p.category}): ${arr.length} ok`); }
  totalOk += arr.length;
}

console.log(`\nTOTAL entries: ${totalOk} | posters with problems flagged above (${problems} issue lines)`);
