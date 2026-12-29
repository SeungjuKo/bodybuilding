import { memo, useState } from 'react';
import { brandLogoUrl, type MachineBrand } from '../domain/machines';
// 머신 종류별 간단한 선 그림 (회사 제품 사진이 아니라 동작 모양을 그린 것)
// 회색 = 기계, 강조색 = 사람
type Kind =
  | 'chest' | 'incline' | 'shoulder' | 'fly' | 'lateral' | 'pulldown' | 'row' | 'highrow'
  | 'legpress' | 'hack' | 'legext' | 'legcurl' | 'seatedcurl' | 'curl' | 'triceps' | 'crunch' | 'adductor' | 'generic';

const kindCache = new Map<string, Kind>();

export function machineKind(name: string): Kind {
  const cached = kindCache.get(name);
  if (cached) return cached;
  let kind: Kind = 'generic';
  const has = (...k: string[]) => k.some((w) => name.includes(w));
  if (has('어덕터', '앱덕터')) kind = 'adductor';
  else if (has('레터럴 레이즈')) kind = 'lateral';
  else if (has('플라이', '펙덱', '리어 델트', '버터플라이', '크로스오버', '멀티 플라이트')) kind = 'fly';
  else if (has('레그 프레스', '글루트', '힙 쓰러스트', '브릿지', '멀티 힙', '파워 러너', '노르딕')) kind = 'legpress';
  else if (has('핵', '스쿼트', '런지', '스미스', '멀티파워', '카프', '티비아')) kind = 'hack';
  else if (has('레그 익스텐션')) kind = 'legext';
  else if (has('시티드 레그 컬')) kind = 'seatedcurl';
  else if (has('레그 컬')) kind = 'legcurl';
  else if (has('풀다운', '랫 머신', '트랙션', '친/딥', '친/트라이셉스', '그래비트론', '하이 풀')) kind = 'pulldown';
  else if (has('하이 로우')) kind = 'highrow';
  else if (has('로우', '로잉', '롱 풀', '백 익스텐션', '로워 백', '어퍼 백', '리버스 하이퍼', '데드리프트', '풀오버', '풀 리프트', '포스테리어')) kind = 'row';
  else if (has('숄더', '델토이드', '바이킹', '넥 프레스', '슈러그', '잼머', '토탈 델트')) kind = 'shoulder';
  else if (has('인클라인')) kind = 'incline';
  else if (has('바이셉스', '암 컬', '전완근', '그리퍼', '이두 · 삼두')) kind = 'curl';
  else if (has('트라이셉스', '암 익스텐션', '딥')) kind = 'triceps';
  else if (has('크런치', '앱도미널', '토르소', '트위스터', '앱 스윙')) kind = 'crunch';
  else if (has('체스트', '벤치 프레스', '멀티 프레스', '프레스')) kind = 'chest';
  if (kindCache.size < 2000) kindCache.set(name, kind);
  return kind;
}

/** 옆에서 본 앉은 사람: 등받이 기계 + 몸통·다리, 팔은 따로 */
const seated = (
  <>
    <g className="mi-frame">
      <path d="M12 12v24M12 36h14M12 36v6M6 42h36" />
    </g>
    <g className="mi-body">
      <circle cx="17" cy="10" r="3.2" />
      <path d="M17 15v18M17 33h11v8" />
    </g>
  </>
);

