import { useState, type CSSProperties, type ReactNode } from 'react';
import { api as desktopApi, type CommitSummary, type Comparison, type Release, type Repository } from './api';

import RepositoryToolbarPrototype, { sampleRepositories } from './RepositoryToolbarPrototype';
import { RegressionWarning, type ReleaseScope } from './ReleaseGraphPrototype';
import ReleaseWorkspace from './ReleaseWorkspace';
import { prototypeApi, sampleRepository } from './releasePrototype';

function defaultBranch() {
  const now = new Date();
  const date = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((part) => String(part).padStart(2, '0')).join('');
  return `release/${date}`;
}

function CommitList({ rows }: { rows: CommitSummary[] }) {
  if (!rows.length) return <p className="muted small">没有提交</p>;
  return <ul className="commit-list">{rows.map((row) =>
    <li key={row.id}><code>{row.id.slice(0, 8)}</code><span>{row.subject}</span></li>,
  )}</ul>;
}

function ReleasePage({ title, actions, children }: { title: string; actions: ReactNode; children: ReactNode }) {
  return <section className="release-page" aria-labelledby="release-page-title">
    <div className="release-page-content">
      <h2 id="release-page-title">{title}</h2>
      {children}
    </div>
    <footer className="release-page-footer actions">{actions}</footer>
  </section>;
}

