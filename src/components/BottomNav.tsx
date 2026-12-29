import type { ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';

const Icon = ({ children }: { children: ReactNode }) => (
  <svg className="ico" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

// 탭마다 그 아래 화면들도 같은 탭으로 표시한다
const TABS: { path: string; label: string; also: string[]; icon: ReactNode }[] = [
  { path: '', label: '홈', also: [], icon: <path d="M4 11l8-6 8 6v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" /> },
  { path: '/daily', label: '기록', also: ['/weekly'], icon: <><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></> },
  { path: '/topsets', label: '운동', also: [], icon: <><path d="M3 12h2M19 12h2M7 8v8M17 8v8M7 12h10" /><path d="M5 10v4M19 10v4" /></> },
  { path: '/trend', label: '추세', also: ['/weight', '/goals'], icon: <path d="M4 18l5-6 4 3 7-8M15 7h5v5" /> },
  { path: '/more', label: '나', also: ['/settings', '/sharing', '/groups', '/privacy', '/terms', '/account-deletion'], icon: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c1.2-3.5 4-5 7-5s5.8 1.5 7 5" /></> },
];

export function BottomNav({ base = '' }: { base?: string }) {
  const { pathname } = useLocation();
  const rel = base && pathname.startsWith(base) ? pathname.slice(base.length) : pathname;
  const isOn = (t: (typeof TABS)[number]) =>
    t.path === '' ? rel === '' || rel === '/' : [t.path, ...t.also].some((p) => rel === p || rel.startsWith(p + '/'));
  return (
    <div className="bottom-nav">
      <nav aria-label="주 메뉴">
        {TABS.map((t) => (
          <Link key={t.label} to={`${base}${t.path}` || '/'} className={isOn(t) ? 'active' : ''} aria-current={isOn(t) ? 'page' : undefined}>
            <span className="t-cap"><Icon>{t.icon}</Icon>{t.label}</span>
          </Link>
        ))}
      </nav>
    </div>
  );
}
