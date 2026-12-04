// Browser regression checks against fictional fixtures only.
// Start tools/preview-tree.mjs, then run:
//   node tools/verify-tree-navigation.mjs [label] [--baseline]
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const label = (process.argv[2] || 'polished').replace(/[^a-z0-9_-]/gi, '-');
const baseline = process.argv.includes('--baseline');
const output = fileURLToPath(new URL('../temporary screenshots/', import.meta.url));
await mkdir(output, { recursive: true });
const browser = await chromium.launch();
const errors = [];
const checks = [];
const origin = 'http://127.0.0.1:3000';

async function openPage(viewport, touch = false) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1, hasTouch: touch });
  page.setDefaultTimeout(10000);
  assert.equal((await page.request.get(origin + '/app/config.js')).status(), 404, 'Preview refuses the live backend config');
  assert.equal((await page.request.get(origin + '/.git/config')).status(), 404, 'Preview refuses repository metadata');
  const previewHTML = await (await page.request.get(origin + '/__tree-preview/')).text();
  assert.ok(previewHTML.includes('<script src="/demo/seed.js"></script>') && previewHTML.includes('<script src="/demo/supabase-mock.js"></script>'), 'Preview substitutes fictional fixtures');
  page.on('pageerror', error => errors.push(error.message));
  // No request may contact a remote backend. Fonts/images are also local
  // placeholders, making these regression checks independent of the network.
  await page.route('**/*', async route => {
    const url = route.request().url();
    if (url.startsWith(origin + '/') || url.startsWith('data:')) return route.continue();
    if (route.request().resourceType() === 'image') {
      return route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"/>' });
    }
    if (url.includes('open-meteo')) {
      return route.fulfill({ contentType: 'application/json', body: '{"daily":{"time":[],"temperature_2m_max":[],"temperature_2m_min":[],"weather_code":[]}}' });
    }
    return route.fulfill({ status: 200, contentType: route.request().resourceType() === 'stylesheet' ? 'text/css' : 'application/json', body: route.request().resourceType() === 'stylesheet' ? '' : '{}' });
  });
  await page.goto(origin + '/__tree-preview/', { waitUntil: 'networkidle' });
  try {
    await page.waitForFunction(() => typeof Store !== 'undefined' && Store.membersList().length === 9 && !document.querySelector('#app-view').hidden, null, { timeout: 10000 });
  } catch (error) {
    console.error('Preview startup diagnostics:', await page.evaluate(() => ({
      title: document.title,
      mock: !!window.DEMO,
      members: typeof Store === 'undefined' ? 'Store missing' : Store.membersList().length,
      appHidden: document.querySelector('#app-view')?.hidden,
      loginMessage: document.querySelector('#login-error')?.textContent,
      state: document.querySelector('#login-view')?.innerText,
    })), errors);
    throw error;
  }
  await page.waitForFunction(() => Views.current === 'tree');
  await page.evaluate(() => Canvas.fit());
  await page.waitForTimeout(250);
  return page;
}

async function shot(page, suffix) {
  const path = `${output}/tree-${label}-${suffix}.png`;
  await page.screenshot({ path, fullPage: true, animations: 'disabled' });
  console.log(`Screenshot: ${path}`);
}

async function selected(page, id) {
  await page.waitForFunction(expected => document.querySelector(`#tree-nodes .node[data-id="${expected}"]`)?.getAttribute('aria-current') === 'true', id);
  assert.equal(await page.locator('#tree-selection').isVisible(), true, 'Selection panel is visible');
}