export default function App({ prototype = false }: { prototype?: boolean }) {
  const api = prototype ? prototypeApi : desktopApi;
  const [repo, setRepo] = useState<Repository | null>(() => prototype ? sampleRepository(sampleRepositories[0]) : null);
  const [previous, setPrevious] = useState('');
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [branch, setBranch] = useState(defaultBranch);
  const [graphSelection, setGraphSelection] = useState<string[]>([]);
  const [workspaceWidths, setWorkspaceWidths] = useState<{ left: number; middle: number }>();
  const [graphScope, setGraphScope] = useState<ReleaseScope | null>(null);
  const [acceptedRegression, setAcceptedRegression] = useState(false);
  const [release, setRelease] = useState<Release | null>(null);
  const [historyRevision, setHistoryRevision] = useState(0);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmAbort, setConfirmAbort] = useState(false);
  const [confirmContinue, setConfirmContinue] = useState(false);

  async function run(label: string, task: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setError('');
    setNotice('');
    try {
      await task();
    } catch (cause) {
      setError(String(cause));
    } finally {
      setBusy('');
    }
  }

  function resetComparison(next: Comparison | null) {
    setComparison(next);
    setGraphSelection([]);
    setGraphScope(null);
    setAcceptedRegression(false);
  }

  async function load(path: string, refresh = false) {
    const data = await api.open(path, refresh);
    setRepo(data);
    setHistoryRevision((revision) => revision + 1);
    setRelease(data.release);
    if (data.path !== repo?.path) setBranch(data.release?.branch ?? defaultBranch());
    const nextPrevious = data.path === repo?.path && data.previous.includes(previous)
      ? previous : '';
    setPrevious(nextPrevious);
    resetComparison(null);
    if (nextPrevious) {
      try {
        resetComparison(await api.compare(data.path, nextPrevious));
      } catch (cause) {
        setError(String(cause));
      }
    }
    return data.path;
  }

  function choosePrevious(next: string) {
    if (!repo) return;
    setPrevious(next);
    resetComparison(null);
    if (next) void run('正在对比提交', async () => resetComparison(await api.compare(repo.path, next)));
  }

  async function updateRelease(action: () => Promise<Release>) {
    if (!repo) return;
    try {
      const next = await action();
      setRelease(next.status === 'aborted' ? null : next);
      setGraphScope(null);
    } catch (cause) {
      await api.recover(repo.path).then(setRelease).catch(() => undefined);
      throw cause;
    }
  }

  function copyText(value: string) {
    const active = document.activeElement;
    const field = document.createElement('textarea');
    field.value = value;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.appendChild(field);
    field.select();
    try {
      if (!document.execCommand('copy')) setError('复制失败。');
    } catch {
      setError('复制失败。');
    } finally {
      field.remove();
      if (active instanceof HTMLElement) active.focus();
    }
  }

  const active = release && release.status !== 'pushed';
  const showWorkspace = !!repo && !release && !graphScope;
  const showReleasePage = !!repo && (!!release || !!graphScope);
  const workspaceStyle = workspaceWidths && {
    '--workspace-left-size': `${workspaceWidths.left}px`,
    '--workspace-middle-size': `${workspaceWidths.middle}px`,
  } as CSSProperties;

  function removeCurrent(path: string) {
    if (repo?.path !== path) return;
    setRepo(null);
    setPrevious('');
    setRelease(null);
    resetComparison(null);
  }

  return (
    <div className={`shell${repo ? ' shell-aligned-toolbar' : ''}${showReleasePage ? ' shell-release-page' : ''}`}
      style={repo ? workspaceStyle : undefined}>
      <RepositoryToolbarPrototype
        prototype={prototype}
        current={repo?.path ?? ''}
        busy={!!busy}
        switchTo={(path) => load(path)}
        removeCurrent={removeCurrent}
        fetchOrigin={async () => { if (repo) await load(repo.path, true); }}
      />
      <main className={showWorkspace ? 'workspace-prototype-main' : showReleasePage ? 'release-page-main' : undefined}>
        <div className="feedback" aria-live="polite">
          {busy && <p className="notice"><span className="spinner" />{busy}…</p>}
          {notice && <p className="notice success">{notice}</p>}
          {error && <div className="notice error" role="alert"><span>{error}</span><button className="text-button" onClick={() => setError('')}>关闭</button></div>}
        </div>

        {!repo && <section className="card empty">
          <h2>打开本地 Git 仓库</h2>
          <p>从顶部的 Current repository 选择仓库，或通过 Add 添加。</p>
        </section>}

        {repo && release?.status === 'pushed' && <ReleasePage title="推送成功" actions={<>
          <button className="button secondary" disabled={!!busy} onClick={() => void run('正在开始新发版', async () => {
            await api.acknowledgePush(repo.path, release.branch);
            setRelease(null); setGraphSelection([]); setGraphScope(null); setBranch(defaultBranch());
          })}>开始新发版</button>
          <button className="button primary" onClick={() => copyText(release.branch)}>复制分支名</button>
        </>}>
          <p>分支已推送到 origin，可在 Jenkins 中选择该分支。</p>
          <p className="release-page-branch"><code>{release.branch}</code></p>
          {release.diagnostic && <pre className="diagnostic" role="status">{release.diagnostic}</pre>}
        </ReleasePage>}

        {repo && active && <ReleasePage title={release.status === 'conflict' ? '处理 cherry-pick' : '检查发版分支'} actions={<>
          <button className="button secondary" disabled={!!busy} onClick={() => void run('正在打开工作目录', () => api.openWorktree(repo.path))}>打开工作目录</button>
          <button className="button secondary" disabled={!!busy} onClick={() => setConfirmAbort(true)}>中止发版</button>
          {release.status === 'conflict' && !release.can_skip && <button className="button primary" disabled={!!busy} onClick={() => setConfirmContinue(true)}>继续 cherry-pick</button>}
          {release.can_skip && <button className="button primary" disabled={!!busy} onClick={() => void run('正在跳过空提交', () => updateRelease(() => api.skip(repo.path)))}>跳过空提交</button>}
          {(release.status === 'ready' || release.status === 'pushing') && <button className="button primary" disabled={!!busy} onClick={() => void run('正在推送分支', () => updateRelease(() => api.push(repo.path)))}>推送到 origin <span aria-hidden="true">↗</span></button>}
        </>}>
          <div className="release-summary"><code>{release.branch}</code><p className="muted small">{release.commits.length} 条提交</p></div>
          {release.diagnostic && <pre className="diagnostic">{release.diagnostic}</pre>}
          {release.status === 'conflict' && !release.can_skip && <>
            <p>打开工作目录，在编辑器中解决冲突。完成后点击「继续 cherry-pick」。</p>
            <ul className="files">{release.conflicts.map((file) => <li key={file}><code>{file}</code></li>)}</ul>
          </>}
          {release.can_skip && <p>当前提交应用后没有改动。可跳过它并继续处理后续提交。</p>}
          <CommitList rows={release.commits} />
        </ReleasePage>}

        {repo && showWorkspace && <ReleaseWorkspace key={repo.path}
          branches={repo.previous} previous={previous} comparison={comparison}
          choosePrevious={choosePrevious} selection={graphSelection} setSelection={setGraphSelection} busy={!!busy}
          setWidths={setWorkspaceWidths}
          repoPath={repo.path} revision={historyRevision} source={api}
          onCopy={copyText}
          onReveal={(file) => {
            if (prototype) setNotice(`Finder 定位预览 · ${repo.path}/${file}`);
            else void run('正在打开文件位置', () => api.revealFile(repo.path, file));
          }}
          onNext={(scope) => { setAcceptedRegression(false); setGraphScope(scope); }}
        />}

        {repo && comparison && graphScope && !release && <ReleasePage title="创建与推送" actions={<>
            <button className="button secondary" disabled={!!busy} onClick={() => setGraphScope(null)}>返回选择发布范围</button>
            <button className="button primary" disabled={!!busy || !branch.trim() || (graphScope.missing.length > 0 && !acceptedRegression)}
              onClick={() => void run('正在创建发版分支', () => updateRelease(async () => {
                const plan = await api.preview(repo.path, {
                  previous: comparison.previousOid, main: comparison.mainOid, branch: branch.trim(), mode: graphScope.mode,
                });
                return api.create(repo.path, plan.request);
              }))}>创建发版分支</button>
        </>}>
          <label className="branch-label">新发版分支<input disabled={!!busy} value={branch} onChange={(event) => setBranch(event.target.value)} /></label>
          <h3>{graphScope.mode.kind === 'full' ? '全量发布' : '部分发布'} · 基准 <code>{graphScope.base.slice(0, 8)}</code></h3>
          <CommitList rows={graphScope.included} />
          {graphScope.picks.length > 0 && <>
            <h3>按顺序 cherry-pick</h3>
            <CommitList rows={graphScope.picks} />
          </>}
          {graphScope.missing.length > 0 && <>
            <RegressionWarning entries={graphScope.missing} />
            <label className="prototype-confirm-regression">
              <input type="checkbox" checked={acceptedRegression} onChange={(event) => setAcceptedRegression(event.target.checked)} />
              我已确认这些上次发布的变更可能回退
            </label>
          </>}
        </ReleasePage>}
      </main>

      {(confirmAbort || confirmContinue) && repo && release && <div className="overlay">
        <section className="dialog" role="alertdialog" aria-modal="true" aria-labelledby="action-title">
          <h2 id="action-title">{confirmAbort ? '中止本次发版？' : '冲突文件已解决？'}</h2>
          <p>{confirmAbort ? '本次发版创建的本地分支和工作目录将被移除。' : '继续时会暂存冲突文件，并尝试完成当前 cherry-pick。'}</p>
          <div className="actions group">
            <button className="button secondary" onClick={() => { setConfirmAbort(false); setConfirmContinue(false); }}>返回</button>
            <button className="button primary" onClick={() => {
              const proceed = confirmContinue;
              setConfirmAbort(false); setConfirmContinue(false);
              void run(proceed ? '正在继续 cherry-pick' : '正在中止发版', () => updateRelease(() => api.resolve(repo.path, proceed)));
            }}>{confirmAbort ? '确认中止' : '继续'}</button>
          </div>
        </section>
      </div>}
    </div>
  );
}
