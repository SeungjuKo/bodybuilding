import type { LoadBasis } from './types';

/** 헬스장에서 많이 보는 머신 회사와 대표 머신. 종목 추가 때 고르면
 *  이름 = 머신 이름, 기구·변형 = 회사 이름 으로 저장된다 (DB 변경 없음). */
export interface Machine {
  name: string;
  group: string; // TOPSET_GROUPS 코드
  loadBasis: LoadBasis;
}
export interface MachineBrand {
  id: string;
  label: string; // 기구·변형 칸에 들어가는 이름
  en: string;
  mark: string; // 배지 이니셜 (로고를 못 불러올 때)
  logo?: string; // 앱에 넣어 둔 공식 로고(가로형)
  logoDarkSrc?: string; // 어두운 화면(@media prefers-color-scheme: dark) 전용 로고
  logoDark?: boolean; // 흰색 로고 전용 어두운 판
  note: string;
  machines: Machine[];
}

const pin = (name: string, group: string): Machine => ({ name, group, loadBasis: 'total' }); // 핀(웨이트 스택) 머신: 총중량
const plate = (name: string, group: string, loadBasis: LoadBasis = 'per_side'): Machine => ({ name, group, loadBasis }); // 원판 꽂는 머신: 한쪽당

/** 대부분 회사가 갖춘 핀 머신 기본 구성 */
const SELECTORIZED: Machine[] = [
  pin('체스트 프레스', 'chest'),
  pin('펙덱 플라이', 'chest'),
  pin('숄더 프레스', 'shoulders'),
  pin('리어 델트', 'shoulders'),
  pin('랫 풀다운', 'back'),
  pin('시티드 로우', 'back'),
  pin('레그 프레스', 'legs'),
  pin('레그 익스텐션', 'legs'),
  pin('시티드 레그 컬', 'legs'),
  pin('바이셉스 컬', 'biceps'),
  pin('트라이셉스 익스텐션', 'triceps'),
  pin('앱도미널 크런치', 'abs'),
];

/** 원판 꽂는 머신 기본 구성 */
const PLATE_LOADED: Machine[] = [
  plate('체스트 프레스', 'chest'),
  plate('인클라인 프레스', 'chest'),
  plate('숄더 프레스', 'shoulders'),
  plate('랫 풀다운', 'back'),
  plate('로우', 'back'),
  plate('하이 로우', 'back'),
  plate('핵 스쿼트', 'legs', 'total'),
  plate('레그 프레스', 'legs', 'total'),
  plate('펜듈럼 스쿼트', 'legs', 'total'),
];

