import { useMemo, useState, type ReactNode } from 'react';
import { open } from '@tauri-apps/plugin-dialog';
import { api as desktopApi, type CommitSummary, type Comparison, type Plan, type Release, type Repository } from './api';

import RepositoryToolbarPrototype, { sampleRepositories } from './RepositoryToolbarPrototype';
import ReleaseGraphPrototype, { RegressionWarning, type ReleaseScope } from './ReleaseGraphPrototype';
import { prototypeApi, sampleComparison, sampleRepository } from './releasePrototype';

const repoKey = 'git-release:last-repo';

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

function Card({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="card"><div className="card-heading"><h2>{title}</h2>{action}</div>{children}</section>;
}

export default function App({ prototype = false }: { prototype?: boolean }) {
  const api = prototype ? prototypeApi : desktopApi;
  const [repo, setRepo] = useState<Repository | null>(() => prototype ? sampleRepository(sampleRepositories[0]) : null);
  const [recent, setRecent] = useState(() => prototype ? null : localStorage.getItem(repoKey));
  const [previous, setPrevious] = useState(repo?.previous[0] ?? '');
  const [comparison, setComparison] = useState<Comparison | null>(prototype ? sampleComparison : null);
  const [branch, setBranch] = useState(defaultBranch);
  const [mode, setMode] = useState<'full' | 'partial'>('full');
  const [base, setBase] = useState(comparison?.common ?? '');
  const [picks, setPicks] = useState<string[]>([]);
  const [graphSelection, setGraphSelection] = useState<string[]>([]);
  const [graphScope, setGraphScope] = useState<ReleaseScope | null>(null);
  const [acceptedRegression, setAcceptedRegression] = useState(false);
  const [plan, setPlan] = useState<Plan | null>(null);
  const [release, setRelease] = useState<Release | null>(null);
  const [detail, setDetail] = useState<{ subject: string; patch: string } | null>(null);
  const [showDiff, setShowDiff] = useState(false);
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
    setPlan(null);
    setPicks([]);
    setBase(next?.common ?? '');
    setShowDiff(false);
    setDetail(null);
  }

  async function load(path: string, refresh = false) {
    const data = await api.open(path, refresh);
    setRepo(data);
    if (!prototype) {
      localStorage.setItem(repoKey, data.path);
      setRecent(data.path);
    }
    setRelease(data.release);
    if (data.release) setBranch(data.release.branch);
    const nextPrevious = data.path === repo?.path && data.previous.includes(previous)
      ? previous : data.previous[0] ?? '';
    setPrevious(nextPrevious);
    resetComparison(null);
    if (nextPrevious) resetComparison(await api.compare(data.path, nextPrevious));
  }

  function selectRepo() {
    return run('正在打开仓库', async () => {
      const path = await open({ directory: true, multiple: false, title: '选择本地 Git 仓库' });
      if (typeof path === 'string') await load(path);
    });
  }

  function choosePrevious(next: string) {
    if (!repo) return;
    setPrevious(next);
    resetComparison(null);
    void run('正在对比提交', async () => resetComparison(await api.compare(repo.path, next)));
  }

  function togglePick(id: string) {
    setPlan(null);
    setPicks((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  async function updateRelease(action: () => Promise<Release>) {
    if (!repo) return;
    try {
      const next = await action();
      setRelease(next.status === 'aborted' ? null : next);
      setGraphScope(null);
      setPlan(null);
    } catch (cause) {
      await api.recover(repo.path).then(setRelease).catch(() => undefined);
      throw cause;
    }
  }

  async function copyBranch(value: string) {
    const field = document.createElement('textarea');
    field.value = value;
    field.setAttribute('readonly', '');
    field.style.position = 'fixed';
    field.style.opacity = '0';
    document.body.appendChild(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    if (!copied) throw new Error('复制失败，请选中分支名手动复制。');
    setNotice('已复制分支名');
  }

  const active = release && release.status !== 'pushed';
  const steps = prototype ? ['选择发布范围', '创建与推送'] : ['对比提交', '确认发布范围', '创建与推送'];
  const step = release || graphScope ? steps.length : !prototype && comparison ? 2 : 1;
  const included = useMemo(() => {
    const parents = new Map(comparison?.commits.map((item) => [item.id, item.parents]));
    const reachable = new Set<string>();
    const queue = [base];
    while (queue.length) {
      const oid = queue.pop()!;
      if (!reachable.has(oid)) {
        reachable.add(oid);
        queue.push(...(parents.get(oid) ?? []));
      }
    }
    return reachable;
  }, [base, comparison]);
  const outcomes = useMemo(() => {
    const byShortId = new Map<string, string>();
    for (const line of comparison?.rangeDiff.split('\n') ?? []) {
      const entry = /^\s*(?:\d+|-)\:\s+\S+\s+([=!>])\s+\d+\:\s+([0-9a-f]+)/.exec(line);
      if (entry) byShortId.set(entry[2], { '=': '与上期相同', '!': '补丁变化', '>': '新增' }[entry[1]]!);
    }
    const byId = new Map<string, string>();
    for (const commit of comparison?.commits ?? []) {
      for (const [shortId, label] of byShortId) {
        if (commit.id.startsWith(shortId)) byId.set(commit.id, label);
      }
    }
    return byId;
  }, [comparison]);
  const repoName = repo?.path.split(/[/\\]/).filter(Boolean).at(-1);

  return (
    <div className="shell">
      {prototype ? <RepositoryToolbarPrototype
        current={repo?.path ?? ''}
        busy={!!busy}
        switchTo={(path) => void run('正在打开仓库', () => load(path))}
        fetchOrigin={() => { if (repo) void run('正在刷新 origin', () => load(repo.path, true)); }}
      /> : <header className="topbar">
        <div className="brand"><span className="mark" aria-hidden="true">↗</span><span>Git Release</span></div>
        <div className="top-actions">
          {repoName && <span className="repo-chip" title={repo?.path}>{repoName}</span>}
          {repo && <button className="button ghost" disabled={!!busy} onClick={() => void run('正在刷新 origin', () => load(repo.path, true))}>刷新远端</button>}
          {repo && <button className="button secondary" disabled={!!busy} onClick={() => void selectRepo()}>切换仓库</button>}
        </div>
      </header>}
      <main>
        {!prototype && <section className="hero">
          <div><h1>准备发版</h1><p>从主分支挑选提交，创建并推送本次发版分支。</p></div>
          {repo && <span className="main-ref"><span aria-hidden="true" />origin/main</span>}
        </section>}
        <nav aria-label="发版进度" className={prototype ? 'steps steps-two' : 'steps'}>
          {steps.map((name, index) =>
            <div key={name} className={step === index + 1 ? 'current' : step > index + 1 ? 'done' : ''} aria-current={step === index + 1 ? 'step' : undefined}>
              <span className="step-index">{step > index + 1 ? '✓' : index + 1}</span>{name}
            </div>,
          )}
        </nav>
        <div className="feedback" aria-live="polite">
          {busy && <p className="notice"><span className="spinner" />{busy}…</p>}
          {notice && <p className="notice success">{notice}</p>}
          {error && <div className="notice error" role="alert"><span>{error}</span><button className="text-button" onClick={() => setError('')}>关闭</button></div>}
        </div>

        {!repo && <section className="card empty">
          <span className="empty-icon" aria-hidden="true">⑂</span>
          <h2>打开本地 Git 仓库</h2>
          <p>选择包含 <code>origin/main</code> 和历史发版分支的仓库。</p>
          <div className="actions">
            <button className="button primary" disabled={!!busy} onClick={() => void selectRepo()}>选择仓库 <span aria-hidden="true">↗</span></button>
            {recent && <button className="button secondary" title={recent} disabled={!!busy} onClick={() => void run('正在打开仓库', () => load(recent))}>打开最近仓库</button>}
          </div>
        </section>}

        {repo && release?.status === 'pushed' && <Card title="推送成功" action={<button className="button secondary" onClick={() => {
          setRelease(null); setGraphSelection([]); setGraphScope(null); setPlan(null); setBranch(defaultBranch()); setMode('full'); setPicks([]); setBase(comparison?.common ?? '');
        }}>开始新发版</button>}>
          <div className="pushed">
            <span className="ok-icon" aria-hidden="true">✓</span>
            <div><p>分支已推送到 origin，可在 Jenkins 中选择该分支。</p><code>{release.branch}</code></div>
            <button className="button primary" onClick={() => void run('正在复制', () => copyBranch(release.branch))}>复制分支名</button>
          </div>
        </Card>}

        {repo && active && <Card title={release.status === 'conflict' ? '处理 cherry-pick' : '检查发版分支'}>
          <div className="release-summary"><code>{release.branch}</code><p className="muted small">{release.commits.length} 条提交</p></div>
          {release.diagnostic && <pre className="diagnostic">{release.diagnostic}</pre>}
          {release.status === 'conflict' && !release.can_skip && <>
            <p>打开工作目录，在编辑器中解决冲突。完成后点击「继续 cherry-pick」。</p>
            <ul className="files">{release.conflicts.map((file) => <li key={file}><code>{file}</code></li>)}</ul>
          </>}
          {release.can_skip && <p>当前提交应用后没有改动。可跳过它并继续处理后续提交。</p>}
          <CommitList rows={release.commits} />
          <div className="actions group">
            <button className="button secondary" disabled={!!busy} onClick={() => void run('正在打开工作目录', () => api.openWorktree(repo.path))}>打开工作目录</button>
            <button className="button secondary" disabled={!!busy} onClick={() => setConfirmAbort(true)}>中止发版</button>
            {release.status === 'conflict' && !release.can_skip && <button className="button primary" disabled={!!busy} onClick={() => setConfirmContinue(true)}>继续 cherry-pick</button>}
            {release.can_skip && <button className="button primary" disabled={!!busy} onClick={() => void run('正在跳过空提交', () => updateRelease(() => api.skip(repo.path)))}>跳过空提交</button>}
            {(release.status === 'ready' || release.status === 'pushing') && <button className="button primary" disabled={!!busy} onClick={() => void run('正在推送分支', () => updateRelease(() => api.push(repo.path)))}>推送到 origin <span aria-hidden="true">↗</span></button>}
          </div>
        </Card>}

        {repo && !release && !graphScope && <>
          <Card title="对比上次发版" action={comparison && <button className="text-button" onClick={() => setShowDiff(!showDiff)}>{showDiff ? '收起对比' : '查看 range-diff'}</button>}>
            {repo.previous.length ? <div className="compare-controls">
              <label>上次发版<select disabled={!!busy} value={previous} onChange={(event) => choosePrevious(event.target.value)}>{repo.previous.map((ref) => <option key={ref}>{ref}</option>)}</select></label>
              <span className="compare-arrow" aria-hidden="true">→</span>
              <div className="target"><span>目标分支</span><code>origin/main</code></div>
              {comparison && <span className="count">{comparison.commits.length} 条提交</span>}
            </div> : <p className="muted">本地尚无远端 release 分支记录。点击「刷新远端」获取 origin 最新引用。</p>}
            {comparison && showDiff && <pre className="patch">{comparison.rangeDiff || '没有补丁差异'}</pre>}
          </Card>

          {comparison && prototype && <Card title="选择发布范围">
            <ReleaseGraphPrototype comparison={comparison} previous={previous} selection={graphSelection}
              setSelection={setGraphSelection} busy={!!busy}
              showDetails={(commit) => void run('正在读取提交', async () => setDetail({ subject: commit.subject, patch: await api.detail(repo.path, commit.id) }))}
              onNext={(scope) => { setAcceptedRegression(false); setGraphScope(scope); }} />
          </Card>}
          {comparison && !prototype && <Card title="选择发布范围">
            <div className="scope">
              <div className="segmented" aria-label="发布模式">
                <button disabled={!!busy} aria-pressed={mode === 'full'} onClick={() => { setMode('full'); setPlan(null); }}>全量发布</button>
                <button disabled={!!busy} aria-pressed={mode === 'partial'} onClick={() => { setMode('partial'); setPlan(null); }}>部分发布</button>
              </div>
              <label className="branch-label">新发版分支<input disabled={!!busy} value={branch} onChange={(event) => { setBranch(event.target.value); setPlan(null); }} /></label>
            </div>
            {mode === 'partial' && <label className="base-label">基准提交<select disabled={!!busy} value={base} onChange={(event) => { setBase(event.target.value); setPicks([]); setPlan(null); }}>
              <option value={comparison.common}>{comparison.common.slice(0, 8)} · 共同祖先</option>
              {comparison.commits.filter((item) => comparison.baselines.includes(item.id)).map((item) => <option key={item.id} value={item.id}>{item.id.slice(0, 8)} · {item.subject}</option>)}
            </select></label>}
            {comparison.commits.length > 0 ? <div className="history">
              <div className="history-caption">{mode === 'partial' ? '勾选基准尚未包含的提交' : '主线提交'}<span>依提交依赖排序</span></div>
              {comparison.commits.map((item) => <div className="history-row" key={item.id}>
                {mode === 'partial' && <input type="checkbox" aria-label={`选中 ${item.subject}`} disabled={!!busy || included.has(item.id) || item.merge} checked={picks.includes(item.id)} onChange={() => togglePick(item.id)} />}
                <code>{item.id.slice(0, 8)}</code>
                <button className="subject" disabled={!!busy} title={item.subject} onClick={() => void run('正在读取提交', async () => setDetail({ subject: item.subject, patch: await api.detail(repo.path, item.id) }))}>{item.subject}</button>
                {mode === 'partial' && included.has(item.id) && <span className="chip">基准包含</span>}
                {item.merge ? <span className="chip" title="可随基准带入">合并</span> :
                  outcomes.has(item.id) && <span className="chip">{outcomes.get(item.id)}</span>}
                <span className="muted author">{item.author}</span>
              </div>)}
            </div> : <p className="muted">当前主线没有新增提交。</p>}
            <div className="actions group">
              {mode === 'partial' && <span className="muted small">已勾选 {picks.length} 条</span>}
              <button className="button primary" disabled={!!busy || !branch.trim()} onClick={() => void run('正在计算发布预览', async () => {
                setPlan(await api.preview(repo.path, {
                  previous: comparison.previousOid, main: comparison.mainOid, branch: branch.trim(),
                  mode: mode === 'full' ? { kind: 'full' } : { kind: 'partial', base, picks },
                }));
              })}>预览发版 <span aria-hidden="true">→</span></button>
            </div>
          </Card>}
        </>}
        {repo && comparison && graphScope && !release && <Card title="创建与推送">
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
          <div className="actions group">
            <button className="button secondary" disabled={!!busy} onClick={() => setGraphScope(null)}>返回选择发布范围</button>
            <button className="button primary" disabled={!!busy || !branch.trim() || (graphScope.missing.length > 0 && !acceptedRegression)}
              onClick={() => void run('正在创建发版分支', () => updateRelease(async () => {
                const plan = await api.preview(repo.path, {
                  previous: comparison.previousOid, main: comparison.mainOid, branch: branch.trim(), mode: graphScope.mode,
                });
                return api.create(repo.path, plan.request);
              }))}>创建发版分支</button>
          </div>
        </Card>}
      </main>

      {plan && repo && !release && <div className="overlay">
        <section className="dialog" role="dialog" aria-modal="true" aria-labelledby="preview-title">
          <div className="card-heading"><h2 id="preview-title">确认创建分支</h2><button className="text-button" disabled={!!busy} onClick={() => setPlan(null)}>返回</button></div>
          <p><code>{plan.request.branch}</code> · 基准 <code>{plan.base.slice(0, 8)}</code></p>
          <h3>基准包含的待发布提交</h3><CommitList rows={plan.included} />
          <h3>按顺序 cherry-pick</h3><CommitList rows={plan.picks.map((id) => comparison?.commits.find((item) => item.id === id) ?? { id, subject: id })} />
          {error && <p className="notice error" role="alert">{error}</p>}
          <div className="actions group"><button className="button primary" disabled={!!busy} onClick={() => void run('正在创建发版分支', () => updateRelease(() => api.create(repo.path, plan.request)))}>{busy || '创建发版分支'}</button></div>
        </section>
      </div>}

      {detail && <div className="overlay">
        <section className="dialog detail" role="dialog" aria-modal="true" aria-labelledby="detail-title">
          <div className="card-heading"><h2 id="detail-title">{detail.subject}</h2><button className="text-button" onClick={() => setDetail(null)}>关闭</button></div>
          <pre className="patch">{detail.patch}</pre>
        </section>
      </div>}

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
