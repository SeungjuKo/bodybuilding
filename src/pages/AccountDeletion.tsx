import { Link } from 'react-router-dom';

const CONTACT = import.meta.env.VITE_CONTACT_EMAIL;

/** 회원 탈퇴 안내 (로그인 없이 볼 수 있음) */
export function AccountDeletion() {
  return (
    <div className="app prose">
      <header className="page-head">
        <Link to="/" className="back" aria-label="처음으로"><span className="t-cap">‹</span></Link>
        <h1>회원 탈퇴 안내</h1>
      </header>
      <section className="card">
        <h2>1. 앱 안에서 지우는 순서</h2>
        <ul>
          <li>계정에 로그인한 뒤 아래 <b>나</b> 탭 → <b>설정</b> → <b>회원 탈퇴</b>로 들어갑니다.</li>
          <li><b>탈퇴하고 모든 기록 삭제</b>를 누르고 지워지는 항목을 확인합니다.</li>
          <li>확인 칸에 <b>탈퇴</b>를 입력한 뒤 <b>영구 삭제</b>를 누르면 바로 처리됩니다.</li>
        </ul>
        <p className="muted" style={{ fontSize: 13 }}>
          로그인 없이 쓰는 로컬 저장 모드는 <b>나</b> 탭 → <b>설정</b> → <b>기록 초기화</b>에서 <b>삭제</b>를 입력해 지울 수 있습니다. 기록을 남기고 싶다면 탈퇴 전에 <b>설정 &gt; 데이터 내보내기</b>에서 먼저 받아 두세요.
        </p>

        <h2>2. 바로 지워지는 자료</h2>
        <ul>
          <li><b>계정과 설정</b>: 로그인 계정(운영 환경에서는 이메일 등 인증 계정까지 바로 삭제됨), 프로필(표시 이름·시간대·알림 설정·동의 시각), 푸시 알림 구독</li>
          <li><b>건강·운동 기록</b>: 목표, 일일 기록(체중·유산소·메모·컨디션·수면·신체 치수), 식단과 자주 먹는 음식, 운동 부위·탑세트·종목, 오늘의 만족도, 석상 시작 부위 값, 오류 기록</li>
          <li><b>공유·그룹·헬스장·댓글</b>: 내가 만든 그룹과 헬스장(기구 목록 포함), 남의 그룹·헬스장에서 내 참여 기록, 기록 공유와 초대 링크, 내가 쓴 댓글·내 기록에 달린 댓글, 신고·차단 기록</li>
          <li><b>이 기기에 남은 자료</b>: 이 기기에 저장된 내 머신 사진, 작은 그림 캐시, 기록 캐시, 이 앱의 기기 설정 (다른 계정의 자료는 지우지 않습니다)</li>
        </ul>

        <h2>3. 남는 항목과 백업 보관 기간</h2>
        <ul>
          <li>남이 만든 그룹과 헬스장 자체는 유지되며, 내 이름과 기록만 빠집니다.</li>
          <li>매일 자동으로 만들어지는 암호화 데이터베이스 백업본은 최대 <b>30일</b>간 보관된 뒤 자동으로 사라집니다.</li>
        </ul>

        <h2>4. 로그인할 수 없거나 도움이 필요할 때</h2>
        <p>
          {CONTACT ? (
            <>직접 로그인해 탈퇴하기 어려운 경우 아래 메일로 문의하세요: <a className="link" href={`mailto:${CONTACT}`}>{CONTACT}</a></>
          ) : (
            '앱에 로그인해 설정 > 회원 탈퇴에서 직접 삭제할 수 있습니다. 로그인할 수 없는 경우에는 앱 운영자에게 문의하세요.'
          )}
        </p>
        <p style={{ marginTop: 12 }}>
          <Link to="/" className="btn small"><span className="t-cap">로그인 · 앱으로 가기</span></Link>
        </p>
      </section>
    </div>
  );
}
