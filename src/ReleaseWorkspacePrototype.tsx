import { useEffect, useRef, useState } from 'react';
import type { Comparison } from './api';
import { deriveScope, Graph, RegressionWarning, type GraphRow, type ReleaseScope } from './ReleaseGraphPrototype';
import { sampleComparison } from './releasePrototype';
import './release-workspace-prototype.css';

const ancestor = sampleComparison.common;
const older = [
  { id: '9000000000000000000000000000000000000000', subject: 'Initialize release configuration', parents: [] },
  { id: '8000000000000000000000000000000000000000', subject: 'Add health check endpoint', parents: ['9000000000000000000000000000000000000000'] },
  { id: ancestor, subject: 'Update version metadata', parents: ['8000000000000000000000000000000000000000'] },
];
const history = [...older, ...sampleComparison.commits];
const dayMs = 86_400_000;
const sampleTime = Date.now();
const relativeTime = new Intl.RelativeTimeFormat('en', { numeric: 'always' });
const exactTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'long' });
const commitMetadata = new Map(history.map(({ id }, index) => [id, {
  author: ['Mia', 'foo', 'Lin', 'foo', 'Mia', 'Lin', 'foo'][index],
  timestamp: sampleTime - [63, 49, 34, 19, 13, 6, 1][index] * dayMs,
}]));
const files = [
  { path: 'src/release/config.ts', key: 'config', status: 'modified' },
  { path: 'docs/releases/2026/december/release-notes.md', key: 'notes', status: 'added' },
  { path: 'src/release/legacy-verification.ts', key: 'verify', status: 'deleted' },
  { path: 'tests/release.test.ts', key: 'tests', status: 'modified' },
  { path: 'src/server/webhooks.ts', key: 'webhooks', status: 'modified' },
  { path: 'src/metrics/deploy.ts', key: 'metrics', status: 'added' },
  { path: 'README.md', key: 'readme', status: 'modified' },
] as const;
const fileStatuses = {
  added: { icon: '+', label: '新增' },
  deleted: { icon: '−', label: '删除' },
  modified: { icon: '', label: '修改' },
};

function changedFiles(id: string) {
  const index = history.findIndex((commit) => commit.id === id);
  return [0, 2, 3].map((offset) => files[(index + offset + files.length) % files.length]);
}

type Props = {
  branches: string[];
  previous: string;
  comparison: Comparison | null;
  choosePrevious: (branch: string) => void;
  selection: string[];
  setSelection: (selection: string[]) => void;
  setWidths: (widths: { left: number; middle: number }) => void;
  onNext: (scope: ReleaseScope) => void;
  busy: boolean;
  repoPath: string;
  onCopy: (value: string, message: string) => void;
  onReveal: (path: string) => void;
};

type Menu = { kind: 'file' | 'commit'; value: string; x: number; y: number; trigger: HTMLElement | null };