const FIG: Record<Kind, React.ReactNode> = {
  chest: (<>{seated}<g className="mi-frame"><path d="M40 6v36M40 14l-6 6v6" /></g><g className="mi-body"><path d="M17 20h15" /></g></>),
  incline: (<>{seated}<g className="mi-frame"><path d="M40 6v36M40 10l-8 2v6" /></g><g className="mi-body"><path d="M17 20l13-8" /></g></>),
  shoulder: (<>{seated}<g className="mi-frame"><path d="M30 4v38M18 6h12" /></g><g className="mi-body"><path d="M17 19l5-11" /></g></>),
  fly: (<><g className="mi-frame"><path d="M8 6v36M40 6v36M18 32h12M24 32v10" /><path d="M11 10v14M37 10v14" /></g>
    <g className="mi-body"><circle cx="24" cy="9" r="3.2" /><path d="M24 14v18M24 18h-9v-6M24 18h9v-6M20 32v9M28 32v9" /></g></>),
  lateral: (<><g className="mi-frame"><path d="M24 26v16M16 42h16M12 16h-4M36 16h4" /></g>
    <g className="mi-body"><circle cx="24" cy="9" r="3.2" /><path d="M24 14v16M24 18H10M24 18h14M20 30v11M28 30v11" /></g></>),
  pulldown: (<><g className="mi-frame"><path d="M24 2v6M10 8h28" /><path d="M14 30h20M24 30v12M16 42h16" /></g>
    <g className="mi-body"><circle cx="24" cy="17" r="3.2" /><path d="M24 22v8M24 24l-8-6-2-10M24 24l8-6 2-10" /></g></>),
  row: (<><g className="mi-frame"><path d="M8 36h18M14 36v6M6 42h36M26 14v20M40 6v36M40 20h-4" /></g>
    <g className="mi-body"><circle cx="16" cy="12" r="3.2" /><path d="M16 17l2 16M18 33h10v8M17 21h17" /></g></>),
  highrow: (<><g className="mi-frame"><path d="M8 36h18M14 36v6M6 42h36M26 14v20M40 4v38M40 10h-6" /></g>
    <g className="mi-body"><circle cx="16" cy="12" r="3.2" /><path d="M16 17l2 16M18 33h10v8M17 21l15-9" /></g></>),
  legpress: (<><g className="mi-frame"><path d="M6 40h36M8 24l10 14M42 10L28 30M36 12l6 8" /></g>
    <g className="mi-body"><circle cx="8" cy="20" r="3.2" /><path d="M10 24l8 12M18 36l8-12 12-4" /></g></>),
  hack: (<><g className="mi-frame"><path d="M10 4l12 34M20 42h18M14 14l-4 2" /></g>
    <g className="mi-body"><circle cx="15" cy="8" r="3.2" /><path d="M16 13l5 17M21 30l9 2-3 9" /></g></>),
  legext: (<>{<g className="mi-frame"><path d="M12 12v24M12 36h16M12 36v6M6 42h36" /><circle cx="40" cy="28" r="2.5" /></g>}
    <g className="mi-body"><circle cx="17" cy="10" r="3.2" /><path d="M17 15v18M17 33h11l10-6M17 20l6 10" /></g></>),
  seatedcurl: (<>{<g className="mi-frame"><path d="M12 12v24M12 36h16M12 36v6M6 42h36M28 22h12" /><circle cx="36" cy="40" r="2.5" /></g>}
    <g className="mi-body"><circle cx="17" cy="10" r="3.2" /><path d="M17 15v18M17 33h11l6 6M17 20l6 10" /></g></>),
  legcurl: (<><g className="mi-frame"><path d="M4 30h30M10 30v12M28 30v12M4 42h36" /><circle cx="40" cy="14" r="2.5" /></g>
    <g className="mi-body"><circle cx="7" cy="23" r="3.2" /><path d="M11 26h19l8-10" /></g></>),
  curl: (<>{seated}<g className="mi-frame"><path d="M22 26l12 6" /></g><g className="mi-body"><path d="M17 19l13 9-2-12" /></g></>),
  triceps: (<>{seated}<g className="mi-frame"><path d="M26 30h6M40 6v36" /></g><g className="mi-body"><path d="M17 19l6 3 5 8" /></g></>),
  crunch: (<><g className="mi-frame"><path d="M12 36h16M12 36v6M6 42h36M8 10v26" /><path d="M24 8l6 4" /></g>
    <g className="mi-body"><circle cx="24" cy="14" r="3.2" /><path d="M21 18c-6 4-6 10-4 15M17 33h11v8M20 20l7-4" /></g></>),
  adductor: (<><g className="mi-frame"><path d="M14 28h20M24 28v14M16 42h16M10 32v10M38 32v10" /></g>
    <g className="mi-body"><circle cx="24" cy="9" r="3.2" /><path d="M24 14v14M24 18l-6 8M24 18l6 8M20 28l-8 4v8M28 28l8 4v8" /></g></>),
  generic: (<><g className="mi-frame"><path d="M8 18v12M12 14v20M36 14v20M40 18v12M12 24h24" /></g></>),
};

export const MachineIcon = memo(function MachineIcon({ name, size = 40 }: { name: string; size?: number }) {
  return (
    <svg className="machine-icon" viewBox="0 0 48 48" width={size} height={size} aria-hidden="true">
      {FIG[machineKind(name)]}
    </svg>
  );
});

let logosWarmed = false;
/** 회사 고르는 창을 열기 전에 로고를 미리 받아 둔다 (지금 화면 모드의 것만) */
export function warmBrandLogos(brands: MachineBrand[]) {
  if (logosWarmed) return;
  logosWarmed = true;
  const dark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  for (const b of brands) {
    const url = (dark && b.logoDarkSrc) || brandLogoUrl(b);
    if (url) new Image().src = url;
  }
}

/** 회사 로고 (못 불러오면 이니셜 배지) */
export function BrandBadge({ brand }: { brand: MachineBrand }) {
  const [failed, setFailed] = useState(false);
  const url = brandLogoUrl(brand);
  if (url && !failed) {
    const cls = `brand-logo wide${brand.logoDark ? ' dark' : ''}`;
    return (
      <picture className="brand-logo-wrap" data-brand={brand.id}>
        {brand.logoDarkSrc && (
          <source media="(prefers-color-scheme: dark)" srcSet={brand.logoDarkSrc} />
        )}
        <img
          className={cls}
          src={url}
          alt=""
          onError={() => setFailed(true)}
        />
      </picture>
    );
  }
  return <span className="brand-mark" aria-hidden="true">{brand.mark}</span>;
}
