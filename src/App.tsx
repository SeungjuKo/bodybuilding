import { lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react';
import { Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { BottomNav } from './components/BottomNav';
import { ChunkErrorBoundary } from './components/ChunkErrorBoundary';
import { ErrorBoundary } from './components/ErrorBoundary';
import { StatusBar } from './components/StatusBar';
import { PageHead } from './components/ui';
import { rpcErrorKo } from './data/authErrors';
import { cloud, type Peer } from './data/cloud';
import { clearMachinePhotoCache } from './data/machinePhotos';
import { MODE, OwnStoreProvider, SharedStoreProvider, useSession, useStore } from './data/store';
import { maskProfanity } from './domain/wordFilter';
import { DailyDetail } from './pages/DailyDetail';
import { DailyList } from './pages/DailyList';
import { GoalNew, GoalPage, GoalsList } from './pages/GoalPage';
import { Home } from './pages/Home';
import { Login } from './pages/Login';
import { WeekDetail, WeeklyList } from './pages/Weekly';
import { WeightPage } from './pages/WeightPage';

// 자주 쓰지 않는 화면은 필요할 때 불러온다 (첫 화면을 빠르게)
const named = <K extends string>(load: () => Promise<Record<K, React.ComponentType>>, name: K) =>
  lazy(() => load().then((m) => ({ default: m[name] })));
const AccountDeletion = named(() => import('./pages/AccountDeletion'), 'AccountDeletion');
const AminoGuide = named(() => import('./pages/AminoGuide'), 'AminoGuide');
const GroupsList = named(() => import('./pages/Groups'), 'GroupsList');
const GroupDetail = named(() => import('./pages/Groups'), 'GroupDetail');
const JoinGroup = named(() => import('./pages/Groups'), 'JoinGroup');
const GymsList = named(() => import('./pages/gyms/GymList'), 'GymsList');
const GymDetail = named(() => import('./pages/gyms/GymDetail'), 'GymDetail');
const GymInvite = named(() => import('./pages/gyms/GymInvite'), 'GymInvite');
const InviteAccept = named(() => import('./pages/InviteAccept'), 'InviteAccept');
const More = named(() => import('./pages/More'), 'More');
const StatuePage = named(() => import('./pages/StatuePage'), 'StatuePage');
const Trend = named(() => import('./pages/Trend'), 'Trend');
const Onboarding = named(() => import('./pages/Onboarding'), 'Onboarding');
const Privacy = named(() => import('./pages/Privacy'), 'Privacy');
const ResetPassword = lazy(() => import('./pages/ResetPassword').then((m) => ({ default: m.ResetPassword })));
const Settings = named(() => import('./pages/Settings'), 'Settings');
const Sharing = named(() => import('./pages/Sharing'), 'Sharing');
const Terms = named(() => import('./pages/Terms'), 'Terms');
const TopSets = named(() => import('./pages/TopSets'), 'TopSets');
const Pending = () => <div className="center muted">불러오는 중…</div>;

function StatueRoute() {
  const [attempt, setAttempt] = useState(0);
  const [Page, setPage] = useState(() => StatuePage);
  const handleRetry = () => {
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      setPage(() => named(() => import('./pages/StatuePage'), 'StatuePage'));
    }
    setAttempt((n) => n + 1);
  };
  return (
    <ChunkErrorBoundary
      key={attempt}
      offlineMessage="오프라인에서는 아직 열지 않은 석상 화면을 불러올 수 없습니다."
      errorMessage="석상 화면을 불러오지 못했습니다."
      onRetry={handleRetry}
    >
      <Page />
    </ChunkErrorBoundary>
  );
}

const AFTER_LOGIN = 'after-login';

function useScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (!pathname.endsWith('/daily')) window.scrollTo(0, 0);
  }, [pathname]);
}

/** 불러오는 중 · 오류 · 본문 */
function Loaded({ children }: { children: ReactNode }) {
  const { ready, loadError, offline } = useStore();
  if (loadError)
    return (
      <div className="center">
        <p className="err" style={{ textAlign: 'center' }}>기록을 불러오지 못했습니다.<br /><span style={{ fontSize: 13 }}>{loadError}</span></p>
        <button className="btn primary" onClick={() => location.reload()}><span className="t-cap">다시 시도</span></button>
      </div>
    );
  if (!ready) return <div className="center muted">불러오는 중…</div>;
  return (
    <>
      {offline && <p className="banner offline" role="status">오프라인 · 이 기기에 남아 있던 마지막 기록입니다. 연결되면 자동으로 새로 받습니다. 지금 고친 내용은 저장되지 않을 수 있어요.</p>}
      <Suspense fallback={<Pending />}>{children}</Suspense>
    </>
  );
}

/** 기록 화면 (내 기록 · 공유받은 기록 공용) */
function recordRoutes() {
  return (
    <>
      <Route path="daily" element={<DailyList />} />
      <Route path="daily/:date" element={<DailyDetail />} />
      <Route path="weekly" element={<WeeklyList />} />
      <Route path="weekly/:monday" element={<WeekDetail />} />
      <Route path="goals" element={<GoalsList />} />
      <Route path="goals/:id" element={<GoalPage />} />
      <Route path="topsets" element={<TopSets />} />
      <Route path="weight" element={<WeightPage />} />
      <Route path="trend" element={<Trend />} />
      <Route path="more" element={<More />} />
      <Route path="amino-guide" element={<AminoGuide />} />
    </>
  );
}

