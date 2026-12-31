import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { MorphIcon, useMorphConfirm } from '../components/MorphIcon';
import { BlockOwnerSheet, MoreMenu, ReportSheet } from '../components/ReportSheet';
import { PageHead, Signed } from '../components/ui';
import { rpcErrorKo } from '../data/authErrors';
import { cloud, type Group, type GroupMember, type LeaderRow } from '../data/cloud';
import { useStore } from '../data/store';
import { fmtKcal } from '../domain/calc';
import { addDays, diffDays, mondayOf, shortDate } from '../domain/dates';
import { containsProfanity, isBlockedOnEdit, maskProfanity, WORD_FILTER_ERROR } from '../domain/wordFilter';
import { shareLink } from './Sharing';

const joinUrl = (code: string) => `${window.location.origin}/join/${code}`;

export function GroupsList() {
  const nav = useNavigate();
  const { userId } = useStore();
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [name, setName] = useState('');
  const [nameErr, setNameErr] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    cloud.groups().then(setGroups, (e) => setMsg(rpcErrorKo(e)));
  }, []);
  return (
    <>
      <PageHead back="/more" title="그룹 챌린지" />
      <section className="card" style={{ padding: '4px 16px' }}>
        {(groups ?? []).map((g) => (
          <Link key={g.id} to={`/groups/${g.id}`} className="list-row"><span style={{ fontWeight: 600 }}>{g.ownerId === userId ? g.name : maskProfanity(g.name)}</span></Link>
        ))}
        {groups && !groups.length && <div className="empty">참여한 그룹이 없습니다.</div>}
        {!groups && <div className="empty">불러오는 중…</div>}
      </section>
      <div className="section-title">새 그룹 만들기</div>
      <section className="card" style={{ display: 'grid', gap: 8 }}>
        <label className="field"><span>그룹 이름</span><input className={nameErr ? 'invalid' : undefined} aria-invalid={nameErr ? true : undefined} value={name} maxLength={40} onChange={(e) => { setName(e.target.value); if (nameErr) setNameErr(null); }} placeholder="예: 12월 다이어트 크루" /></label>
        {nameErr && <span className="err" role="alert">{nameErr}</span>}
        <button className="btn primary" disabled={!name.trim()} onClick={async () => {
          const trimmed = name.trim();
          if (!trimmed) return;
          if (containsProfanity(trimmed)) {
            setNameErr(WORD_FILTER_ERROR);
            return;
          }
          setNameErr(null);
          try { nav(`/groups/${await cloud.createGroup(trimmed)}`); } catch (e) { setMsg(rpcErrorKo(e)); }
        }}><span className="t-cap">만들기</span></button>
      </section>
      <div className="section-title">초대 코드로 참여</div>
      <section className="card" style={{ display: 'grid', gap: 8 }}>
        <label className="field"><span>초대 코드 (12자리)</span><input value={code} onChange={(e) => setCode(e.target.value.trim())} autoCapitalize="none" /></label>
        <button className="btn" disabled={code.length < 6} onClick={() => nav(`/join/${code}`)}><span className="t-cap">확인</span></button>
      </section>
      <p className="muted" style={{ fontSize: 13 }}>그룹 멤버에게는 기간별 요약(기록한 날 수, 유산소 합계, 마일리지)만 보이고, 음식·체중 같은 세부 기록은 보이지 않습니다.</p>
      {msg && <p className="err">{msg}</p>}
    </>
  );
}

export type Period = 'week' | 'month' | 'last4';
export function periodRange(p: Period, today: string): [string, string] {
  if (p === 'week') return [mondayOf(today), addDays(mondayOf(today), 6)];
  if (p === 'month') {
    const start = today.slice(0, 8) + '01';
    const [y, m] = today.split('-').map(Number);
    const end = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    return [start, end];
  }
  return [addDays(today, -27), today];
}
type SortKey = 'total' | 'mileage' | 'cardio';

