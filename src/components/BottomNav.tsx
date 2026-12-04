import { NavLink } from 'react-router-dom';

export function BottomNav({ base = '' }: { base?: string }) {
  return (
    <div className="bottom-nav">
      <nav>
        <NavLink to={base || '/'} end><span className="ico">⌂</span>홈</NavLink>
        <NavLink to={`${base}/daily`}><span className="ico">▤</span>DAILY</NavLink>
        <NavLink to={`${base}/weekly`}><span className="ico">▦</span>WEEKLY</NavLink>
        <NavLink to={`${base}/topsets`}><span className="ico">▲</span>탑세트</NavLink>
        <NavLink to={`${base}/more`}><span className="ico">⋯</span>더보기</NavLink>
      </nav>
    </div>
  );
}
