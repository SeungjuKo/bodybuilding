import { PageHead } from '../components/ui';
import { AMINO_ALERT_G, AMINO_DECAY_MIN_PER_G, AMINO_MAX } from '../domain/aminoPool';

interface PaperRef {
  id: string;
  citation: string;
  url: string;
  supports: string;
  notSupports: string;
}

const PAPERS: PaperRef[] = [
  {
    id: 'areta-2013',
    citation: 'Areta 등 (2013, J Physiol)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/23459753/',
    supports:
      '저항운동 후 유청 단백질 80g을 1.5시간×10g(8회), 3시간×20g(4회), 6시간×40g(2회)로 나누어 비교한 연구에서 3시간 간격 20g(4회) 분배의 12시간 근원섬유 단백질 합성(MPS) 수치가 가장 높았던 것으로 보고되었습니다.',
    notSupports: '1g당 6분 선형 감소나 100g 상한, AMPK 활성 분 단위 전환은 뒷받침하지 않습니다.',
  },
  {
    id: 'jager-2017',
    citation: 'Jäger 등 (2017, ISSN 단백질·운동 입장문, J Int Soc Sports Nutr)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/28642676/',
    supports:
      '운동하는 성인의 MPS 자극을 위해 1회 약 20~40g(0.25 g/kg, 류신 700~3,000mg 포함) 고품질 단백질을 하루 3~4시간 간격으로 분배하는 방향이 권장되는 것으로 알려져 있습니다. 앱의 20~30g × 6분 = 2~3시간과 대략적 간격 감각만 유사합니다.',
    notSupports: '체중·나이·음식 종류와 무관한 고정 6분/g 공식은 뒷받침하지 않습니다.',
  },
  {
    id: 'atherton-2010',
    citation: 'Atherton 등 (2010, Am J Clin Nutr)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/20844073/',
    supports:
      "48g 유청 섭취 후 혈중 아미노산과 mTORC1 신호(S6K1·4EBP1)가 높게 남아 있는데도 MPS는 45~90분 정점 후 120~180분경 기저 수준으로 내려오는 'muscle full' 현상과 신호–합성 불일치가 관찰되었습니다. 즉, 아미노풀 추정치가 남아 있어도 실제 합성은 먼저 끝날 수 있는 것으로 알려져 있습니다.",
    notSupports: '아미노풀 잔여량과 실제 근단백질 합성 지속 시간이 비례한다는 뜻이 아닙니다.',
  },
  {
    id: 'trommelen-2023',
    citation: 'Trommelen 등 (2023, Cell Rep Med)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/38118410/',
    supports:
      '운동 후 100g 단백질 섭취가 25g보다 12시간 이상 더 크고 긴 동화 반응 지표 변화를 보였다는 결과가 보고되어, 한 끼 이용량 상한이 절대적으로 고정돼 있지 않을 수 있음을 시사하는 것으로 알려져 있습니다.',
    notSupports:
      '이 앱의 최대 100g 상한이 생리학적 최대 한계라는 뜻이 아닙니다(100g · 6분/g · 5g 알림은 이 앱에서 정한 값입니다).',
  },
  {
    id: 'gwinn-2008',
    citation: 'Gwinn 등 (2008, Mol Cell)',
    url: 'https://pubmed.ncbi.nlm.nih.gov/18439900/',
    supports:
      '에너지 고갈 신호인 AMPK가 Raptor 인산화를 통해 mTORC1을 억제하는 세포 내 경로가 보고되어 있습니다(공복 추정 구간을 AMPK, 섭취 후 추정 구간을 mTOR로 대비해 참고하는 개념적 배경).',
    notSupports: '식단 입력 시각만으로 개인의 실제 AMPK/mTOR 활성 시간을 분 단위로 계산할 수 있음은 뒷받침하지 않습니다.',
  },
];

