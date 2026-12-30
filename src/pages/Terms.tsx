import { Link } from 'react-router-dom';

const CONTACT = import.meta.env.VITE_CONTACT_EMAIL;

/** 이용약관 (로그인 없이 볼 수 있음) */
export function Terms() {
  return (
    <div className="app prose">
      <header className="page-head">
        <Link to="/" className="back" aria-label="처음으로"><span className="t-cap">‹</span></Link>
        <h1>이용약관</h1>
      </header>
      <section className="card">
        <h2>1. 이용 대상과 무료 제공</h2>
        <p>이 앱은 만 14세 이상만 가입하고 이용할 수 있습니다. 현재 제공하는 모든 기능은 무료입니다. 서비스 내용이나 제공 방식은 안내 후 바뀌거나 종료될 수 있습니다.</p>

        <h2>2. 금지 행위</h2>
        <p>표시 이름, 댓글, 메모, 그룹 이름, 헬스장 이름과 기구 설명 등을 작성할 때 다음 행위는 할 수 없습니다.</p>
        <ul>
          <li>욕설, 비방, 괴롭힘, 혐오 표현</li>
          <li>음란하거나 선정적인 내용</li>
          <li>상업적 광고, 홍보, 반복 도배</li>
          <li>남의 저작권·상표권·개인정보 등 권리를 침해하는 행위</li>
          <li>법령에 어긋나거나 서비스 운영을 방해하는 행위</li>
        </ul>

        <h2>3. 신고·차단과 조치</h2>
        <p>이용자는 부적절한 댓글, 그룹 이름, 헬스장과 기구 설명을 신고하거나 올린 사람을 차단할 수 있습니다. 약관을 어기면 해당 내용을 지우거나 기능 이용 제한, 계정 정지·삭제 등의 조치를 할 수 있습니다.</p>

        <h2>4. 책임의 범위</h2>
        <p>이 앱은 체중·식단·운동 기록을 돕기 위한 도구이며 의료기기가 아닙니다. 목표 체중 경로, 칼로리 마일리지, 아미노풀·회복 추정치 등은 참고용 계산이며 건강에 문제가 있으면 의사와 상의하세요.</p>
        <p>이용자가 직접 입력하거나 공유한 내용과 계정 관리에 대한 책임은 이용자 본인에게 있습니다. 통신·외부 서비스 장애나 천재지변 등 운영자가 어쩔 수 없는 사유로 생긴 손해와 이용자 간 분쟁에 대해서는 법령이 허용하는 범위에서 책임을 지지 않습니다.</p>

        <h2>5. 탈퇴와 문의</h2>
        <p>언제든 설정 &gt; 회원 탈퇴에서 탈퇴할 수 있으며, 자세한 내용은 <Link to="/account-deletion" className="link">탈퇴 안내</Link>와 <Link to="/privacy" className="link">개인정보 처리방침</Link>을 따릅니다.</p>
        <p>{CONTACT ? <>문의: <a className="link" href={`mailto:${CONTACT}`}>{CONTACT}</a></> : '앱 운영자에게 문의하세요.'}</p>
        <p className="muted" style={{ fontSize: 13 }}>시행일: 2026년 12월 30일</p>
      </section>
    </div>
  );
}
