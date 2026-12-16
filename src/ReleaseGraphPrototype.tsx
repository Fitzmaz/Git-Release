import type { Commit, Comparison, CommitSummary, Request } from './api';
import './release-graph-prototype.css';

export type ReleaseScope = {
  base: string;
  included: Commit[];
  picks: Commit[];
  missing: Comparison['previousPatches'];
  mode: Request['mode'];
};

export function deriveScope(comparison: Comparison, selection: string[]): ReleaseScope {
  const ids = new Set(selection);
  const byId = new Map(comparison.commits.map((commit) => [commit.id, commit]));
  const included = new Set<string>();
  function ancestry(id: string) {
    const seen = new Set<string>();
    const pending = [id];
    while (pending.length) {
      const oid = pending.pop()!;
      const commit = byId.get(oid);
      if (commit && !included.has(oid) && !seen.has(oid)) {
        seen.add(oid);
        pending.push(...commit.parents);
      }
    }
    return seen;
  }
  let base = comparison.common;
  const baselines = new Set(comparison.baselines);
  for (const { id } of comparison.commits.filter((commit) => baselines.has(commit.id))) {
    const reachable = ancestry(id);
    if ([...reachable].some((oid) => !ids.has(oid))) break;
    base = id;
    for (const oid of reachable) included.add(oid);
  }
  const picks = comparison.commits.filter(({ id }) => ids.has(id) && !included.has(id));
  return {
    base,
    included: comparison.commits.filter(({ id }) => included.has(id)),
    picks,
    missing: comparison.previousPatches.filter(({ equivalent }) => !equivalent || !ids.has(equivalent)),
    mode: base === comparison.mainOid ? { kind: 'full' } : { kind: 'partial', base, picks: picks.map(({ id }) => id) },
  };
}

export type GraphRow = CommitSummary & { parents: string[]; ref?: string; previous?: boolean };

export function Graph({ rows }: { rows: GraphRow[] }) {
  const priorIds = new Set(rows.filter((row) => row.previous).map((row) => row.id));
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
        const prior = lane > 0 || priorIds.has(id);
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
