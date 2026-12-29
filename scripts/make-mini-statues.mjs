// 미리 찍은 작은 석상 그림(0, 20, 40, 60, 80, 100)과 몸 마스크를 public/statue/mini/에 만든다.
// mountStatue.ts의 snapshot()을 그대로 호출해 앱과 같은 각도·빛·재질로 찍는다.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';

const STEPS = [0, 20, 40, 60, 80, 100];
const MAX_BYTES = 40 * 1024;
const WIDTH = 400;
const HEIGHT = 640;

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const outDir = resolve(root, 'public/statue/mini');

const pwCandidates = [
  process.argv[2],
  process.env.PLAYWRIGHT_PATH,
  resolve(root, 'node_modules/playwright'),
].filter(Boolean);

const pwPath = pwCandidates.find((p) => existsSync(resolve(p, 'package.json')));
assert(pwPath, 'Playwright 패키지를 찾지 못했습니다. 인자로 경로를 넘겨 주세요.');
const pw = createRequire(resolve(pwPath, 'package.json'))(pwPath);

const server = await createServer({
  root,
  configFile: false,
  envDir: false,
  server: { host: '127.0.0.1', port: 0, watch: null },
  plugins: [react()],
});

let browser;
try {
  await server.listen();
  const baseUrl = server.resolvedUrls.local[0];
  browser = await pw.chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on('pageerror', (err) => console.error('[pageerror]', err));

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  const results = await page.evaluate(async ({ steps, width, height, maxBytes }) => {
    const { mount } = await import('/src/statue/mountStatue.ts');
    const canvas = document.createElement('canvas');
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    document.body.replaceChildren(canvas);

    const makeLevels = (val) => ({
      chest: val,
      back: val,
      legs: val,
      shoulder: val,
      biceps: val,
      triceps: val,
      abs: val,
    });

    let resolveReady;
    const readyDone = new Promise((res, rej) => {
      resolveReady = { res, rej };
    });

    const instance = mount(canvas, {
      levels: makeLevels(0),
      theme: 'light',
      onReady: () => resolveReady.res(),
      onError: () => resolveReady.rej(new Error('석상 렌더링 오류')),
    });
    await readyDone;

    const toBase64 = async (blob) => {
      const buf = await blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      return btoa(bin);
    };

    const output = [];
    try {
      for (const step of steps) {
        instance.setLevels(makeLevels(step));
        let snap;
        for (const quality of [0.84, 0.78, 0.72, 0.65, 0.58]) {
          snap = await instance.snapshot({ width, height, quality, maskQuality: 0.88, theme: 'light' });
          if (snap.image.size <= maxBytes && snap.mask.size <= maxBytes) break;
        }
        output.push({
          step,
          footRatio: Number(snap.footRatio.toFixed(4)),
          headRatio: Number(snap.headRatio.toFixed(4)),
          imageSize: snap.image.size,
          maskSize: snap.mask.size,
          imageType: snap.image.type,
          maskType: snap.mask.type,
          imageB64: await toBase64(snap.image),
          maskB64: await toBase64(snap.mask),
        });
      }
    } finally {
      instance.dispose();
    }
    return output;
  }, { steps: STEPS, width: WIDTH, height: HEIGHT, maxBytes: MAX_BYTES });

  await mkdir(outDir, { recursive: true });
  const metrics = {};
  for (const item of results) {
    assert.equal(item.imageType, 'image/webp', `male-${item.step} image type is ${item.imageType}`);
    assert.equal(item.maskType, 'image/webp', `male-${item.step} mask type is ${item.maskType}`);
    assert(item.imageSize <= MAX_BYTES, `male-${item.step}.webp 크기 초과: ${item.imageSize}`);
    assert(item.maskSize <= MAX_BYTES, `male-${item.step}-mask.webp 크기 초과: ${item.maskSize}`);

    await writeFile(resolve(outDir, `male-${item.step}.webp`), Buffer.from(item.imageB64, 'base64'));
    await writeFile(resolve(outDir, `male-${item.step}-mask.webp`), Buffer.from(item.maskB64, 'base64'));
    metrics[item.step] = {
      footRatio: item.footRatio,
      headRatio: item.headRatio,
      imageBytes: item.imageSize,
      maskBytes: item.maskSize,
    };
  }
  console.log('미니 석상 6단계 생성 완료:', JSON.stringify(metrics, null, 2));
} finally {
  await browser?.close();
  await server.close();
}
