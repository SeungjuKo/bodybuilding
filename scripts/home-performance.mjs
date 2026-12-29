import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { createServer } from 'vite';

const [playwrightPath, chromiumAddress, webkitAddress] = process.argv.slice(2);
assert(playwrightPath && chromiumAddress && webkitAddress, 'Playwright 경로와 Chromium·WebKit 연결 주소가 필요합니다.');
const pw = createRequire(resolve(playwrightPath, 'package.json'))(playwrightPath);
const captureDir = '.codex캡처';
const beforeRevision = '52ef830';
const files = new Set([
  'src/components/AminoDayBar.tsx', 'src/components/AminoPool.tsx', 'src/data/selectors.ts',
  'src/data/store.tsx', 'src/domain/calc.ts', 'src/pages/Home.tsx', 'src/pages/WeightPage.tsx',
]);
const clock = '2026-12-29T13:00:00+09:00';
const count = (name) => `window.__homeMeasure?.count('${name}');`;

function insertAfter(source, anchor, code) {
  assert(source.includes(anchor), `계측 위치 없음: ${anchor}`);
  return source.replace(anchor, `${anchor}\n${code}`);
}

function instrument(source, file, before) {
  switch (file) {
    case 'src/main.tsx':
      // 개발용 StrictMode의 중복 호출을 빼고 홈 마운트 1회를 잰다.
      return source.replace(/<\/?StrictMode>/g, '');
    case 'src/domain/calc.ts':
      source = insertAfter(source, 'export function indexFoods(foods: Food[]): Map<string, Food[]> {', count('음식 호출'));
      source = insertAfter(source, 'const m = new Map<string, Food[]>();', count('음식 재계산'));
      source = insertAfter(source, before
        ? 'export function musclesByDaily(snap: Snapshot): Map<string, string[]> {'
        : "export function musclesByDaily({ dailyMuscles }: Pick<Snapshot, 'dailyMuscles'>): Map<string, string[]> {", count('운동 부위 호출'));
      source = insertAfter(source, 'const m = new Map<string, string[]>();', count('운동 부위 재계산'));
      source = insertAfter(source, 'mus = musclesByDaily(snap)): Recovery {', count('회복 순회'));
      if (!before) source = insertAfter(source, 'const lastByGroup = new Map<string, string>();', count('회복 순회'));
      return insertAfter(source, 'export function weightPoints(dailies: DailyLog[], from: string, to: string): WeightPoint[] {',
        "if (from === '0000-01-01') window.__homeMeasure?.countFullWeight();");
    case 'src/components/AminoPool.tsx':
      if (!before) return source;
      source = insertAfter(source, 'export function useAminoIntakes() {', count('아미노산 호출'));
      return insertAfter(source, 'const intakes: AminoIntake[] = [];', count('아미노산 재계산'));
    case 'src/data/selectors.ts':
      if (before) return source;
      source = insertAfter(source, 'export function useAminoIntakes() {', count('아미노산 호출'));
      return insertAfter(source, 'const intakes: AminoIntake[] = [];', count('아미노산 재계산'));
    case 'src/data/store.tsx':
      return insertAfter(source, 'const [snap, setSnap] = useState<Snapshot>(emptySnapshot);',
        'if (snap.dailies.length === 740) window.__homeMeasure?.start();');
    case 'src/pages/Home.tsx':
      return insertAfter(source, 'export function Home() {',
        'useLayoutEffect(() => window.__homeMeasure?.finish(), []);');
    default:
      return source;
  }
}