export function AminoGuide() {
  const maxHours = (AMINO_MAX * AMINO_DECAY_MIN_PER_G) / 60;
  const alertMinutes = AMINO_ALERT_G * AMINO_DECAY_MIN_PER_G;

  return (
    <div className="amino-guide">
      <PageHead back title="계산 방법과 근거" />

      <section className="card guide-notice" aria-label="핵심 고지">
        <div className="eyebrow">핵심 고지</div>
        <p className="guide-lead">
          아미노풀(<span className="num">1g</span>당 <span className="num">{AMINO_DECAY_MIN_PER_G}</span>분, 최대{' '}
          <span className="num">{AMINO_MAX}g</span>, 알림 기준 <span className="num">{AMINO_ALERT_G}g</span>)과 하루 활성 시간 막대(AMPK / mTOR 구분)는{' '}
          <b>단백질 섭취 기록을 바탕으로 식사 간격을 가늠하기 위해 만든 단순한 추정 모델</b>입니다.
        </p>
        <p className="guide-sub">
          혈액·근육 내 실제 아미노산 농도나 mTORC1·AMPK 활성도를 측정한 값이 아니며, <b>의학적 진단·치료·처방 기준이 아닙니다.</b>
        </p>
      </section>

      <div className="section-title">이 앱에서 정한 값</div>
      <section className="flat-panel" aria-label="이 앱에서 정한 값">
        <ul className="props guide-params">
          <li>
            <span className="label">감소 속도</span>
            <span className="value num">1g당 {AMINO_DECAY_MIN_PER_G}분</span>
          </li>
          <li>
            <span className="label">풀 상한</span>
            <span className="value num">상한 {AMINO_MAX}g (최대 {maxHours}시간)</span>
          </li>
          <li>
            <span className="label">충전 알림 기준</span>
            <span className="value num">{AMINO_ALERT_G}g 이하 (소진 약 {alertMinutes}분 전)</span>
          </li>
          <li>
            <span className="label">막대 상태 구분</span>
            <span className="value">단백질 소진(0g) → AMPK로 단순 표시</span>
          </li>
        </ul>
        <p className="muted" style={{ margin: '10px 0 0', fontSize: 13, lineHeight: 1.55 }}>
          음식을 입력할 때 먹은 시각을 바꾸지 않으면 기록 시각이 기준이 됩니다. 먹은 단백질은 이전 잔량에 더해지며{' '}
          <span className="num">{AMINO_MAX}g</span>을 넘기지 않도록 잘립니다.
        </p>
      </section>

      <div className="section-title">참고 논문과 뒷받침 범위</div>
      <section className="card guide-papers" aria-label="참고 논문과 뒷받침 범위">
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.55 }}>
          아래 연구들은 단백질 분배 간격과 세포 신호의 생리학적 배경을 설명할 뿐, 이 앱의 계산 숫자를 그대로 검증하지는 않습니다.
        </p>
        <div className="guide-ref-list">
          {PAPERS.map((paper, idx) => (
            <article key={paper.id} className="guide-ref">
              <div className="guide-ref-head">
                <span className="guide-ref-num num">{String(idx + 1).padStart(2, '0')}</span>
                <h3>{paper.citation}</h3>
              </div>
              <dl className="guide-dl">
                <div>
                  <dt>논문이 뒷받침하는 것</dt>
                  <dd>{paper.supports}</dd>
                </div>
                <div>
                  <dt>논문이 뒷받침하지 않는 것</dt>
                  <dd>{paper.notSupports}</dd>
                </div>
              </dl>
              <a
                href={paper.url}
                target="_blank"
                rel="noopener noreferrer"
                className="guide-ref-link"
                data-tactile="flat"
              >
                PubMed 원문 보기 ›
              </a>
            </article>
          ))}
        </div>
      </section>
      <p className="muted" style={{ fontSize: 12, textAlign: 'center', margin: '14px 0 0' }}>
        이 앱은 의료기기가 아닙니다. 건강에 문제가 있으면 의사와 상의하세요.
      </p>
    </div>
  );
}
