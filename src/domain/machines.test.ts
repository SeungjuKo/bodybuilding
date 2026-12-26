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

describe('12개 브랜드 머신 카탈로그 정합성 및 호환성 검증', () => {
  it('전 브랜드 동적 카탈로그의 id 전역 유일성, 브랜드 내 (name, series) 유일성, 유효한 부위/방식/중량기준을 충족한다', async () => {
    const globalIds = new Set<string>();
    let totalCount = 0;

    for (const brand of MACHINE_BRANDS) {
      const list = await loadBrandCatalog(brand.id);
      expect(list.length, `${brand.id} catalog empty`).toBeGreaterThanOrEqual(40);
      totalCount += list.length;

      const brandNameSeries = new Set<string>();
      for (const m of list) {
        expect(m.id.startsWith(`${brand.id}.`), `${m.id} prefix`).toBe(true);
        expect(globalIds.has(m.id), `duplicate global id: ${m.id}`).toBe(false);
        globalIds.add(m.id);

        const nsKey = `${m.name}::${m.series}`;
        expect(brandNameSeries.has(nsKey), `duplicate name+series in ${brand.id}: ${nsKey}`).toBe(false);
        brandNameSeries.add(nsKey);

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

  it('띄어쓰기 무시 검색(한글/영문/모델/시리즈/별칭)과 부위별 다중 근육 매칭이 정확하다', async () => {
    const hs = await loadBrandCatalog('hammer');
    const belt = hs.find((m) => m.name.includes('벨트 스쿼트'));
    expect(belt).toBeDefined();
    expect(machineMatchesGroup(belt!, 'legs')).toBe(true);
    expect(machineMatchesQuery(belt!, '벨트스쿼트')).toBe(true);
    expect(machineMatchesQuery(belt!, 'BELTSQUAT')).toBe(true);

    const tg = await loadBrandCatalog('technogym');
    const multiMuscle = tg.find((m) => m.groups.includes('chest') && m.groups.includes('shoulders'));
    expect(multiMuscle).toBeDefined();
    expect(machineMatchesGroup(multiMuscle!, 'chest')).toBe(true);
    expect(machineMatchesGroup(multiMuscle!, 'shoulders')).toBe(true);

    const cybex = await loadBrandCatalog('cybex');
    const vr3Chest = cybex.find((m) => m.model === '12000');
    expect(vr3Chest).toBeDefined();
    expect(vr3Chest!.discontinued).toBe(true);
    expect(machineMatchesQuery(vr3Chest!, '12000')).toBe(true);
  });

  it('기존 저장 운동(별칭 및 시리즈 구분명 포함)이 미등록 중복으로 뜨지 않고 시리즈 구분 저장이 동작한다', async () => {
    const precor = await loadBrandCatalog('precor');
    const precorChest = precor.filter((m) => m.name === '컨버징 체스트 프레스' || m.aliases?.includes('체스트 프레스'));
    expect(precorChest.length).toBeGreaterThan(0);

    // 기존 사용자가 '체스트 프레스|프리코' 로 저장해 둔 경우
    const legacySaved = new Set(['체스트 프레스|프리코']);
    const canonical = precor.find((m) => m.model === 'RSL0414')!;
    expect(isMachineRegistered(canonical, '프리코', precor, legacySaved)).toBe(true);

    // 같은 한글명이 여러 시리즈에 공존하는 경우 저장 이름에 시리즈명이 붙어 구분된다
    const resLegExt = precor.find((m) => m.model === 'RSL0605')!;
    const vitLegExt = precor.find((m) => m.id === 'precor.vsl027bp' || m.name === '레그 익스텐션');
    expect(resLegExt).toBeDefined();
    expect(vitLegExt).toBeDefined();
    const resSaved = formatSavedMachineName(resLegExt, precor);
    expect(resSaved).toContain('·');
    expect(isMachineRegistered(resLegExt, '프리코', precor, new Set([`${resSaved}|프리코`]))).toBe(true);
  });

  it('MachineIcon이 확장된 신규 기구명(케이블/글루트/스미스/어시스트 등)을 올바른 동작 아이콘으로 분류한다', () => {
    expect(machineKind('글루트 드라이브')).toBe('legpress');
    expect(machineKind('힙 쓰러스트')).toBe('legpress');
    expect(machineKind('버티컬 스미스 머신')).toBe('hack');
    expect(machineKind('스탠딩 카프 레이즈')).toBe('hack');
    expect(machineKind('어시스트 친/딥')).toBe('pulldown');
    expect(machineKind('펙덱 플라이 / 리어 델트')).toBe('fly');
    expect(machineKind('듀얼 어저스터블 풀리')).toBe('generic');
    expect(machineKind('티바 로우')).toBe('row');
    expect(machineKind('힙 어덕터 / 앱덕터')).toBe('adductor');
    expect(machineKind('로터리 토르소')).toBe('crunch');
  });
});
