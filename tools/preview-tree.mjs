// Local-only preview of the current application with fictional demo fixtures.
// Run: node tools/preview-tree.mjs
// The live config and Supabase client are never served by this harness.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const files = new Map([
  ['/app/app.js', ['app/app.js', 'application/javascript; charset=utf-8']],
  ['/app/tree-explorer.js', ['app/tree-explorer.js', 'application/javascript; charset=utf-8']],
  ['/app/styles.css', ['app/styles.css', 'text/css; charset=utf-8']],
  ['/app/changelog.json', ['app/changelog.json', 'application/json; charset=utf-8']],
  ['/demo/seed.js', ['demo/seed.js', 'application/javascript; charset=utf-8']],
  ['/demo/supabase-mock.js', ['demo/supabase-mock.js', 'application/javascript; charset=utf-8']],
]);
const previewPaths = new Set(['/__tree-preview/', '/__tree-preview', '/app/', '/app/index.html']);

const server = createServer(async (req, res) => {
  try {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    const path = new URL(req.url, 'http://127.0.0.1:3000').pathname;
    let body;
    let type;
    if (path === '/__tree-preview/boot.js') {
      type = 'application/javascript; charset=utf-8';
      body = `const treePreviewReady = setInterval(() => {
        if (document.getElementById('app-view')?.hidden === false && typeof Views !== 'undefined') {
          clearInterval(treePreviewReady);
          Views.show('tree');
        }
      }, 50);
      setTimeout(() => clearInterval(treePreviewReady), 10000);`;
    } else if (previewPaths.has(path)) {
      body = await readFile(new URL('app/index.html', root), 'utf8');
      const clientTag = /<script\s+src="https:\/\/cdn\.jsdelivr\.net\/npm\/@supabase\/supabase-js@2\/dist\/umd\/supabase\.min\.js"><\/script>/;
      const configTag = /<script\s+src="config\.js"><\/script>/;
      if (!clientTag.test(body) || !configTag.test(body)) throw new Error('Preview substitution needs updating');
      body = body.replace(clientTag, '<script src="/demo/seed.js"></script>')
        .replace(configTag, '<script src="/demo/supabase-mock.js"></script>')
        .replace('</body>', '<script src="/__tree-preview/boot.js" defer></script></body>');
      type = 'text/html; charset=utf-8';
    } else {
      const file = files.get(path);
      if (!file) { res.writeHead(404).end('Not found'); return; }
      body = await readFile(new URL(file[0], root));
      type = file[1];
    }
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch (error) {
    console.error(error.message);
    res.writeHead(500).end('Preview unavailable');
  }
});

server.listen(3000, '127.0.0.1', () => {
  console.log(`Fictional family preview: http://127.0.0.1:3000/__tree-preview/ (${fileURLToPath(root)})`);
});