function Shell() {
  const { needsOnboarding, ready } = useStore();
  const { pathname } = useLocation();
  const nav = useNavigate();
  useScrollTop();
  // 로그인 전에 열었던 초대 링크로 이어서 이동
  useEffect(() => {
    const next = sessionStorage.getItem(AFTER_LOGIN);
    if (ready && !needsOnboarding && next && next !== pathname) {
      sessionStorage.removeItem(AFTER_LOGIN);
      nav(next, { replace: true });
    }
  }, [ready, needsOnboarding, pathname, nav]);

  const shared = pathname.startsWith('/shared/');
  return (
    <>
      <main className="app" style={shared ? { display: 'contents' } : undefined}>
        <Loaded>
          {needsOnboarding && !shared ? (
            <Onboarding />
          ) : (
            <Routes>
              <Route path="/" element={<Home />} />
              {recordRoutes()}
              <Route path="statue" element={<StatueRoute />} />
              <Route path="goals/new" element={<GoalNew />} />
              <Route path="settings" element={<Settings />} />
              <Route path="sharing" element={<Sharing />} />
              <Route path="invite/:token" element={<InviteAccept />} />
              <Route path="groups" element={<GroupsList />} />
              <Route path="groups/:id" element={<GroupDetail />} />
              <Route path="join/:code" element={<JoinGroup />} />
              <Route path="gyms" element={<GymsList />} />
              <Route path="gyms/:id" element={<GymDetail />} />
              <Route path="gym/:code" element={<GymInvite />} />
              <Route path="shared/:ownerId/*" element={<SharedArea />} />
              <Route path="*" element={<Home />} />
            </Routes>
          )}
        </Loaded>
      </main>
      {!shared && <StatusBar />}
      {!shared && !(needsOnboarding && ready) && <BottomNav />}
    </>
  );
}

/** 공유받은 사람의 기록 (읽기 전용) */
function SharedArea() {
  const { ownerId = '' } = useParams();
  const { userId, weekStart } = useStore();
  const [peer, setPeer] = useState<Peer | null | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setPeer(undefined);
    cloud.peers().then((ps) => setPeer(ps.find((p) => p.userId === ownerId && p.sharesWithMe) ?? null), (e) => setErr(rpcErrorKo(e)));
  }, [ownerId]);
  if (err || peer === null)
    return (
      <main className="app">
        <PageHead back="/sharing" title="공유 기록" />
        <p className="err">{err ?? '이 기록을 볼 권한이 없습니다. 공유가 끝났거나 링크가 잘못되었습니다.'}</p>
      </main>
    );
  if (peer === undefined) return <main className="app"><div className="center muted">불러오는 중…</div></main>;
  const shownOwnerName = maskProfanity(peer.displayName);
  return (
    <SharedStoreProvider key={ownerId} ownerId={ownerId} userId={userId!} weekStart={weekStart} canComment={peer.iCanComment} ownerName={shownOwnerName}>
      <main className="app">
        <p className="banner shared">읽기 전용 · <b>{shownOwnerName}</b>님의 기록</p>
        <Loaded>
          <Routes>
            <Route index element={<Home />} />
            {recordRoutes()}
            <Route path="*" element={<Home />} />
          </Routes>
        </Loaded>
      </main>
      <StatusBar />
      <BottomNav base={`/shared/${ownerId}`} />
    </SharedStoreProvider>
  );
}

export function App() {
  const { session, checked, recovery } = useSession();
  const { pathname } = useLocation();
  const [resetDone, setResetDone] = useState(false);
  const userId = session?.user.id ?? null;
  const prevUserId = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    if (prevUserId.current !== undefined && prevUserId.current !== userId) {
      clearMachinePhotoCache();
    }
    prevUserId.current = userId;
  }, [userId]);

  if (pathname === '/privacy') return <Suspense fallback={<Pending />}><Privacy /></Suspense>;
  if (pathname === '/terms') return <Suspense fallback={<Pending />}><Terms /></Suspense>;
  if (pathname === '/account-deletion') return <Suspense fallback={<Pending />}><AccountDeletion /></Suspense>;
  if (MODE === 'supabase') {
    if (!checked) return <div className="center muted">…</div>;
    if (!resetDone && (recovery || pathname === '/reset-password'))
      return <Suspense fallback={<Pending />}><ResetPassword hasSession={!!session} onDone={() => setResetDone(true)} /></Suspense>;
    if (!session) {
      if (/^\/(invite|join|gym)\//.test(pathname)) sessionStorage.setItem(AFTER_LOGIN, pathname);
      return <Login />;
    }
  }
  const userMetadata = (session?.user.user_metadata as Record<string, unknown> | undefined) ?? null;
  return (
    <ErrorBoundary>
      <OwnStoreProvider key={userId ?? 'local'} userId={userId} userMetadata={userMetadata}>
        <Shell />
      </OwnStoreProvider>
    </ErrorBoundary>
  );
}
