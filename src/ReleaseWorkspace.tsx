import { useEffect, useRef, useState } from 'react';
import type { api, ChangedFile, Comparison, HistoryPage } from './api';
import { deriveScope, Graph, RegressionWarning, type ReleaseScope } from './ReleaseGraphPrototype';
import './release-workspace-prototype.css';

const fileStatuses = {
  added: { icon: '+', label: '新增' },
  deleted: { icon: '−', label: '删除' },
  modified: { icon: '', label: '修改' },
};

const relativeTime = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });
const exactTime = new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'long' });

function timeAgo(date: Date) {
  const seconds = (date.getTime() - Date.now()) / 1000;
  if (Math.abs(seconds) < 60) return relativeTime.format(Math.round(seconds), 'second');
  if (Math.abs(seconds) < 3600) return relativeTime.format(Math.round(seconds / 60), 'minute');
  if (Math.abs(seconds) < 86400) return relativeTime.format(Math.round(seconds / 3600), 'hour');
  return relativeTime.format(Math.round(seconds / 86400), 'day');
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
  revision: number;
  source: Pick<typeof api, 'history' | 'files' | 'diff'>;
  onCopy: (value: string, message: string) => void;
  onReveal: (path: string) => void;
};

type Menu = { kind: 'file' | 'commit'; value: string; x: number; y: number; trigger: HTMLElement | null };

export default function ReleaseWorkspace({
  branches, previous, comparison, choosePrevious, selection, setSelection, setWidths, onNext, busy,
  repoPath, revision, source, onCopy, onReveal,
}: Props) {
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const [fileIndex, setFileIndex] = useState(0);
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [historyError, setHistoryError] = useState('');
  const [changes, setChanges] = useState<{ oid: string; files: ChangedFile[]; error?: string }>();
  const [patch, setPatch] = useState<{ oid: string; path: string; text: string; error?: string }>();
  const branchField = useRef<HTMLInputElement>(null);
  const workspace = useRef<HTMLElement>(null);
  const leftPane = useRef<HTMLElement>(null);
  const middlePane = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; left: number; middle: number; total: number } | null>(null);
  const [resizing, setResizing] = useState(false);
  const [menu, setMenu] = useState<Menu | null>(null);
  const menuBox = useRef<HTMLDivElement>(null);
  const options = branches.filter((branch) => branch.toLowerCase().includes(search.trim().toLowerCase()));
  const historyRows = comparison ? [...comparison.commits].reverse().concat(comparison.commonCommit) : page?.commits ?? [];
  const visibleIds = new Set(historyRows.map(({ id }) => id));
  const rows = historyRows.map((commit, index) => ({
    ...commit,
    parents: commit.parents.filter((parent) => visibleIds.has(parent)),
    ref: index === 0 && commit.id === (comparison?.mainOid ?? page?.tip) ? 'origin/main' : undefined,
  }));
  const active = rows.find(({ id }) => id === focused) ?? rows[0];
  const activeId = active?.id;
  const activeChanges = changes?.oid === activeId ? changes : undefined;
  const changed = activeChanges?.files ?? [];
  const currentFileIndex = fileIndex < changed.length ? fileIndex : 0;
  const file = changed[currentFileIndex];
  const filePath = file?.path;
  const activePatch = patch?.oid === activeId && patch?.path === filePath ? patch : undefined;
  const scope = comparison && deriveScope(comparison, selection);
  const blockedMerge = scope && scope.picks.some(({ merge }) => merge);
  const canSelect = new Set(comparison?.commits.map(({ id }) => id));

  useEffect(() => {
    let current = true;
    setPage(null);
    setHistoryError('');
    setChanges(undefined);
    setPatch(undefined);
    source.history(repoPath, null, 0).then((result) => {
      if (current) setPage(result);
    }).catch((error) => {
      if (current) setHistoryError(String(error));
    });
    return () => { current = false; };
  }, [repoPath, revision, source]);

  async function loadOlder() {
    if (!page?.hasMore || loadingOlder) return;
    const prior = page;
    setLoadingOlder(true);
    setHistoryError('');
    try {
      const next = await source.history(repoPath, prior.tip, prior.commits.length);
      setPage((current) => current === prior ? { ...next, commits: [...prior.commits, ...next.commits] } : current);
    } catch (error) {
      setHistoryError(String(error));
    } finally {
      setLoadingOlder(false);
    }
  }

  useEffect(() => {
    if (!activeId) return;
    let current = true;
    source.files(repoPath, activeId).then((files) => {
      if (current) setChanges({ oid: activeId, files });
    }).catch((error) => {
      if (current) setChanges({ oid: activeId, files: [], error: String(error) });
    });
    return () => { current = false; };
  }, [activeId, repoPath, revision, source]);

  useEffect(() => {
    if (!activeId || !filePath) return;
    let current = true;
    source.diff(repoPath, activeId, filePath).then((text) => {
      if (current) setPatch({ oid: activeId, path: filePath, text });
    }).catch((error) => {
      if (current) setPatch({ oid: activeId, path: filePath, text: '', error: String(error) });
    });
    return () => { current = false; };
  }, [activeId, filePath, repoPath, revision, source]);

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
              const date = new Date(row.authoredAt);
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
                  <span className="workspace-commit-meta">
                    {row.author} {Number.isFinite(date.getTime()) && <>· <time dateTime={row.authoredAt} title={exactTime.format(date)}>
                      {timeAgo(date)}
                    </time></>}
                  </span>
                </button>
              </li>;
            })}
          </ul>
        </div>
        {!comparison && historyError && <p className="workspace-empty" role="alert">{historyError}</p>}
        {!comparison && !page && !historyError && <p className="workspace-empty">正在读取提交…</p>}
        {!comparison && page?.hasMore && <button className="button ghost" disabled={loadingOlder} onClick={() => void loadOlder()}>加载更早的提交</button>}
      </div>}
    </aside>
    <header className="workspace-commit-info">
      {active && <>
        <h2>{active.subject}</h2>
        <span>{active.author} · <code title={active.id}>{active.id.slice(0, 8)}</code></span>
      </>}
    </header>
    <aside ref={middlePane} className="workspace-files">
      <div className="workspace-pane-title">{!activeChanges && activeId ? '正在读取文件…' : `${changed.length} 个改动文件`}</div>
      {activeChanges?.error && <p className="workspace-empty" role="alert">{activeChanges.error}</p>}
      <ul>
        {changed.map((change, index) => <li key={change.path} {...contextMenu('file', change.path)}>
          <button type="button" title={change.path} aria-current={index === currentFileIndex ? 'true' : undefined}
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
        {activePatch?.error ? <p className="workspace-empty" role="alert">{activePatch.error}</p>
          : !activePatch ? <p className="workspace-empty">正在读取 diff…</p>
          : activePatch.text ? <pre>{activePatch.text.split('\n').map((line, index) => {
            const style = line.startsWith('@@') ? 'workspace-diff-hunk'
              : line.startsWith('+') && !line.startsWith('+++') ? 'workspace-diff-added'
                : line.startsWith('-') && !line.startsWith('---') ? 'workspace-diff-removed' : 'workspace-diff-context';
            return <span key={index} className={style}>{line || ' '}</span>;
          })}</pre> : <p className="workspace-empty">没有文本差异</p>}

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
          <button type="button" role="menuitem" autoFocus onClick={() => finishMenu(() => onReveal(menu.value))}>Reveal in Finder</button>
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
