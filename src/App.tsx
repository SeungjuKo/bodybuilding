import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect } from 'react';
import { StatusBar } from './components/StatusBar';
import { repo, StoreProvider, useSession, useStore } from './data/store';
import { DailyDetail } from './pages/DailyDetail';
import { DailyList } from './pages/DailyList';
import { GoalPage } from './pages/GoalPage';
import { Home } from './pages/Home';
import { Login } from './pages/Login';
import { TopSets } from './pages/TopSets';
import { WeekDetail, WeeklyList } from './pages/Weekly';

function Shell() {
  const { ready, loadError, reload } = useStore();
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname !== '/daily') window.scrollTo(0, 0);
  }, [pathname]);

  return (
    <>
      <main className="app">
        {loadError ? (
          <div className="center">
            <p className="err">불러오기 실패: {loadError}</p>
            <button className="btn" onClick={() => reload().catch(() => {})}>다시 시도</button>
          </div>
        ) : !ready ? (
          <div className="center muted">불러오는 중…</div>
        ) : (
          <>
            {repo.mode === 'local' && pathname === '/' && (
              <p className="banner">로컬 모드 · 이 브라우저에만 저장됩니다.</p>
            )}
            <Routes>
              <Route path="/" element={<Home />} />
              <Route path="/daily" element={<DailyList />} />
              <Route path="/daily/:date" element={<DailyDetail />} />
              <Route path="/weekly" element={<WeeklyList />} />
              <Route path="/weekly/:monday" element={<WeekDetail />} />
              <Route path="/goals/:id" element={<GoalPage />} />
              <Route path="/topsets" element={<TopSets />} />
              <Route path="*" element={<Home />} />
            </Routes>
          </>
        )}
      </main>
      <StatusBar />
      <div className="bottom-nav">
        <nav>
          <NavLink to="/" end><span className="ico">⌂</span>홈</NavLink>
          <NavLink to="/daily"><span className="ico">▤</span>DAILY</NavLink>
          <NavLink to="/weekly"><span className="ico">▦</span>WEEKLY</NavLink>
          <NavLink to="/topsets"><span className="ico">▲</span>탑세트</NavLink>
        </nav>
      </div>
    </>
  );
}

export function App() {
  const { session, checked } = useSession();
  if (repo.mode === 'supabase') {
    if (!checked) return <div className="center muted">…</div>;
    if (!session) return <Login />;
  }
  return (
    <StoreProvider key={session?.user.id ?? 'local'}>
      <Shell />
    </StoreProvider>
  );
}
