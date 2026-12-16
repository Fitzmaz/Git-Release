import type { Commit, Comparison, CommitSummary, Request } from './api';
import { previousPatches } from './releasePrototype';
import './release-graph-prototype.css';

export type ReleaseScope = {
  base: string;
  included: Commit[];
  picks: Commit[];
  missing: ReturnType<typeof previousPatches>;
  mode: Request['mode'];
};

export function deriveScope(comparison: Comparison, selection: string[]): ReleaseScope {
  const ids = new Set(selection);
  const byId = new Map(comparison.commits.map((commit) => [commit.id, commit]));
  function ancestry(id: string) {
    const seen = new Set<string>();
    const pending = [id];
    while (pending.length) {
      const oid = pending.pop()!;
      const commit = byId.get(oid);
      if (commit && !seen.has(oid)) {
        seen.add(oid);
        pending.push(...commit.parents);
      }
    }
    return seen;
  }
  let base = comparison.common;
  let included = new Set<string>();
  const baselines = new Set(comparison.baselines);
  for (const { id } of comparison.commits.filter((commit) => baselines.has(commit.id))) {
    const reachable = ancestry(id);
    if ([...reachable].some((oid) => !ids.has(oid))) break;
    base = id;
    included = reachable;
  }
  const picks = comparison.commits.filter(({ id }) => ids.has(id) && !included.has(id));
  return {
    base,
    included: comparison.commits.filter(({ id }) => included.has(id)),
    picks,
    missing: previousPatches(comparison).filter(({ equivalent }) => !equivalent || !ids.has(equivalent)),
    mode: base === comparison.mainOid ? { kind: 'full' } : { kind: 'partial', base, picks: picks.map(({ id }) => id) },
  };
}

type Row = CommitSummary & { parents: string[]; ref?: string; previous?: boolean };

function Graph({ rows }: { rows: Row[] }) {
  const width = 18;
  const height = 38;
  let lanes: (string | null)[] = [];
  const layout = rows.map((row) => {
    const before = [...lanes];
    let index = before.indexOf(row.id);
    if (index === -1) {
      index = before.indexOf(null);
      if (index === -1) index = before.length;
      before[index] = row.id;
    }
    lanes = [...before];
    lanes[index] = null;
    row.parents.forEach((parent, parentIndex) => {
      if (lanes.includes(parent)) return;
      const vacant = lanes.indexOf(null);
      lanes[parentIndex === 0 ? index : vacant < 0 ? lanes.length : vacant] = parent;
    });
    return { row, index, before, after: [...lanes] };
  });
  const total = Math.max(1, ...layout.map(({ after, before }) => Math.max(after.length, before.length)));
  const laneX = (index: number) => width / 2 + width * index;
  const line = (x: number, y: number, targetX: number, targetY: number, key: string, prior = false) => (
    <i className={prior ? 'prior-line' : ''} key={key} style={{
      left: x, top: y, width: Math.hypot(targetX - x, targetY - y),
      transform: `rotate(${Math.atan2(targetY - y, targetX - x)}rad)`,
    }} />
  );
  return <div className="prototype-graph-drawing" aria-hidden="true" style={{ width: total * width }}>
    {layout.map(({ row, index, before, after }, rowIndex) => {
      const start = height * rowIndex;
      const mid = start + height / 2;
      const markers = before.flatMap((id, lane) => {
        if (!id) return [];
        const x = laneX(lane);
        const prior = lane > 0 || !!rows.find((node) => node.id === id)?.previous;
        if (id === row.id && (rowIndex === 0 || !layout[rowIndex - 1].after.includes(id))) return [];
        return [line(x, start, x, id === row.id ? mid : start + height, id, prior)];
      });
      return <div key={row.id}>
        {markers}
        {row.parents.map((parent) => line(laneX(index), mid, laneX(after.indexOf(parent)), start + height, parent, row.previous || index > 0))}
        <b className={row.previous ? 'prior-node' : ''} style={{ left: laneX(index), top: mid }} />
      </div>;
    })}
  </div>;
}

export function RegressionWarning({ entries }: { entries: ReleaseScope['missing'] }) {
  if (!entries.length) return null;
  return <div className="prototype-regression" role="status">
    <strong>本次发布可能造成功能回退</strong>
    <ul>{entries.map((entry) => <li key={entry.id}>
      {entry.subject} <span>· {entry.equivalent ? '对应提交未选中' : 'main 上找不到相同补丁'}</span>
    </li>)}</ul>
  </div>;
}

export default function ReleaseGraphPrototype({ comparison, previous, selection, setSelection, onNext, showDetails, busy }: {
  comparison: Comparison;
  previous: string;
  selection: string[];
  setSelection: (next: string[]) => void;
  onNext: (scope: ReleaseScope) => void;
  showDetails: (commit: Commit) => void;
  busy: boolean;
}) {
  const scope = deriveScope(comparison, selection);
  const prior = previousPatches(comparison);
  const rows: Row[] = [
    ...comparison.commits.slice().reverse().map((commit) => ({ ...commit, ref: commit.id === comparison.mainOid ? 'origin/main' : undefined })),
    ...prior.slice().reverse().map((commit) => ({ ...commit, previous: true, ref: commit.id === comparison.previousOid ? previous : undefined })),
    { id: comparison.common, subject: '共同祖先', parents: [] },
  ];
  const commits = new Map(comparison.commits.map((commit) => [commit.id, commit]));
  const blockedMerge = scope.picks.some(({ merge }) => merge);
  return <>
    <div className="prototype-graph" aria-label="Git 提交图">
      <Graph rows={rows} />
      <ul>
        {rows.map((row) => {
          const commit = commits.get(row.id);
          const selected = selection.includes(row.id);
          return <li key={row.id} className={selected ? 'graph-selected' : ''}>
            {commit ? <input type="checkbox" checked={selected} disabled={busy} aria-label={`选择 ${row.subject}`}
              onChange={() => setSelection(selected ? selection.filter((id) => id !== row.id) : [...selection, row.id])} /> : <span className="graph-checkbox-space" />}
            <code>{row.id.slice(0, 8)}</code>
            {commit ? <button className="subject" onClick={() => showDetails(commit)} disabled={busy}>{row.subject}</button> : <span className="graph-subject">{row.subject}</span>}
            {row.ref && <span className="chip">{row.ref}</span>}
            {prior.some(({ equivalent }) => equivalent === row.id) && <span className="chip">上次已发布</span>}
            {row.id === scope.base && <span className="chip">基准</span>}
            {scope.picks.some(({ id }) => id === row.id) && <span className="chip">cherry-pick</span>}
          </li>;
        })}
      </ul>
    </div>
    <RegressionWarning entries={scope.missing} />
    {blockedMerge && <p className="notice error" role="alert">合并提交需要随基准带入。请勾选它的全部祖先提交，或取消选择该合并提交。</p>}
    <div className="prototype-scope-footer">
      <div aria-live="polite">
        <strong>{selection.length ? scope.mode.kind === 'full' ? '全量发布' : '部分发布' : '请选择提交'}</strong>
        {selection.length > 0 && <span className="muted small">基准 <code>{scope.base.slice(0, 8)}</code> · {scope.picks.length} 条 cherry-pick</span>}
      </div>
      <button className="button primary" disabled={busy || !selection.length || blockedMerge} onClick={() => onNext(scope)}>下一步：创建与推送</button>
    </div>
  </>;
}
