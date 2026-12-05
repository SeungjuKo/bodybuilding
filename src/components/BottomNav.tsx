import type { ReactNode } from 'react';
import { NavLink } from 'react-router-dom';

const Icon = ({ children }: { children: ReactNode }) => (
  <svg className="ico" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);

export function BottomNav({ base = '' }: { base?: string }) {
  return (
    <div className="bottom-nav">
      <nav aria-label="주 메뉴">
        <NavLink to={base || '/'} end>
          <Icon><path d="M4 11l8-6 8 6v8a1 1 0 0 1-1 1h-4v-6h-6v6H5a1 1 0 0 1-1-1z" /></Icon>홈
        </NavLink>
        <NavLink to={`${base}/daily`}>
          <Icon><rect x="4" y="5" width="16" height="15" rx="2" /><path d="M4 10h16M9 3v4M15 3v4" /></Icon>DAILY
        </NavLink>
        <NavLink to={`${base}/weekly`}>
          <Icon><path d="M5 19V11M10 19V6M15 19v-5M20 19V9" /></Icon>WEEKLY
        </NavLink>
        <NavLink to={`${base}/topsets`}>
          <Icon><path d="M3 12h2M19 12h2M7 8v8M17 8v8M7 12h10" /><path d="M5 10v4M19 10v4" /></Icon>탑세트
        </NavLink>
        <NavLink to={`${base}/more`}>
          <Icon><circle cx="6" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="18" cy="12" r="1.2" /></Icon>더보기
        </NavLink>
      </nav>
    </div>
  );
}