export function GroupDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const { userId, today } = useStore();
  const [group, setGroup] = useState<Group | null>(null);
  const [members, setMembers] = useState<GroupMember[]>([]);
  const [rows, setRows] = useState<LeaderRow[] | null>(null);
  const [period, setPeriod] = useState<Period>('week');
  const [sort, setSort] = useState<SortKey>('total');
  const [msg, setMsg] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [renameText, setRenameText] = useState('');
  const [renameErr, setRenameErr] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState(false);
  const [reportReady, setReportReady] = useState(false);
  const [reportOpen, setReportOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);
  const inviteMorph = useMorphConfirm();
  const [from, to] = periodRange(period, today);

  useEffect(() => {
    setReportOpen(false);
    setBlockOpen(false);
    setRenaming(false);
    setRenameErr(null);
  }, [id]);

  const load = useCallback(async () => {
    try {
      setReportReady(false);
      const gs = await cloud.groups();
      const g = gs.find((x) => x.id === id) ?? null;
      setGroup(g);
      if (!g) return;
      const isGroupOwner = g.ownerId === userId;
      const [m, lb, canReport] = await Promise.all([
        cloud.members(id),
        cloud.leaderboard(id, from, to),
        isGroupOwner ? Promise.resolve(false) : cloud.contentReportReady(),
      ]);
      setMembers(m);
      setRows(lb);
      setReportReady(canReport);
    } catch (e) {
      setMsg(rpcErrorKo(e));
    }
  }, [id, from, to, userId]);
  useEffect(() => void load(), [load]);

  if (group === null && rows === null && !msg) return <><PageHead back="/groups" title="그룹" /><div className="center muted">불러오는 중…</div></>;
  if (!group) return <><PageHead back="/groups" title="그룹" /><p className="err">{msg ?? '그룹을 찾을 수 없습니다.'}</p></>;

  const isOwner = group.ownerId === userId;
  const shownGroupName = isOwner ? group.name : maskProfanity(group.name);
  const rawOwnerName = members.find((m) => m.isOwner)?.displayName ?? '방장';
  const ownerName = isOwner ? rawOwnerName : maskProfanity(rawOwnerName);
  const elapsed = Math.max(0, diffDays(today < to ? today : to, from) + 1);
  const score = (r: LeaderRow) => r.foodDays + r.workoutDays + r.weighDays;
  const sorted = [...(rows ?? [])].sort((a, b) =>
    sort === 'mileage' ? b.mileage - a.mileage : sort === 'cardio' ? b.cardioKcal - a.cardioKcal : score(b) - score(a) || b.mileage - a.mileage);

  async function handleRename(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = renameText.trim();
    if (!trimmed || busyAction) return;
    if (isBlockedOnEdit(trimmed, group?.name)) {
      setRenameErr(WORD_FILTER_ERROR);
      return;
    }
    setBusyAction(true);
    setRenameErr(null);
    try {
      await cloud.renameGroup(id, trimmed);
      await load();
      setRenaming(false);
    } catch (errVal) {
      setRenameErr(rpcErrorKo(errVal));
    } finally {
      setBusyAction(false);
    }
  }

  return (
    <>
      <PageHead
        back="/groups"
        title={shownGroupName}
        right={
          !isOwner && reportReady ? (
            <MoreMenu
              label="그룹 더보기"
              items={[
                { label: '신고', onClick: () => setReportOpen(true) },
                { label: '방장 차단', danger: true, onClick: () => setBlockOpen(true) },
              ]}
            />
          ) : undefined
        }
      />
      <div className="seg wide" style={{ marginBottom: 8 }}>
        <button className={period === 'week' ? 'on' : ''} onClick={() => setPeriod('week')}><span className="t-cap">이번 주</span></button>
        <button className={period === 'month' ? 'on' : ''} onClick={() => setPeriod('month')}><span className="t-cap">이번 달</span></button>
        <button className={period === 'last4' ? 'on' : ''} onClick={() => setPeriod('last4')}><span className="t-cap">최근 4주</span></button>
      </div>
      <p className="muted num" style={{ fontSize: 13, margin: '0 0 8px' }}>
        {shortDate(from)} ~ {shortDate(to)} · 오늘까지 {elapsed}일{period === 'week' && ' · 월~일 기준'}
      </p>
      <div className="table-wrap">
        <table style={{ minWidth: 420 }}>
          <thead>
            <tr>
              <th>순위 · 이름</th>
              <th><button className={`th-btn ${sort === 'total' ? 'on' : ''}`} onClick={() => setSort('total')}>식단·운동·체중</button></th>
              <th><button className={`th-btn ${sort === 'cardio' ? 'on' : ''}`} onClick={() => setSort('cardio')}>유산소</button></th>
              <th><button className={`th-btn ${sort === 'mileage' ? 'on' : ''}`} onClick={() => setSort('mileage')}>마일리지</button></th>
            </tr>
          </thead>
          <tbody>
            {sorted.map((r, i) => (
              <tr key={r.userId} className={r.userId === userId ? 'today' : ''}>
                <td>{i + 1}. {r.userId === userId ? r.displayName : maskProfanity(r.displayName)}{r.userId === userId && ' (나)'}</td>
                <td className="num">{r.foodDays}·{r.workoutDays}·{r.weighDays}</td>
                <td className="num">{fmtKcal(r.cardioKcal)}</td>
                <td><Signed n={r.mileage} /></td>
              </tr>
            ))}
            {rows && !rows.length && <tr><td colSpan={4} className="muted">멤버가 없습니다.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="muted" style={{ fontSize: 12 }}>식단·운동·체중 = 음식을 기록한 날 · 운동 부위를 기록한 날 · 체중을 잰 날. 마일리지는 각자 목표 종류(감량·유지·증량) 기준이라 참고용입니다.</p>

      <div className="section-title">초대</div>
      <section className="card" style={{ display: 'grid', gap: 8 }}>
        <div className="muted" style={{ fontSize: 14 }}>초대 코드 <b className="num" style={{ color: 'var(--text)', userSelect: 'all' }}>{group.inviteCode}</b> · 멤버 {members.length}/50</div>
        <button
          className="btn primary"
          onClick={() => shareLink(joinUrl(group.inviteCode), `${shownGroupName} 그룹 초대`).then(
            (res) => { setMsg(res); inviteMorph.trigger(); },
            () => setMsg('복사하지 못했습니다.'),
          )}
        >
          <span className="t-cap">
            <MorphIcon name={inviteMorph.confirmed ? 'check' : 'share'} size={15} />
            <span>초대 링크 보내기</span>
          </span>
          <span className="sr-only" aria-live="polite">{inviteMorph.confirmed ? '초대 링크 복사됨' : ''}</span>
        </button>
        {isOwner && <button className="btn small ghost" onClick={async () => {
          if (!confirm('초대 코드를 새로 만들까요? 이전 링크는 더 이상 쓸 수 없습니다.')) return;
          try { await cloud.regenerateCode(id); await load(); setMsg('새 초대 코드를 만들었습니다.'); } catch (e) { setMsg(rpcErrorKo(e)); }
        }}><span className="t-cap">초대 코드 새로 만들기</span></button>}
      </section>

      <div className="section-title">멤버</div>
      <section className="card" style={{ padding: '4px 16px' }}>
        {members.map((m) => {
          const shownMemberName = m.userId === userId ? m.displayName : maskProfanity(m.displayName);
          return (
          <div key={m.userId} className="list-row">
            <span>{shownMemberName}{m.isOwner && <span className="badge blue" style={{ marginLeft: 6 }}>방장</span>}</span>
            {isOwner && !m.isOwner && (
              <button className="btn small ghost" onClick={async () => {
                if (!confirm(`${shownMemberName}님을 그룹에서 내보낼까요?`)) return;
                try { await cloud.leaveGroup(id, m.userId); await load(); } catch (e) { setMsg(rpcErrorKo(e)); }
              }}><span className="t-cap">내보내기</span></button>
            )}
          </div>
          );
        })}
      </section>

      <section className="card" style={{ display: 'grid', gap: 8 }}>
        {isOwner ? (
          <>
            {renaming ? (
              <form onSubmit={handleRename} style={{ display: 'grid', gap: 8 }}>
                <label className="field">
                  <span>그룹 이름</span>
                  <input
                    className={renameErr ? 'invalid' : undefined}
                    aria-invalid={renameErr ? true : undefined}
                    value={renameText}
                    maxLength={40}
                    onChange={(e) => {
                      setRenameText(e.target.value);
                      if (renameErr) setRenameErr(null);
                    }}
                  />
                </label>
                {renameErr && <span className="err" role="alert">{renameErr}</span>}
                <div className="form-actions">
                  <button
                    type="button"
                    className="btn ghost"
                    disabled={busyAction}
                    onClick={() => {
                      setRenameText(group.name);
                      setRenameErr(null);
                      setRenaming(false);
                    }}
                  >
                    <span className="t-cap">취소</span>
                  </button>
                  <button type="submit" className="btn primary" disabled={busyAction || !renameText.trim()}>
                    <span className="t-cap">{busyAction ? '저장 중…' : '저장'}</span>
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setRenameText(group.name);
                  setRenameErr(null);
                  setRenaming(true);
                }}
              >
                <span className="t-cap">이름 바꾸기</span>
              </button>
            )}
            <button className="btn danger ghost" onClick={async () => {
              if (!confirm('그룹을 삭제할까요? 멤버들의 기록은 지워지지 않습니다.')) return;
              try { await cloud.deleteGroup(id); nav('/groups', { replace: true }); } catch (e) { setMsg(rpcErrorKo(e)); }
            }}><span className="t-cap">그룹 삭제</span></button>
          </>
        ) : (
          <button className="btn danger ghost" onClick={async () => {
            if (!confirm('그룹에서 나갈까요?')) return;
            try { await cloud.leaveGroup(id, userId!); nav('/groups', { replace: true }); } catch (e) { setMsg(rpcErrorKo(e)); }
          }}><span className="t-cap">그룹 나가기</span></button>
        )}
      </section>
      {msg && <p className="muted" role="status">{msg}</p>}
      {reportOpen && (
        <ReportSheet
          title="그룹 신고"
          targetLabel={shownGroupName}
          onSubmit={(reason, detail) => cloud.reportGroup(id, reason, detail)}
          onClose={() => setReportOpen(false)}
        />
      )}
      {blockOpen && (
        <BlockOwnerSheet
          title="방장 차단"
          question={`${ownerName}님(방장)을 차단하고 그룹에서 나갈까요?`}
          effects={[
            '이 그룹에서 즉시 나가게 됩니다.',
            '같은 사람이 방장인 다른 그룹이나 주인인 헬스장에서도 함께 나갑니다.',
            '차단한 사람의 초대 코드로는 다시 들어갈 수 없습니다.',
            '서로의 기록 공유와 댓글도 함께 끊어집니다.',
            '설정 > 차단한 사람에서 언제든 차단을 해제할 수 있습니다.',
          ]}
          onConfirm={async () => {
            await cloud.blockUser(group.ownerId);
            nav('/groups', { replace: true });
          }}
          onClose={() => setBlockOpen(false)}
        />
      )}
    </>
  );
}

