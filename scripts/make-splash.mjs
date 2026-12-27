// iPhone 시작 이미지 생성. index.html의 스플래시를 크롬으로 그대로 찍어 웹 스플래시와 똑같이 만든다.
// 실행: CHROME_PATH=<크롬 실행 파일> node scripts/make-splash.mjs
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// [가로 pt, 세로 pt, 배율]
const devices = [
  [440, 956, 3], [430, 932, 3], [420, 912, 3], [402, 874, 3], [393, 852, 3], [390, 844, 3],
  [428, 926, 3], [375, 812, 3], [414, 896, 3], [414, 896, 2], [375, 667, 2],
];
const chromePath = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const rootUrl = new URL('../', import.meta.url);
const output = new URL('public/splash/', rootUrl);
mkdirSync(output, { recursive: true });

// 스플래시의 첫 장면(돌판이 크고 원판을 꽂기 전)만 남긴다: 앱 코드와 움직임을 빼고, 무늬 파일은 문서 안에 넣는다.
const html = readFileSync(new URL('index.html', rootUrl), 'utf8')
  .replace(/<script[\s\S]*?<\/script>/g, '')
  .replace(/<link [^>]*>/g, '')
  .replace(/url\('(\/textures\/[^']+)'\)/g, (_, path) =>
    `url('data:image/webp;base64,${readFileSync(new URL(`public${path}`, rootUrl)).toString('base64')}')`)
  .replace('</style>', '* { animation: none !important; transition: none !important; } .splash-plate { visibility: hidden; } #splash-slab { transform: none; }</style>');

const chrome = spawn(chromePath, [
  '--headless', '--remote-debugging-port=0', `--user-data-dir=${mkdtempSync(join(tmpdir(), 'splash-'))}`, 'about:blank',
], { stdio: ['ignore', 'ignore', 'pipe'] });
try {
  const port = await new Promise((resolve, reject) => {
    let log = '';
    chrome.on('error', reject);
    chrome.stderr.on('data', (data) => {
      log += data;
      const match = log.match(/ws:\/\/127\.0\.0\.1:(\d+)/);
      if (match) resolve(match[1]);
    });
  });
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const socket = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((resolve) => { socket.onopen = resolve; });
  let lastId = 0;
  const waiting = new Map();
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    const entry = waiting.get(message.id);
    if (!entry) return;
    waiting.delete(message.id);
    if (message.error) entry.reject(new Error(message.error.message));
    else entry.resolve(message.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    waiting.set(++lastId, { resolve, reject });
    socket.send(JSON.stringify({ id: lastId, method, params }));
  });

  await send('Page.enable');
  const { frameTree } = await send('Page.getFrameTree');
  for (const mode of ['light', 'dark']) {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: mode }] });
    await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html });
    for (const [width, height, scale] of devices) {
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: true });
      await send('Runtime.evaluate', {
        expression: 'new Promise((r) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(r)), 120))',
        awaitPromise: true,
      });
      const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 82 });
      writeFileSync(new URL(`${width * scale}x${height * scale}-${mode}.jpg`, output), Buffer.from(data, 'base64'));
    }
  }
  socket.close();
  console.log(`시작 이미지 ${devices.length * 2}장 생성 완료`);
} finally {
  chrome.kill();
}
