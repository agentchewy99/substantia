import { CircleDot, Circle } from 'lucide-react';
import { useStore } from '../../state/store';
import { history } from '../../engine/History';
import { runtime } from '../../engine/runtime';

export function HistoryPanel() {
  useStore((s) => s.historyTick);
  const { undo, redo } = history.entries;
  const go = (steps: number) => {
    if (runtime.painter?.painting) return;
    for (let i = 0; i < Math.abs(steps); i++) (steps < 0 ? history.undo() : history.redo());
  };
  const mb = history.totalBytes() / 1048576;
  return (
    <div className="hist">
      <div className="h" onClick={() => go(-undo.length)} style={{ color: 'var(--text3)' }}>
        <Circle /> Project opened
      </div>
      {undo.map((label, i) => (
        <div key={`u${i}`} className={`h${i === undo.length - 1 ? ' cur' : ''}`} onClick={() => go(i - (undo.length - 1))}>
          <CircleDot /> {label}
        </div>
      ))}
      {redo.map((label, i) => (
        <div key={`r${i}`} className="h redo" onClick={() => go(i + 1)}>
          <Circle /> {label}
        </div>
      ))}
      <div className="hint" style={{ padding: '8px 12px' }}>
        {undo.length} undo step(s), {redo.length} redo step(s) · {mb.toFixed(1)} MB
      </div>
    </div>
  );
}