export function JoinGroup() {
  const { code = '' } = useParams();
  const nav = useNavigate();
  const [info, setInfo] = useState<Awaited<ReturnType<typeof cloud.peekGroup>> | undefined>(undefined);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    sessionStorage.removeItem('after-login');
    cloud.peekGroup(code).then(setInfo, (e) => setErr(rpcErrorKo(e)));
  }, [code]);
  return (
    <>
      <PageHead title="그룹 초대" />
      <section className="card" style={{ display: 'grid', gap: 10 }}>
        {err ? <p className="err" style={{ margin: 0 }}>{err}</p>
          : info === undefined ? <p className="muted">확인 중…</p>
          : info === null ? <p className="err" style={{ margin: 0 }}>{rpcErrorKo('group_not_found')}</p>
          : info.alreadyMember ? (
            <>
              <p style={{ margin: 0 }}>이미 <b>{maskProfanity(info.name)}</b> 그룹 멤버입니다.</p>
              <button className="btn primary block" onClick={() => nav(`/groups/${info.groupId}`, { replace: true })}><span className="t-cap">그룹 보기</span></button>
            </>
          ) : (
            <>
              <p style={{ margin: 0 }}><b>{maskProfanity(info.name)}</b> 그룹 (멤버 {info.memberCount}명)</p>
              <p className="muted" style={{ margin: 0, fontSize: 14 }}>참여하면 멤버들에게 내 표시 이름과 기간별 요약(기록한 날 수, 유산소 합계, 마일리지)이 보입니다. 세부 기록은 보이지 않습니다.</p>
              <button className="btn primary block" onClick={async () => {
                try { nav(`/groups/${await cloud.joinGroup(code)}`, { replace: true }); } catch (e) { setErr(rpcErrorKo(e)); }
              }}><span className="t-cap">참여하기</span></button>
            </>
          )}
        <button className="btn ghost block" onClick={() => nav('/', { replace: true })}><span className="t-cap">내 기록으로</span></button>
      </section>
    </>
  );
}
