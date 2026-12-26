import type { LoadBasis } from './types';
import type { MachineCatalogEntry, MachineMode } from './machineCatalog/types';

export type { MachineCatalogEntry, MachineMode };

export interface Machine {
  name: string;
  group: string;
  loadBasis: LoadBasis;
}

export interface MachineBrand {
  id: string;
  label: string;
  en: string;
  mark: string;
  /** 라이트·다크 겸용 로고 (logoDarkSrc가 없으면 다크에서도 사용) */
  logo?: string;
  /** 다크 모드 전용 로고 */
  logoDarkSrc?: string;
  /** 다크 모드에서 어두운 로고가 보이도록 밝은 배경판을 깐다 */
  logoDark?: boolean;
  note: string;
}

export const MACHINE_BRANDS: MachineBrand[] = [
  { id: 'hammer', label: '해머 스트렝스', en: 'Hammer Strength', mark: 'HS', logo: '/brands/hammer-strength.svg', logoDarkSrc: '/brands/hammer-strength-dark.svg', note: '플레이트 로드 · 그라운드 베이스 · 셀렉트' },
  { id: 'lifefitness', label: '라이프 피트니스', en: 'Life Fitness', mark: 'LF', logo: '/brands/lifefitness.svg', logoDarkSrc: '/brands/lifefitness-dark.svg', note: '인시그니아 · 액시엄 · 시그니처' },
  { id: 'technogym', label: '테크노짐', en: 'Technogym', mark: 'TG', logo: '/brands/technogym.svg', note: '셀렉션 900/700 · 아티스 · 퓨어 스트렝스' },
  { id: 'cybex', label: '싸이벡스', en: 'Cybex', mark: 'CY', logo: '/brands/cybex.png', logoDarkSrc: '/brands/cybex-dark.png', note: '프레스티지 VRS · 이온 · 이글 NX' },
  { id: 'matrix', label: '매트릭스', en: 'Matrix', mark: 'MX', logo: '/brands/matrix.svg', logoDark: true, note: '울트라 G7 · 아우라 · 버사 · 매그넘' },
  { id: 'panatta', label: '파나타', en: 'Panatta', mark: 'PA', logo: '/brands/panatta.png', logoDarkSrc: '/brands/panatta-dark.png', note: '프리웨이트 · HP · 모놀리스' },
  { id: 'gym80', label: '짐80', en: 'gym80', mark: '80', logo: '/brands/gym80.png', logoDarkSrc: '/brands/gym80-dark.png', note: '시그넘 · 퓨어 크래프트 · 스트롱' },
  { id: 'nautilus', label: '노틸러스', en: 'Nautilus', mark: 'NA', logo: '/brands/nautilus.svg', logoDark: true, note: '인스피레이션 · 임팩트 · 레버리지' },
  { id: 'precor', label: '프리코', en: 'Precor', mark: 'PR', logo: '/brands/precor.svg', logoDark: true, note: '레졸루트 · 바이탈리티 · 디스커버리' },
  { id: 'arsenal', label: '아스널 스트렝스', en: 'Arsenal Strength', mark: 'AS', logo: '/brands/arsenal.png', logoDarkSrc: '/brands/arsenal-dark.png', note: '리로디드 · 포지X · M-1' },
  { id: 'newtech', label: '뉴텍', en: 'Newtech', mark: 'NT', logo: '/brands/newtech.png', logoDarkSrc: '/brands/newtech-dark.png', note: '온힘 · 어드반스 · 엠토쳐' },
  { id: 'drax', label: '드랙스', en: 'DRAX', mark: 'DX', logo: '/brands/drax.png', logoDarkSrc: '/brands/drax-dark.png', note: '웰리브 프로 · 퓨어 플레이트 · 벡터' },
];

const catalogCache = new Map<string, MachineCatalogEntry[]>();

/** 브랜드별 머신 카탈로그를 선택한 브랜드만 동적으로 불러온다 */
export async function loadBrandCatalog(brandId: string): Promise<MachineCatalogEntry[]> {
  const cached = catalogCache.get(brandId);
  if (cached) return cached;
  let list: MachineCatalogEntry[];
  switch (brandId) {
    case 'hammer': list = (await import('./machineCatalog/hammer')).HAMMER_CATALOG; break;
    case 'lifefitness': list = (await import('./machineCatalog/lifefitness')).LIFEFITNESS_CATALOG; break;
    case 'technogym': list = (await import('./machineCatalog/technogym')).TECHNOGYM_CATALOG; break;
    case 'cybex': list = (await import('./machineCatalog/cybex')).CYBEX_CATALOG; break;
    case 'matrix': list = (await import('./machineCatalog/matrix')).MATRIX_CATALOG; break;
    case 'panatta': list = (await import('./machineCatalog/panatta')).PANATTA_CATALOG; break;
    case 'gym80': list = (await import('./machineCatalog/gym80')).GYM80_CATALOG; break;
    case 'nautilus': list = (await import('./machineCatalog/nautilus')).NAUTILUS_CATALOG; break;
    case 'precor': list = (await import('./machineCatalog/precor')).PRECOR_CATALOG; break;
    case 'arsenal': list = (await import('./machineCatalog/arsenal')).ARSENAL_CATALOG; break;
    case 'newtech': list = (await import('./machineCatalog/newtech')).NEWTECH_CATALOG; break;
    case 'drax': list = (await import('./machineCatalog/drax')).DRAX_CATALOG; break;
    default: list = [];
  }
  catalogCache.set(brandId, list);
  return list;
}