export default function ReleaseWorkspacePrototype({
  branches, previous, comparison, choosePrevious, selection, setSelection, setWidths, onNext, busy,
  repoPath, onCopy, onReveal,
}: Props) {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const [fileIndex, setFileIndex] = useState(0);
  const branchField = useRef<HTMLInputElement>(null);
  const workspace = useRef<HTMLElement>(null);
  const leftPane = useRef<HTMLElement>(null);
  const middlePane = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; left: number; middle: number; total: number } | null>(null);
  const [resizing, setResizing] = useState(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const options = branches.filter((branch) => branch.toLowerCase().includes(search.trim().toLowerCase()));
  const rows: GraphRow[] = (comparison ? [
    history.find((commit) => commit.id === comparison.common) ?? { id: comparison.common, subject: '共同祖先', parents: [] },
    ...comparison.commits,
  ] : history).slice().reverse().map((commit, index, all) => ({
    ...commit,
    parents: commit.parents.filter((parent) => all.some((row) => row.id === parent)),
    ref: index === 0 ? 'origin/main' : undefined,
  }));
  const active = rows.find(({ id }) => id === focused) ?? rows[0];
  const changed = active ? changedFiles(active.id) : [];
  const file = changed[fileIndex] ?? changed[0];
  const scope = comparison && deriveScope(comparison, selection);
  const blockedMerge = scope && scope.picks.some(({ merge }) => merge);
  const canSelect = new Set(comparison?.commits.map(({ id }) => id));

  useEffect(() => {
    if (!menu) return;
    function outside(event: PointerEvent) {
      if (!menuBox.current?.contains(event.target as Node)) setMenu(null);
    }
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [menu]);

  function contextMenu(kind: Menu['kind'], value: string) {
    function open(x: number, y: number, trigger: HTMLElement | null) {
      setMenu({ kind, value, trigger, x: Math.max(0, Math.min(x, innerWidth - 195)), y: Math.max(0, Math.min(y, innerHeight - 125)) });
    }
    return {
      onContextMenu(event: React.MouseEvent<HTMLLIElement>) {
        event.preventDefault();
        open(event.clientX, event.clientY, event.currentTarget.querySelector('button'));
      },
      onKeyDown(event: React.KeyboardEvent<HTMLLIElement>) {
        if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
        event.preventDefault();
        const rect = event.currentTarget.getBoundingClientRect();
        open(rect.left, rect.bottom, event.currentTarget.querySelector('button'));
      },
    };
  }

  function finishMenu(action?: () => void) {
    menu?.trigger?.focus();
    setMenu(null);
    action?.();
  }

  function absolutePath(relativePath: string) {
    const separator = repoPath.includes('\\') && !repoPath.includes('/') ? '\\' : '/';
    return `${repoPath.replace(/[/\\]+$/, '')}${separator}${relativePath.split('/').join(separator)}`;
  }

  function selectBranch(branch: string) {
    setExpanded(false);
    setSearch('');
    setFileIndex(0);
    branchField.current?.blur();
    choosePrevious(branch);
  }

  function resize(side: 'left' | 'right', delta: number, start: { left: number; middle: number; total: number }) {
    if (side === 'left') {
      const left = Math.max(220, Math.min(start.total - start.middle - 220, start.left + delta));
      setWidths({ left, middle: start.middle });
    } else {
      const middle = Math.max(150, Math.min(start.total - start.left - 220, start.middle + delta));
      setWidths({ left: start.left, middle });
    }
  }

  function divider(side: 'left' | 'right') {
    function measure() {
      return {
        left: leftPane.current!.getBoundingClientRect().width,
        middle: middlePane.current!.getBoundingClientRect().width,
        total: workspace.current!.getBoundingClientRect().width,
      };
    }
    return <div className={`workspace-divider workspace-divider-${side}`} role="separator" aria-orientation="vertical"
      aria-label={side === 'left' ? '调整提交列表与文件列表宽度' : '调整文件列表与差异宽度'} tabIndex={0}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { x: event.clientX, ...measure() };
        setResizing(true);
      }}
      onPointerMove={(event) => {
        const start = drag.current;
        if (start && event.currentTarget.hasPointerCapture(event.pointerId)) resize(side, event.clientX - start.x, start);
      }}
      onLostPointerCapture={() => { drag.current = null; setResizing(false); }}
      onKeyDown={(event) => {
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
        event.preventDefault();
        resize(side, event.key === 'ArrowLeft' ? -12 : 12, measure());
      }} />;
  }

  return <section ref={workspace} className={`release-workspace-prototype${resizing ? ' workspace-resizing' : ''}`} aria-label="选择发布范围">
    <aside ref={leftPane} className="workspace-history" onBlur={(event) => {
      if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
    }}>
      <div className="workspace-branch-field">
        <input ref={branchField} aria-label="上次发版分支" placeholder="选择上次发版分支"
          value={expanded ? search : previous}
          aria-expanded={expanded} aria-controls="workspace-branch-options"
          onFocus={() => { setSearch(''); setExpanded(true); }}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape') branchField.current?.blur();
            if (event.key === 'Enter' && options[0]) selectBranch(options[0]);
          }}
        />
        {previous && <button type="button" aria-label="清除上次发版分支" onMouseDown={(event) => event.preventDefault()} onClick={() => selectBranch('')}>×</button>}
      </div>
      {expanded ? <ul id="workspace-branch-options" className="workspace-branch-options">
        {options.map((branch) => <li key={branch}>
          <button type="button" aria-current={branch === previous ? 'true' : undefined}
            onMouseDown={(event) => event.preventDefault()} onClick={() => selectBranch(branch)}>{branch}</button>
        </li>)}
        {!options.length && <li className="workspace-empty">没有匹配的发版分支</li>}
      </ul> : <div className="workspace-history-scroll">
        <div className="workspace-history-rows">
          <Graph rows={rows} />
          <ul aria-label="Git 提交图">
            {rows.map((row) => {
              const metadata = commitMetadata.get(row.id);
              return <li key={row.id} className={row.id === active?.id ? 'workspace-current' : ''} {...contextMenu('commit', row.id)}>
                {canSelect.has(row.id) && <input type="checkbox" aria-label={`选择 ${row.subject}`} disabled={busy}
                  checked={selection.includes(row.id)} onChange={(event) => setSelection(event.target.checked
                    ? [...selection, row.id] : selection.filter((id) => id !== row.id))}
                />}
                <button type="button" className="workspace-commit" title={row.subject}
                  aria-current={row.id === active?.id ? 'true' : undefined}
                  onClick={() => { setFocused(row.id); setFileIndex(0); }}>
                  <span className="workspace-commit-line">
                    <strong>{row.subject}</strong>
                    <span className="workspace-commit-badges">
                      {row.ref && <small className="workspace-commit-badge workspace-ref-badge">{row.ref}</small>}
                      {scope?.base === row.id && <small className="workspace-commit-badge">基准</small>}
                      {scope?.picks.some(({ id }) => id === row.id) && <small className="workspace-commit-badge">cherry-pick</small>}
                      {comparison?.previousPatches.some(({ equivalent }) => equivalent === row.id) && <small className="workspace-commit-badge workspace-released-badge">上次已发布</small>}
                    </span>
                  </span>
                  {metadata && <span className="workspace-commit-meta">
                    {metadata.author} · <time dateTime={new Date(metadata.timestamp).toISOString()} title={exactTime.format(metadata.timestamp)}>
                      {relativeTime.format(Math.round((metadata.timestamp - sampleTime) / dayMs), 'day')}
                    </time>
                  </span>}
                </button>
              </li>;
            })}
          </ul>
        </div>
      </div>}
    </aside>
    <header className="workspace-commit-info">
      {active && <>
        <h2>{active.subject}</h2>
        <span>Demo · <code>{active.id.slice(0, 8)}</code></span>
      </>}
    </header>
    <aside ref={middlePane} className="workspace-files">
      <div className="workspace-pane-title">{changed.length} 个改动文件</div>
      <ul>
        {changed.map((change, index) => <li key={change.path} {...contextMenu('file', change.path)}>
          <button type="button" title={change.path} aria-current={index === fileIndex ? 'true' : undefined}
            onClick={() => setFileIndex(index)}>
            <span className="workspace-filename">{change.path}</span>
            <span className={`workspace-file-status workspace-file-${change.status}`} role="img"
              aria-label={fileStatuses[change.status].label} title={fileStatuses[change.status].label}>
              {fileStatuses[change.status].icon}
            </span>
          </button>
        </li>)}
      </ul>
    </aside>
    <div className="workspace-diff">
      {file && <>
        <div className="workspace-pane-title" title={file.path}>{file.path}</div>
        <div className="workspace-diff-hunk">{file.status === 'added' ? '@@ -0,0 +1 @@' : file.status === 'deleted' ? '@@ -1 +0,0 @@' : '@@ -1 +1 @@'}</div>
        <pre>
          {file.status !== 'added' && <span className="workspace-diff-removed">{`- ${file.key}: "previous"`}</span>}
          {file.status !== 'deleted' && <span className="workspace-diff-added">{`+ ${file.key}: "updated"`}</span>}
        </pre>
      </>}
    </div>
    {divider('left')}
    {divider('right')}
    {menu && <div className="repository-context-menu" role="menu" ref={menuBox}
      aria-label={menu.kind === 'file' ? '文件菜单' : '提交菜单'} style={{ left: menu.x, top: menu.y }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          finishMenu();
        }
      }}>
      {menu.kind === 'file' ? <>
        <div role="group">
          <button type="button" role="menuitem" autoFocus onClick={() => finishMenu(() => onReveal(absolutePath(menu.value)))}>Reveal in Finder</button>
        </div>
        <div role="separator" />
        <div role="group">
          <button type="button" role="menuitem" onClick={() => finishMenu(() => onCopy(absolutePath(menu.value), '已复制文件路径'))}>Copy File Path</button>
          <button type="button" role="menuitem" onClick={() => finishMenu(() => onCopy(menu.value, '已复制相对路径'))}>Copy Relative File Path</button>
        </div>
      </> : <button type="button" role="menuitem" autoFocus onClick={() => finishMenu(() => onCopy(menu.value, '已复制 SHA'))}>Copy SHA</button>}
    </div>}
    {scope && <footer className="workspace-release-footer">
      <RegressionWarning entries={scope.missing} />
      {blockedMerge && <p className="notice error" role="alert">合并提交需要随基准带入。请勾选它的全部祖先提交，或取消选择该合并提交。</p>}
      <div className="prototype-scope-footer">
        <div aria-live="polite">
          <strong>{selection.length ? scope.mode.kind === 'full' ? '全量发布' : '部分发布' : '请选择提交'}</strong>
          {selection.length > 0 && <span className="muted small">基准 <code>{scope.base.slice(0, 8)}</code> · {scope.picks.length} 条 cherry-pick</span>}
        </div>
        <button className="button primary" disabled={busy || !selection.length || !!blockedMerge}
          onClick={() => onNext(scope)}>下一步：创建与推送</button>
      </div>
    </footer>}
  </section>;
}
