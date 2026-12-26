import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useStore } from '../data/store';
import type { Goal } from '../domain/types';
import { Sheet } from './ui';

export function MemoSheet({ goal, onClose }: { goal: Goal; onClose: () => void }) {
  const { patch, base } = useStore();
  const [text, setText] = useState(goal.memo);
  const [saving, setSaving] = useState(false);
  async function save() {
    setSaving(true);
    try {
      await patch('goals', goal, { memo: text });
      onClose();
    } catch {
      /* 입력 유지 */
    } finally {
      setSaving(false);
    }
  }
  return (
    <Sheet title={`목표 메모 · ${goal.name}`} onClose={onClose}>
      <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="자유롭게 메모하세요" autoFocus />
      <div className="form-actions" style={{ marginTop: 12, justifyContent: 'space-between' }}>
        <Link to={`${base}/goals/${goal.id}`} className="btn ghost" onClick={onClose}><span className="t-cap">목표 상세</span></Link>
        <button className="btn primary" onClick={save} disabled={saving || text === goal.memo}><span className="t-cap">{saving ? '저장 중…' : '저장'}</span></button>
      </div>
    </Sheet>
  );
}
