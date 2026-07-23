// Crop the 3x4 grid of circular food tiles out of the "YOO GOT SERVED" posters.
//
// Two modes:
//   MODE=calibrate node recipe_crop.mjs <poster.png>   → writes an overlay PNG
//        (poster with translucent circles + crop boxes drawn) so I can eyeball
//        whether the geometry lines up. Saved to ./crop-debug/<name>-overlay.png
//   MODE=crop node recipe_crop.mjs <poster.png> <outDir> → writes 12 circular
//        tile PNGs (transparent outside the circle) named r{row}c{col}.png.
//
// Geometry is in natural 1294x2000 px and identical across all posters.
// Override via env: LEFT_CX, PITCH_X, TOP_CY, PITCH_Y, RADIUS.
import { chromium } from 'playwright';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { join, basename } from 'node:path';

const poster = process.argv[2];
const outDir = process.argv[3] || './crop-debug';
const MODE = process.env.MODE || 'calibrate';
const INSET = Number(process.env.INSET || 24);   // crop this far inside the detected ring
const YSHIFT = Number(process.env.YSHIFT || 16);  // shift crop center up to trim label-occluded bottom

const G = {
  cols: 3, rows: 4,
  leftCx: Number(process.env.LEFT_CX || 233),
  pitchX: Number(process.env.PITCH_X || 414),
  topCy:  Number(process.env.TOP_CY  || 430),
  pitchY: Number(process.env.PITCH_Y || 396),
  radius: Number(process.env.RADIUS  || 150),
  W: 1294, H: 2000,
};

const centers = [];
for (let r = 0; r < G.rows; r++)
  for (let c = 0; c < G.cols; c++)
    centers.push({ r, c, cx: G.leftCx + c * G.pitchX, cy: G.topCy + r * G.pitchY });

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: G.W, height: G.H }, deviceScaleFactor: 1 });
const dataUrl = 'data:image/png;base64,' + (await readFile(poster)).toString('base64');

await mkdir(outDir, { recursive: true });

const result = await page.evaluate(async ({ fileUrl, G, centers, MODE, INSET, YSHIFT }) => {
  const img = new Image();
  img.src = fileUrl;
  await img.decode();

  if (MODE === 'calibrate') {
    const cv = document.createElement('canvas');
    cv.width = G.W; cv.height = G.H;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0, G.W, G.H);
    ctx.lineWidth = 4;
    for (const { cx, cy } of centers) {
      ctx.strokeStyle = 'rgba(255,0,0,0.9)';
      ctx.beginPath(); ctx.arc(cx, cy, G.radius, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(0,80,255,0.8)';
      ctx.strokeRect(cx - G.radius, cy - G.radius, G.radius * 2, G.radius * 2);
    }
    return { overlay: cv.toDataURL('image/png') };
  }

  // crop mode: the poster is a pixel-identical template, so we use the exact
  // measured grid (passed in via centers, which are the ring CENTERS) and crop
  // the food disc just INSIDE the decorative ring onto a uniform cream 4:3
  // canvas — dropping the ring + drop-shadow, and trimming the label badge that
  // overlaps the bottom of each circle. No per-tile detection needed.
  const OR = 138, OW = 404, OH = 303, ocx = 202, ocy = 152; // normalized 4:3 output
  const cropR = Math.max(60, G.radius - INSET);              // inside the ring → pure food
  const out = [];
  for (const { r, c, cx, cy } of centers) {
    const cyc = cy - YSHIFT;   // shift up so the label-occluded bottom is trimmed
    const cv = document.createElement('canvas');
    cv.width = OW; cv.height = OH;
    const g = cv.getContext('2d');
    g.fillStyle = '#fbf8f2';
    g.fillRect(0, 0, OW, OH);
    g.save();
    g.beginPath();
    g.arc(ocx, ocy, OR, 0, Math.PI * 2);
    g.closePath();
    g.clip();
    g.drawImage(img, cx - cropR, cyc - cropR, cropR * 2, cropR * 2, ocx - OR, ocy - OR, OR * 2, OR * 2);
    g.restore();
    out.push({ r, c, cx, cy, dataUrl: cv.toDataURL('image/jpeg', 0.92) });
  }
  return { tiles: out, fallbacks: 0 };
}, { fileUrl: dataUrl, G, centers, MODE, INSET, YSHIFT });

function dataUrlToBuffer(d) {
  return Buffer.from(d.split(',')[1], 'base64');
}

if (MODE === 'calibrate') {
  const name = basename(poster).replace(/\.png$/i, '');
  const p = join(outDir, `${name}-overlay.png`);
  await writeFile(p, dataUrlToBuffer(result.overlay));
  console.log('saved', p);
} else {
  for (const t of result.tiles) {
    const p = join(outDir, `r${t.r}c${t.c}.jpg`);
    await writeFile(p, dataUrlToBuffer(t.dataUrl));
  }
  console.log(`saved ${result.tiles.length} tiles to ${outDir} (ring-detect fallbacks: ${result.fallbacks})`);
  if (process.env.DEBUG_DETECT) for (const t of result.tiles) console.log(`  r${t.r}c${t.c} cx=${t.cx} cy=${t.cy} rad=${t.rad} det=${t.detected}`);
}

await browser.close();
