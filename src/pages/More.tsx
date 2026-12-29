import { Link } from 'react-router-dom';
import { PageHead } from '../components/ui';
import { useCurrentGoal } from '../data/selectors';
import { useStore } from '../data/store';

export function More() {
  const { mode, profile, base, readOnly } = useStore();
  const goal = useCurrentGoal();
  const row = (to: string, label: string, sub?: string) => (
    <Link to={to} className="list-row">
      <span><div style={{ fontWeight: 600 }}>{label}</div>{sub && <div className="muted" style={{ fontSize: 13 }}>{sub}</div>}</span>
    </Link>
  );
  if (readOnly) {
    return (
      <>
        <PageHead title="나" />
        <section className="card" style={{ padding: '4px 16px' }}>
          {row(`${base}/trend`, '추세 · 목표', goal?.name)}
          {row('/sharing', '공유 목록으로')}
          {row('/', '내 기록으로')}
        </section>
      </>
    );
  }
  return (
    <>
      <PageHead title="나" />
      {mode === 'supabase' && profile && <p className="muted" style={{ marginTop: 0 }}>{profile.displayName}님</p>}
      {mode === 'supabase' && (
        <section className="card" style={{ padding: '4px 16px' }}>
          {row('/sharing', '기록 공유', '코치·친구에게 읽기 전용으로 보여 주기')}
          {row('/groups', '그룹 챌린지', '함께 기록하고 순위 보기')}
          {row('/gyms', '헬스장', '기구 목록과 운동 방법 보기')}
        </section>
      )}
      <section className="card" style={{ padding: '4px 16px' }}>
        {row('/settings', '설정', mode === 'supabase' ? '계정 · 시간대 · 알림 · 내보내기 · 탈퇴' : '시간대 · 내보내기 · 백업')}
        {row('/terms', '이용약관')}
        {row('/privacy', '개인정보 처리방침')}
        {row('/account-deletion', '회원 탈퇴 안내')}
        <p className="muted" style={{ fontSize: 13 }}>석상: Doryphoros, SMK(덴마크 국립미술관), CC0<br />캐릭터 바탕: Blender Studio Human Base Meshes, CC0</p>
      </section>
    </>
  );
}