const normSearch = (s: string) => s.replace(/\s+/g, '').toLowerCase();

/** 해당 부위(group)에 속하는지 판별 */
export const machineMatchesGroup = (m: MachineCatalogEntry, group: string) => m.groups.includes(group);

/** 띄어쓰기를 무시하고 한글명, 영문명, 시리즈명, 모델명, 별칭으로 검색 */
export function machineMatchesQuery(m: MachineCatalogEntry, query: string): boolean {
  const q = normSearch(query);
  if (!q) return true;
  if (normSearch(m.name).includes(q)) return true;
  if (normSearch(m.en).includes(q)) return true;
  if (normSearch(m.series).includes(q)) return true;
  if (m.model && normSearch(m.model).includes(q)) return true;
  if (m.aliases?.some((a) => normSearch(a).includes(q))) return true;
  return false;
}

/** 시리즈 표시에서 짧은 영문 라인명만 추출 (저장 시 동일 이름 구분용) */
export const shortSeriesName = (series: string) => series.replace(/\s*\([^)]*\)\s*$/, '').trim();

/** 한 회사 안에 같은 한글 이름 머신이 여러 시리즈에 있으면 저장 이름에 시리즈명을 붙여 구분한다 */
export function formatSavedMachineName(entry: MachineCatalogEntry, catalog: MachineCatalogEntry[]): string {
  const distinctSeries = new Set(catalog.filter((x) => x.name === entry.name).map((x) => x.series));
  if (distinctSeries.size <= 1) return entry.name;
  return `${entry.name} · ${shortSeriesName(entry.series)}`;
}

/** 기존에 저장된 종목이 현재 카탈로그 머신과 겹치는지 확인 (모호한 옛 이름은 숨기지 않음) */
export function isMachineRegistered(
  entry: MachineCatalogEntry,
  brandLabel: string,
  catalog: MachineCatalogEntry[],
  existingKeys: Set<string>,
): boolean {
  const qualified = formatSavedMachineName(entry, catalog);
  if (existingKeys.has(`${qualified}|${brandLabel}`)) return true;

  const sameNameSeriesCount = new Set(catalog.filter((x) => x.name === entry.name).map((x) => x.series)).size;
  if (sameNameSeriesCount === 1 && existingKeys.has(`${entry.name}|${brandLabel}`)) {
    return true;
  }

  if (entry.aliases) {
    for (const alias of entry.aliases) {
      if (!existingKeys.has(`${alias}|${brandLabel}`)) continue;
      const matches = catalog.filter((x) => x.name === alias || x.aliases?.includes(alias));
      if (matches.length === 1 && matches[0].id === entry.id) {
        return true;
      }
    }
  }
  return false;
}

/**
 * 저장된 종목 이름(단일 이름, `이름 · 시리즈`, 또는 옛 별칭)과 브랜드 id로 카탈로그 항목을 찾는다.
 * 동명이 여러 시리즈에 있는데 시리즈 접미사가 없거나 별칭이 모호하면 null을 반환한다.
 */
export function resolveCatalogEntry(
  brandId: string,
  exerciseName: string,
  catalog: MachineCatalogEntry[],
): MachineCatalogEntry | null {
  const target = exerciseName.trim();
  if (!brandId || !target || catalog.length === 0) return null;

  const entries = catalog.filter((e) => e.id.startsWith(`${brandId}.`));
  if (entries.length === 0) return null;

  const formattedMatches = entries.filter((e) => formatSavedMachineName(e, entries) === target);
  if (formattedMatches.length === 1) return formattedMatches[0];

  const sep = target.indexOf(' · ');
  if (sep > 0) {
    const baseName = target.slice(0, sep).trim();
    const seriesPart = target.slice(sep + 3).trim();
    const qualifiedMatches = entries.filter(
      (e) => e.name === baseName && shortSeriesName(e.series) === seriesPart,
    );
    if (qualifiedMatches.length === 1) return qualifiedMatches[0];
  }

  // 여러 시리즈에 같은 이름이 있는데 시리즈 접미사가 없으면 엉뚱한 시리즈 사진을 띄우지 않는다
  if (entries.some((e) => e.name === target)) return null;

  const aliasMatches = entries.filter((e) => e.aliases?.includes(target));
  if (aliasMatches.length === 1) return aliasMatches[0];

  return null;
}

export const MODE_LABEL: Record<MachineMode, string> = {
  pin: '핀',
  plate: '원판',
  smith: '스미스',
  cable: '케이블',
  bodyweight: '맨몸',
};

/** 기구·변형 칸 값으로 회사 찾기 */
export const brandByLabel = (label: string | null) => MACHINE_BRANDS.find((b) => b.label === label) ?? null;

/** 회사 로고: 앱에 넣어 둔 공식 파일만 쓴다 (외부 호출 없음) */
export const brandLogoUrl = (b: MachineBrand) => b.logo ?? null;

/** 실제 머신 사진 검색 (새 창) */
export const machinePhotoSearchUrl = (b: MachineBrand, machine: string) =>
  `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${b.en} ${machine} machine`)}`;