try {
  const page = await openPage({ width: 1440, height: 1000 });
  assert.equal(await page.locator('#tree-nodes .node').count(), 9);
  await shot(page, 'desktop-overview');
  if (!baseline) {
    await page.locator('#tree-nodes .node[data-id="alex"]').click();
    await selected(page, 'alex');
    assert.match(await page.locator('#tree-selection').innerText(), /Alex/);
    const hot = await page.locator('#tree-edges .is-hot').count();
    assert.ok(hot > 0, 'Selected person highlights relationship lines');
    await page.mouse.move(10, 10);
    assert.ok(await page.locator('#tree-edges .is-hot').count() > 0, 'Connection highlight persists after pointerleave');
    assert.equal(await page.evaluate(() => Canvas._spotlightId), 'alex', 'Pointerleave restores the selected person after hover previews');
    checks.push('Card selection and persistent relationship highlighting');
    await shot(page, 'desktop-selected');

    const originalCamera = await page.evaluate(() => ({ scale: Canvas.scale, tx: Canvas.tx, ty: Canvas.ty }));
    await page.locator('#tree-selection .tree-relative[data-member-id="mia"]').click();
    await selected(page, 'mia');
    assert.equal(await page.evaluate(() => document.activeElement.id), 'tree-canvas', 'Relative navigation retains keyboard focus');
    await page.locator('#btn-tree-back').click();
    await selected(page, 'alex');
    assert.deepEqual(await page.evaluate(() => ({ scale: Canvas.scale, tx: Canvas.tx, ty: Canvas.ty })), originalCamera, 'Back restores the previous viewport');
    checks.push('Relative navigation and Back history');

    const search = page.locator('#tree-search');
    await search.fill('Linda');
    await page.locator('#tree-search-results button[data-member-id="linda"]').waitFor({ state: 'visible' });
    await search.press('ArrowDown');
    await search.press('Enter');
    await selected(page, 'linda');
    await search.fill('Maria');
    await search.press('Escape');
    await search.press('Enter');
    await selected(page, 'linda');
    assert.equal(await page.locator('#tree-search-results').isVisible(), false, 'Escape dismisses results without leaving an invisible keyboard selection');
    await search.fill('Nobody Matches This');
    await page.waitForTimeout(200);
    assert.equal(await page.locator('#tree-search-results button[data-member-id]').count(), 0);
    assert.match(await page.locator('#tree-search-results').innerText(), /no|found|match/i);
    await search.fill('');
    await search.press('Escape');
    checks.push('Search result navigation, keyboard search, and empty results');

    await page.locator('#btn-find-me').click();
    await page.locator('#tree-nodes .node[data-id="alex"] .node-toggle').click();
    assert.equal(await page.locator('#tree-nodes .node[data-id="mia"]').count(), 0, 'Collapsed descendant is hidden');
    await search.fill('Mia');
    await page.locator('#tree-search-results button[data-member-id="mia"]').click();
    await selected(page, 'mia');
    checks.push('Search reveals a person hidden inside a collapsed branch');

    await page.locator('#btn-find-me').click();
    await selected(page, 'alex');
    await page.locator('#tree-selection [data-tree-action="clear"]').click();
    assert.equal(await page.locator('#tree-nodes .node[aria-current="true"]').count(), 0);
    assert.equal(await page.locator('#tree-edges .is-hot').count(), 0);
    checks.push('Find me and clearing selection');

    await page.evaluate(() => {
      Store.byId('alex').collapsed = true;
      Store.byId('sam').collapsed = true;
      Store.byId('mia').x = 100000;
      Store.byId('mia').y = 100000;
      Canvas.renderAll(); Canvas.fit();
    });
    const visibleFit = await page.evaluate(() => ({ scale: Canvas.scale, visible: computeVisibleIds().has('mia'), box: Canvas.el.getBoundingClientRect().toJSON(), nodes: [...Canvas.nodes.querySelectorAll('.node')].map(n => n.getBoundingClientRect().toJSON()) }));
    assert.equal(visibleFit.visible, false);
    assert.ok(visibleFit.scale > 0.3, 'Fit ignores far-away hidden descendants');
    assert.ok(visibleFit.nodes.every(n => n.left >= visibleFit.box.left - 1 && n.right <= visibleFit.box.right + 1 && n.top >= visibleFit.box.top - 1 && n.bottom <= visibleFit.box.bottom + 1), 'All visible cards fit within the canvas');
    await page.evaluate(() => {
      Store.byId('mia').x = 180; Store.byId('mia').y = 780;
      Store.byId('alex').collapsed = false; Store.byId('sam').collapsed = false;
      Canvas.renderAll(); Canvas.fit();
    });
    checks.push('Fit excludes hidden descendants and contains visible cards');

    await page.locator('#tree-canvas').focus();
    const initial = await page.evaluate(() => ({ scale: Canvas.scale, tx: Canvas.tx }));
    await page.keyboard.press('+');
    assert.ok(await page.evaluate(() => Canvas.scale) > initial.scale);
    await page.keyboard.press('-');
    await page.keyboard.press('ArrowRight');
    assert.notEqual(await page.evaluate(() => Canvas.tx), initial.tx);
    checks.push('Keyboard zoom and pan');
    const lineWidths = await page.evaluate(() => {
      Canvas.zoomTo(.25);
      const edge = Canvas.edges.querySelector('.edge.family');
      const overview = parseFloat(getComputedStyle(edge).strokeWidth) * Canvas.scale;
      Canvas.zoomTo(1.5);
      const detail = parseFloat(getComputedStyle(edge).strokeWidth) * Canvas.scale;
      Canvas.fit();
      return { overview, detail };
    });
    assert.ok(lineWidths.overview >= 2.5 && Math.abs(lineWidths.overview - lineWidths.detail) < .1, 'Connections retain a readable screen width when zoomed out');
    checks.push('Connector contrast remains consistent across zoom levels');

    await page.evaluate(() => { Backend.account.is_admin = false; Auth.current = { ...Store.byId('alex'), role: 'user' }; });
    await page.locator('#tree-nodes .node[data-id="alex"]').click();
    await selected(page, 'alex');
    assert.equal(await page.locator('#tree-selection [data-tree-action="profile"]').count(), 0, 'Regular users do not get a profile action');
    await page.evaluate(() => { Auth.current.role = 'family'; Canvas.renderAll(); });
    assert.equal(await page.locator('#tree-selection [data-tree-action="profile"]').isVisible(), true, 'Family role can view profiles');
    await page.locator('#tree-selection [data-tree-action="profile"]').click();
    assert.equal(await page.locator('#drawer').getAttribute('aria-hidden'), 'false');
    await page.locator('#drawer [data-close]').first().click();
    await selected(page, 'alex');
    assert.ok(await page.locator('#tree-edges .is-hot').count() > 0, 'Closing a profile preserves the traced person');
    checks.push('Profile action preserves existing role restrictions');
    await page.locator('.nav-tab[data-view="myfamily"]').click();
    await page.waitForSelector('#myfamily-nodes .node');
    assert.ok(await page.locator('#myfamily-edges path').count() > 0, 'My Family still renders relationship paths');
    checks.push('My Family view regression smoke check');
  }
  await page.close();

  const mobile = await openPage({ width: 390, height: 844 }, true);
  const overflow = await mobile.evaluate(() => ({ doc: document.documentElement.scrollWidth, width: innerWidth }));
  await shot(mobile, 'mobile-overview');
  if (overflow.doc > overflow.width + 1) console.error('Mobile overflow elements:', await mobile.evaluate(() => [...document.querySelectorAll('body *')].filter(el => {
    const rect = el.getBoundingClientRect();
    return rect.width && rect.right > innerWidth + 1 && !el.closest('#tree-world');
  }).slice(0, 20).map(el => ({ tag: el.tagName, id: el.id, class: el.className, right: Math.round(el.getBoundingClientRect().right), width: Math.round(el.getBoundingClientRect().width) }))));
  assert.ok(overflow.doc <= overflow.width + 1, `Mobile page must not overflow horizontally (${overflow.doc} > ${overflow.width})`);
  if (!baseline) {
    await mobile.locator('#btn-find-me').click();
    await selected(mobile, 'alex');
    await shot(mobile, 'mobile-selected');
    const selectedOverflow = await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1);
    assert.ok(selectedOverflow, 'Selected mobile layout must not overflow horizontally');
    checks.push('Mobile overview and selected panel fit the viewport');

    await mobile.locator('#tree-selection [data-tree-action="clear"]').click();
    await mobile.locator('#btn-fit').click();
    const touchState = await mobile.evaluate(() => ({ scale: Canvas.scale, rect: Canvas.el.getBoundingClientRect().toJSON() }));
    const cdp = await mobile.context().newCDPSession(mobile);
    const middle = touchState.rect.left + touchState.rect.width / 2;
    const y = touchState.rect.top + 10;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: middle - 40, y, id: 1 }, { x: middle + 40, y, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: middle - 70, y, id: 1 }, { x: middle + 70, y, id: 2 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    assert.ok(await mobile.evaluate(() => Canvas.scale) > touchState.scale * 1.2, 'Two-finger gesture zooms the tree');
    checks.push('Two-finger touch zoom');
    await cdp.detach();
  }
  assert.deepEqual(errors, [], 'No uncaught browser errors');
  console.log(baseline ? 'Baseline snapshots captured.' : `PASS (${checks.length} groups):\n${checks.map(name => `- ${name}`).join('\n')}`);
} finally {
  await browser.close();
}