export const MACHINE_BRANDS: MachineBrand[] = [
  {
    id: 'hammer', label: '해머 스트렝스', en: 'Hammer Strength', mark: 'HS', logo: '/brands/hammer-strength.svg', logoDarkSrc: '/brands/hammer-strength-dark.svg', note: '원판 머신의 대명사',
    machines: [
      plate('아이소 래터럴 체스트 프레스', 'chest'),
      plate('아이소 래터럴 인클라인 프레스', 'chest'),
      plate('아이소 래터럴 디클라인 프레스', 'chest'),
      plate('아이소 래터럴 와이드 체스트', 'chest'),
      plate('아이소 래터럴 숄더 프레스', 'shoulders'),
      plate('아이소 래터럴 프론트 랫 풀다운', 'back'),
      plate('아이소 래터럴 로우', 'back'),
      plate('아이소 래터럴 하이 로우', 'back'),
      plate('아이소 래터럴 D.Y. 로우', 'back'),
      plate('아이소 래터럴 레그 프레스', 'legs', 'total'),
      plate('아이소 래터럴 레그 익스텐션', 'legs'),
      plate('아이소 래터럴 닐링 레그 컬', 'legs'),
      plate('리니어 핵 프레스', 'legs', 'total'),
      plate('V 스쿼트', 'legs', 'total'),
      plate('시티드 딥', 'triceps', 'total'),
      pin('셀렉트 바이셉스 컬', 'biceps'),
    ],
  },
  {
    id: 'lifefitness', label: '라이프 피트니스', en: 'Life Fitness', mark: 'LF', logo: '/brands/lifefitness.svg', logoDarkSrc: '/brands/lifefitness-dark.svg', note: '시그니처 시리즈 핀 머신',
    machines: [...SELECTORIZED, pin('힙 어덕터', 'legs'), pin('힙 앱덕터', 'legs')],
  },
  {
    id: 'technogym', label: '테크노짐', en: 'Technogym', mark: 'TG', logo: '/brands/technogym.svg', note: '셀렉션 · 퓨어 스트렝스',
    machines: [
      ...SELECTORIZED,
      plate('퓨어 체스트 프레스', 'chest'),
      plate('퓨어 인클라인 체스트 프레스', 'chest'),
      plate('퓨어 숄더 프레스', 'shoulders'),
      plate('퓨어 로우', 'back'),
      plate('퓨어 레그 프레스', 'legs', 'total'),
    ],
  },
  {
    id: 'cybex', label: '싸이벡스', en: 'Cybex', mark: 'CY', logo: '/brands/cybex.png', logoDarkSrc: '/brands/cybex-dark.png', note: '이글 시리즈',
    machines: [...SELECTORIZED, pin('힙 어덕터', 'legs'), pin('힙 앱덕터', 'legs')],
  },
  {
    id: 'matrix', label: '매트릭스', en: 'Matrix', mark: 'MX', logo: '/brands/matrix.svg', logoDark: true, note: '울트라 · 매그넘',
    machines: [
      pin('컨버징 체스트 프레스', 'chest'),
      pin('펙 플라이 / 리어 델트', 'chest'),
      pin('컨버징 숄더 프레스', 'shoulders'),
      pin('다이버징 랫 풀다운', 'back'),
      pin('다이버징 시티드 로우', 'back'),
      pin('레그 프레스', 'legs'),
      pin('레그 익스텐션', 'legs'),
      pin('시티드 레그 컬', 'legs'),
      pin('바이셉스 컬', 'biceps'),
      pin('트라이셉스 프레스', 'triceps'),
      pin('앱도미널 크런치', 'abs'),
      plate('매그넘 핵 스쿼트', 'legs', 'total'),
    ],
  },
  {
    id: 'panatta', label: '파나타', en: 'Panatta', mark: 'PA', logo: '/brands/panatta.png', logoDarkSrc: '/brands/panatta-dark.png', note: '이탈리아 프리미엄',
    machines: [
      ...PLATE_LOADED,
      pin('컨버징 체스트 프레스', 'chest'),
      pin('슈퍼 랫 머신', 'back'),
      pin('레그 익스텐션', 'legs'),
      pin('라잉 레그 컬', 'legs'),
      pin('스탠딩 레터럴 레이즈', 'shoulders'),
    ],
  },
  {
    id: 'gym80', label: '짐80', en: 'gym80', mark: '80', logo: '/brands/gym80.png', logoDarkSrc: '/brands/gym80-dark.png', note: '독일 원판 머신',
    machines: [...PLATE_LOADED, pin('레그 익스텐션', 'legs'), pin('라잉 레그 컬', 'legs'), pin('랫 풀다운', 'back')],
  },
  {
    id: 'nautilus', label: '노틸러스', en: 'Nautilus', mark: 'NA', logo: '/brands/nautilus.svg', logoDark: true, note: '핀 머신',
    machines: SELECTORIZED,
  },
  {
    id: 'precor', label: '프리코', en: 'Precor', mark: 'PR', logo: '/brands/precor.svg', logoDark: true, note: '핀 머신',
    machines: SELECTORIZED,
  },
  {
    id: 'arsenal', label: '아스널 스트렝스', en: 'Arsenal Strength', mark: 'AS', logo: '/brands/arsenal.png', logoDarkSrc: '/brands/arsenal-dark.png', note: '원판 머신',
    machines: PLATE_LOADED,
  },
  {
    id: 'newtech', label: '뉴텍', en: 'Newtech', mark: 'NT', logo: '/brands/newtech.png', logoDarkSrc: '/brands/newtech-dark.png', note: '국내 헬스장에 흔함',
    machines: [...SELECTORIZED, ...PLATE_LOADED.filter((m) => ['핵 스쿼트', '레그 프레스', '로우'].includes(m.name))],
  },
  {
    id: 'drax', label: '드랙스', en: 'DRAX', mark: 'DX', logo: '/brands/drax.png', logoDarkSrc: '/brands/drax-dark.png', note: '국내 원판·핀 머신',
    machines: [...SELECTORIZED, ...PLATE_LOADED.filter((m) => ['핵 스쿼트', '레그 프레스', '인클라인 프레스'].includes(m.name))],
  },
];

/** 이 회사의 해당 부위 머신 */
export const machinesFor = (brand: MachineBrand, group: string) => brand.machines.filter((m) => m.group === group);

/** 기구·변형 칸 값으로 회사 찾기 */
export const brandByLabel = (label: string | null) => MACHINE_BRANDS.find((b) => b.label === label) ?? null;

/** 회사 로고: 앱에 넣어 둔 공식 파일만 쓴다 (외부 호출 없음) */
export const brandLogoUrl = (b: MachineBrand) => b.logo ?? null;

/** 실제 머신 사진 검색 (새 창) */
export const machinePhotoSearchUrl = (b: MachineBrand, machine: string) =>
  `https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${b.en} ${machine} machine`)}`;
