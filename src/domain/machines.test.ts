import { existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  brandLogoUrl,
  formatSavedMachineName,
  isMachineRegistered,
  loadBrandCatalog,
  MACHINE_BRANDS,
  machineMatchesGroup,
  machineMatchesQuery,
} from './machines';
import { TOPSET_GROUPS } from './muscles';
import { machineKind } from '../components/MachineIcon';

const PUBLIC_DIR = resolve(process.cwd(), 'public');
const VALID_GROUPS = new Set(TOPSET_GROUPS.map((g) => g.code));
const VALID_MODES = new Set(['pin', 'plate', 'smith', 'cable', 'bodyweight']);
const VALID_BASIS = new Set(['total', 'per_side']);

function assertLocalLogoFile(url: string, label: string) {
  expect(url.startsWith('/brands/'), `${label} must be local /brands/`).toBe(true);
  expect(url).not.toMatch(/^https?:/i);
  const rel = url.replace(/^\//, '');
  const full = resolve(PUBLIC_DIR, rel);
  expect(existsSync(full), `${rel} missing`).toBe(true);
  const size = statSync(full).size;
  expect(size, `${rel} empty`).toBeGreaterThan(0);
  expect(size, `${rel} <= 40KB`).toBeLessThanOrEqual(40 * 1024);

  if (rel.endsWith('.svg')) {
    const svg = readFileSync(full, 'utf8');
    expect(svg).toMatch(/<svg[\s>]/i);
    expect(svg).not.toMatch(/<script/i);
    expect(svg).not.toMatch(/\son[a-z]+\s*=/i);
    const urls = svg.match(/https?:\/\/[^\s"'<>)]+/gi) ?? [];
    const externalUrls = urls.filter((u) => !u.startsWith('http://www.w3.org/') && !u.startsWith('https://www.w3.org/'));
    expect(externalUrls, `${rel} external URLs`).toEqual([]);
  } else if (rel.endsWith('.png')) {
    const buf = readFileSync(full);
    expect(buf.subarray(0, 4).toString('binary')).toBe('\x89PNG');
    const height = buf.readUInt32BE(20);
    expect(height, `${rel} height >= 80`).toBeGreaterThanOrEqual(80);
  }
}

describe('머신 회사 로고 로컬 자산 검증', () => {
  it('모든 회사가 외부 주소가 아닌 /brands/ 로컬 파일 경로를 가진다', () => {
    expect(MACHINE_BRANDS.length).toBe(12);
    for (const b of MACHINE_BRANDS) {
      const url = brandLogoUrl(b);
      expect(url, `${b.id} logo`).toBeTruthy();
      expect(url!.startsWith('/brands/'), `${b.id} must be local /brands/`).toBe(true);
      expect(url).not.toMatch(/^https?:/i);
      expect('domain' in b).toBe(false);
    }
  });

  it('모든 /brands/ 파일(라이트·다크)이 실제 존재하고 40KB 이하이며, PNG는 높이 80px 이상이고 SVG는 안전하다', () => {
    const darkPlateBrands = new Set(['matrix', 'nautilus', 'precor']);
    for (const b of MACHINE_BRANDS) {
      assertLocalLogoFile(b.logo!, `${b.id} light`);
      if (darkPlateBrands.has(b.id)) {
        expect(b.logoDark, `${b.id} dark plate`).toBe(true);
      } else if (b.id !== 'technogym') {
        expect(b.logoDark, `${b.id} no plate`).toBeFalsy();
        expect(b.logoDarkSrc, `${b.id} logoDarkSrc`).toBeTruthy();
        assertLocalLogoFile(b.logoDarkSrc!, `${b.id} dark`);
      } else {
        expect(b.logoDark, 'technogym no white plate').toBeFalsy();
      }
    }
  });
});

describe('12개 브랜드 전수 머신 카탈로그 정합성 및 규칙 검증', () => {
  it('전 브랜드 동적 카탈로그의 id·(name, series)·부위·방식·중량기준·단종 정렬 순서가 올바르다', async () => {
    const globalIds = new Set<string>();
    let totalCount = 0;

    for (const brand of MACHINE_BRANDS) {
      const list = await loadBrandCatalog(brand.id);
      expect(list.length, `${brand.id} catalog empty`).toBeGreaterThanOrEqual(40);
      totalCount += list.length;

      const brandNameSeries = new Set<string>();
      let seenDisc = false;
      for (const m of list) {
        expect(m.id.startsWith(`${brand.id}.`), `${m.id} prefix`).toBe(true);
        expect(globalIds.has(m.id), `duplicate global id: ${m.id}`).toBe(false);
        globalIds.add(m.id);

        const nsKey = `${m.name}::${m.series}`;
        expect(brandNameSeries.has(nsKey), `duplicate name+series in ${brand.id}: ${nsKey}`).toBe(false);
        brandNameSeries.add(nsKey);

        if (m.discontinued) seenDisc = true;
        else expect(seenDisc, `${brand.id} active item after discontinued: ${m.id}`).toBe(false);

        expect(m.name.trim().length, `${m.id} name empty`).toBeGreaterThan(0);
        expect(m.en.trim().length, `${m.id} en empty`).toBeGreaterThan(0);
        expect(m.series.trim().length, `${m.id} series empty`).toBeGreaterThan(0);
        expect(VALID_MODES.has(m.mode), `${m.id} invalid mode ${m.mode}`).toBe(true);
        expect(VALID_BASIS.has(m.loadBasis), `${m.id} invalid loadBasis ${m.loadBasis}`).toBe(true);
        expect(m.groups.length, `${m.id} empty groups`).toBeGreaterThan(0);
        for (const g of m.groups) {
          expect(VALID_GROUPS.has(g), `${m.id} invalid group ${g}`).toBe(true);
        }
      }
    }
    expect(totalCount).toBeGreaterThanOrEqual(1200);
  });

  it('전 제품 영문 이름과 부위(groups)가 낱말 단위로 정확히 일치한다', async () => {
    // 명시적 예외: 'Without Chest Support'(가슴 패드 없음->등), 'Chest Weight'(케이블 정글 전반)
    const chestExceptions = new Set(['gym80.3039', 'drax.chest-weight']);

    for (const brand of MACHINE_BRANDS) {
      const list = await loadBrandCatalog(brand.id);
      for (const m of list) {
        const low = m.en.toLowerCase();

        // 1. chest press|bench press|pec -> chest
        if (/\b(chest press|bench press|pectoral|pec deck|pec fly)\b/.test(low) && !chestExceptions.has(m.id)) {
          expect(m.groups, `${m.id} (${m.en}) missing chest`).toContain('chest');
        }
        // 2. leg|calf|glute|hip|squat -> legs
        if (/\b(leg|calf|glute|glutes|gluteus|hip|squat)\b/.test(low)) {
          expect(m.groups, `${m.id} (${m.en}) missing legs`).toContain('legs');
        }
        // 3. Iso-Lateral 비광배 기구가 back을 잘못 포함하지 않아야 한다
        if (/\biso[- ]lateral\b/.test(low) && !/\b(lat|pulldown|row|pullover|back)\b/.test(low)) {
          expect(m.groups, `${m.id} (${m.en}) leaked back`).not.toContain('back');
        }
        // 4. Dip 머신(친/딥 어시스트 제외)은 triceps를 포함하고 back을 포함하지 않아야 한다
        if (/\b(dip|dips)\b/.test(low) && !/\b(chin|chinning)\b/.test(low)) {
          expect(m.groups, `${m.id} (${m.en}) missing triceps`).toContain('triceps');
          expect(m.groups, `${m.id} (${m.en}) dip leaked back`).not.toContain('back');
        }
        // 5. Lateral Raise / Shoulder Press / Viking Press -> shoulders (어깨 단독이 아닌 콤보 외 back 금지)
        if (/\b(lateral raise|shoulder press|viking press)\b/.test(low)) {
          expect(m.groups, `${m.id} (${m.en}) missing shoulders`).toContain('shoulders');
          if (!/\b(lat|back|multi)\b/.test(low) && m.mode !== 'cable') {
            expect(m.groups, `${m.id} (${m.en}) shoulder leaked back`).not.toContain('back');
          }
        }
        // 6. 순수 리어 델트 전용 기구 -> shoulders 전용
        if (/\b(reverse fly|butterfly reverse)\b/.test(low) && !/\b(pec|pectoral|chest|combo|dual)\b/.test(low)) {
          expect(m.groups, `${m.id} (${m.en}) reverse fly should be shoulders only`).toEqual(['shoulders']);
        }
        // 7. 일반 스미스 머신 통일 규칙
        if (m.mode === 'smith' && !/\b(shoulder|row)\b/.test(low)) {
          expect(m.groups, `${m.id} (${m.en}) smith rule`).toEqual(['legs', 'chest', 'shoulders']);
        }
        // 8. 범용 케이블 머신(biceps, triceps 포함)
        if (/\b(functional trainer|dual adjustable pulley|cable crossover|freedom trainer)\b/.test(low)) {
          expect(m.groups, `${m.id} cable missing biceps`).toContain('biceps');
          expect(m.groups, `${m.id} cable missing triceps`).toContain('triceps');
        }
      }
    }
  });

  it('전 제품 한글 이름에 핵심 낱말·금지어·괄호 짝·중복 단어가 이상 없다', async () => {
    const extExceptions = new Set(['hammer.plate-loaded-tibia-dorsi-flexion', 'cybex.vr3-12080', 'cybex.vrs-arm-extension']);
    for (const brand of MACHINE_BRANDS) {
      const list = await loadBrandCatalog(brand.id);
      for (const m of list) {
        const low = m.en.toLowerCase();
        // 금지어 · 괄호 · 중복 단어
        expect(m.name, `${m.id} forbidden '제외'`).not.toContain('제외');
        expect(m.name, `${m.id} forbidden 'undefined'`).not.toContain('undefined');
        expect(m.name, `${m.id} forbidden 'null'`).not.toContain('null');
        const opens = (m.name.match(/\(/g) ?? []).length;
        const closes = (m.name.match(/\)/g) ?? []).length;
        expect(opens, `${m.id} unbalanced parens: ${m.name}`).toBe(closes);
        expect(m.name, `${m.id} duplicated '듀얼': ${m.name}`).not.toMatch(/듀얼.*듀얼/);

        // 핵심 낱말 한글 포함
        if (/\b(dip|dips)\b/.test(low)) expect(m.name, `${m.id} (${m.en})`).toContain('딥');
        if (/\bleg press\b/.test(low)) expect(m.name, `${m.id} (${m.en})`).toContain('레그 프레스');
        if (/\bhack\b/.test(low)) expect(m.name, `${m.id} (${m.en})`).toContain('핵');
        if (/\bviking\b/.test(low)) expect(m.name, `${m.id} (${m.en})`).toContain('바이킹');
        if (/\blow row\b/.test(low)) expect(m.name, `${m.id} (${m.en})`).toContain('로우 로우');
        if (/\bextension\b/.test(low) && !extExceptions.has(m.id)) {
          expect(m.name, `${m.id} (${m.en})`).toContain('익스텐션');
        }
      }
    }
  });

  it('브랜드별 핵심 정정 사례(Precor/Panatta/Hammer/Nautilus/Arsenal/Life Fitness)가 정확하다', async () => {
    const precor = await loadBrandCatalog('precor');
    const rsl208 = precor.find((m) => m.model === 'RSL0208');
    const rsl215 = precor.find((m) => m.model === 'RSL0215');
    const dpl603 = precor.find((m) => m.model === 'DPL0603');
    const dpl601 = precor.find((m) => m.model === 'DPL0601');
    expect(rsl208?.name).toBe('트라이셉스 익스텐션');
    expect(rsl215?.name).toBe('시티드 딥');
    expect(rsl215?.groups).toContain('triceps');
    expect(dpl603?.name).toBe('핵 스쿼트');
    expect(dpl601?.name).toBe('앵글드 레그 프레스');

    const panatta = await loadBrandCatalog('panatta');
    const fitEvoItem = panatta.find((m) => m.model === '1FE456');
    expect(fitEvoItem?.series).toContain('FitEvo');
    expect(fitEvoItem?.mode).toBe('pin');

    const hs = await loadBrandCatalog('hammer');
    const superSquat = hs.find((m) => m.id === 'hammer.super-squat-press');
    expect(superSquat?.name).toBe('슈퍼 스쿼트 프레스');
    expect(superSquat?.groups).toEqual(['legs']);
    expect(superSquat?.loadBasis).toBe('per_side');
    expect(hs.filter((m) => m.name === '콤보 트위스트').length).toBe(1);

    const naut = await loadBrandCatalog('nautilus');
    const armCrunch = naut.find((m) => m.model === 'HSAC3');
    expect(armCrunch?.groups).toEqual(['abs', 'biceps', 'triceps']);
    expect(naut.some((m) => m.series.includes('Nitro'))).toBe(false);

    const lf = await loadBrandCatalog('lifefitness');
    expect(lf.some((m) => /home gym|fit 3/i.test(m.en))).toBe(false);
  });

  it('옛 이름으로 복수 시리즈가 모호할 때는 숨기지 않고, 새 형식 또는 단일 별칭일 때만 숨긴다', async () => {
    const precor = await loadBrandCatalog('precor');
    const dplChest = precor.find((m) => m.model === 'DPL0540')!;
    const vitChest = precor.find((m) => m.model === 'VSL001BP')!;
    expect(dplChest.name).toBe('체스트 프레스');
    expect(vitChest.name).toBe('체스트 프레스');

    // 옛 이름 '체스트 프레스|프리코' 만으로는 어느 시리즈인지 알 수 없으므로 어느 시리즈에서도 숨기지 않는다
    const legacyAmbiguous = new Set(['체스트 프레스|프리코']);
    expect(isMachineRegistered(dplChest, '프리코', precor, legacyAmbiguous)).toBe(false);
    expect(isMachineRegistered(vitChest, '프리코', precor, legacyAmbiguous)).toBe(false);

    // 새 형식('체스트 프레스 · Discovery Plate Loaded|프리코')으로는 해당 시리즈만 정확히 숨긴다
    const dplQualified = formatSavedMachineName(dplChest, precor);
    expect(dplQualified).toContain('·');
    const newSaved = new Set([`${dplQualified}|프리코`]);
    expect(isMachineRegistered(dplChest, '프리코', precor, newSaved)).toBe(true);
    expect(isMachineRegistered(vitChest, '프리코', precor, newSaved)).toBe(false);

    // 단일 매칭 별칭(해머 스트렝스의 '아이소 래터럴 체스트 프레스')은 해당 1대만 숨긴다
    const hs = await loadBrandCatalog('hammer');
    const hsBench = hs.find((m) => m.id === 'hammer.iso-lateral-bench-press')!;
    expect(isMachineRegistered(hsBench, '해머 스트렝스', hs, new Set(['아이소 래터럴 체스트 프레스|해머 스트렝스']))).toBe(true);
  });

  it('띄어쓰기 무시 검색과 MachineIcon 매핑이 정상 동작한다', async () => {
    const hs = await loadBrandCatalog('hammer');
    const belt = hs.find((m) => m.name.includes('벨트 스쿼트'))!;
    expect(machineMatchesGroup(belt, 'legs')).toBe(true);
    expect(machineMatchesQuery(belt, '벨트스쿼트')).toBe(true);
    expect(machineKind('시티드 딥')).toBe('triceps');
    expect(machineKind('바이킹 프레스')).toBe('shoulder');
    expect(machineKind('글루트 드라이브')).toBe('legpress');
    expect(machineKind('슈퍼 스쿼트 프레스')).toBe('hack');
  });
});