async function runVersion(browsers, before) {
  const baseline = new Map(before ? [...files].map((file) => [
    file, execFileSync('git', ['show', `${beforeRevision}:${file}`], { encoding: 'utf8' }),
  ]) : []);
  const server = await createServer({
    configFile: false,
    envDir: false,
    cacheDir,
    server: { host: '127.0.0.1', port: 5188, watch: null },
    plugins: [{
      name: 'home-performance',
      enforce: 'pre',
      transform(source, id) {
        const file = relative(process.cwd(), id);
        if (files.has(file) || file === 'src/main.tsx') return instrument(baseline.get(file) ?? source, file, before);
      },
    }, react()],
  });
  try {
    const { twoYearsOfRecords } = await server.ssrLoadModule('/src/data/homePerformance.fixture.ts');
    const raw = JSON.stringify(twoYearsOfRecords());
    await server.listen();
    const url = server.resolvedUrls.local[0];
    const screens = {};
    const times = [];
    let counts;
    for (const [engine, browser] of Object.entries(browsers)) {
      const widths = engine === 'chromium' ? [375, 1440, 1440, 1440, 1440, 1440, 1440, 1440] : [375, 1440];
      for (const [run, width] of widths.entries()) {
        const context = await browser.newContext({
          viewport: { width, height: width === 375 ? 850 : 1000 },
          timezoneId: 'Asia/Seoul', reducedMotion: 'reduce', serviceWorkers: 'block',
        });
        try {
          await context.route('**/*', (route) => route.request().url().startsWith(url) ? route.continue() : route.abort());
          const page = await context.newPage();
          const errors = [];
          page.on('pageerror', (error) => errors.push(error.message));
          await page.clock.setFixedTime(new Date(clock));
          await page.addInitScript((raw) => {
            localStorage.setItem('bodybuilding-log:v2', raw);
            let start, elapsed;
            const counts = {};
            window.__homeMeasure = {
              start() { start ??= performance.now(); },
              count(key) { if (start != null && elapsed == null) counts[key] = (counts[key] ?? 0) + 1; },
              countFullWeight() {
                if (location.pathname === '/weight') counts['전체 체중 정렬'] = (counts['전체 체중 정렬'] ?? 0) + 1;
                else this.count('전체 체중 정렬');
              },
              finish() { if (start != null) elapsed ??= performance.now() - start; },
              result() { return { elapsed, counts }; },
            };
          }, raw);
          await page.goto(url);
          await page.locator('.home .recovery').waitFor();
          const result = await page.evaluate(() => window.__homeMeasure.result());
          assert(Number.isFinite(result.elapsed), '홈 렌더 시간 누락');
          if (engine === 'chromium' && width === 1440) times.push(result.elapsed);
          counts ??= result.counts;
          assert.deepEqual(counts, result.counts);
          if (run < 2) {
            const home = await page.locator('.home').evaluate((el) => ({
              text: el.innerText,
              aria: [...el.querySelectorAll('[aria-label]')].map((node) => node.getAttribute('aria-label')),
              paths: [...el.querySelectorAll('svg path[d]')].map((node) => node.getAttribute('d')),
              overflow: el.scrollWidth - el.clientWidth,
            }));
            await page.locator('#splash').waitFor({ state: 'detached' });
            if (!before) await page.screenshot({ path: `${captureDir}/홈-${engine}-${width}.png`, fullPage: true });
            await page.goto(new URL('weight', url).href);
            const view = page.locator('main.app');
            await view.getByText('최근 실측', { exact: true }).waitFor();
            const fullWeightSorts = await page.evaluate(() => window.__homeMeasure.result().counts['전체 체중 정렬'] ?? 0);
            assert.equal(fullWeightSorts, before ? 1 : 0, `${engine}-${width} 체중 30일 전체 정렬 횟수`);
            const weight = [];
            for (const label of ['30일', '90일', '1년', '전체']) {
              await view.getByRole('button', { name: label, exact: true }).click();
              weight.push(await view.innerText());
            }
            if (!before) {
              await view.getByRole('button', { name: '30일', exact: true }).click();
              await page.locator('#splash').waitFor({ state: 'detached' });
              await page.screenshot({ path: `${captureDir}/체중-${engine}-${width}.png`, fullPage: true });
            }
            screens[`${engine}-${width}`] = { home, weight };
          }
          assert.deepEqual(errors, [], '브라우저 오류');
        } finally {
          await context.close();
        }
      }
    }
    times.sort((a, b) => a - b);
    return { counts, times: times.map((ms) => Number(ms.toFixed(1))), screens };
  } finally {
    await server.close();
  }
}

await mkdir(captureDir, { recursive: true });
const cacheDir = await mkdtemp(join(tmpdir(), 'helse-vite-'));
const browsers = {};
try {
  browsers.chromium = await pw.chromium.connect(chromiumAddress);
  browsers.webkit = await pw.webkit.connect(webkitAddress);
  const before = await runVersion(browsers, true);
  const after = await runVersion(browsers, false);
  const expected = [
    { '음식 호출': 5, '음식 재계산': 5, '운동 부위 호출': 5, '운동 부위 재계산': 5, '회복 순회': 14, '아미노산 호출': 2, '아미노산 재계산': 2, '전체 체중 정렬': 1 },
    { '음식 호출': 4, '음식 재계산': 1, '운동 부위 호출': 3, '운동 부위 재계산': 1, '회복 순회': 1, '아미노산 호출': 2, '아미노산 재계산': 1 },
  ];
  for (const [i, version] of [before, after].entries()) {
    console.log(i === 0 ? '변경 전' : '변경 후', version.counts, '컴퓨터 홈 7회(ms)', version.times);
  }
  for (const [i, version] of [before, after].entries()) {
    assert.deepEqual(version.counts, expected[i]);
  }
  for (const key of Object.keys(before.screens)) {
    assert.deepEqual(after.screens[key], before.screens[key], `${key} 홈이나 체중 출력 차이`);
    console.log(`${key} 홈 표시와 체중 4개 기간 일치, 홈 가로 넘침 ${after.screens[key].home.overflow}px`);
  }
} finally {
  for (const browser of Object.values(browsers)) await browser.close();
  await rm(cacheDir, { recursive: true, force: true });
}
