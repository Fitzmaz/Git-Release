import type { api, Commit, Comparison, Release } from './api';

const common = '1000000000000000000000000000000000000000';
const previous = 'release/20261208';
const subjects = ['Update shipping rules', 'Draft next workflow', 'Normalize webhook status', 'Add deployment metrics'];
const sampleTime = Date.now();
const daysAgo = (days: number) => new Date(sampleTime - days * 86_400_000).toISOString();
const commits = subjects.reduce<Commit[]>((items, subject, index) => [
  ...items,
  { id: `${index + 2}${'0'.repeat(39)}`, subject, author: ['foo', 'Mia', 'Lin', 'foo'][index], authoredAt: daysAgo([19, 13, 6, 1][index]), merge: false, parents: [items.at(-1)?.id ?? common] },
], []);
const oldest = '9'.padEnd(40, '0');
const earlier = '8'.padEnd(40, '0');
const older: Commit[] = [
  { id: oldest, subject: 'Initialize release configuration', author: 'Mia', authoredAt: daysAgo(63), merge: false, parents: [] },
  { id: earlier, subject: 'Add health check endpoint', author: 'foo', authoredAt: daysAgo(49), merge: false, parents: [oldest] },
  { id: common, subject: 'Update version metadata', author: 'Lin', authoredAt: daysAgo(34), merge: false, parents: [earlier] },
];
const sampleHistory = [...older, ...commits].reverse();
const files = [
  { path: 'src/release/config.ts', key: 'config', status: 'modified' },
  { path: 'docs/releases/2026/december/release-notes.md', key: 'notes', status: 'added' },
  { path: 'src/release/legacy-verification.ts', key: 'verify', status: 'deleted' },
  { path: 'tests/release.test.ts', key: 'tests', status: 'modified' },
  { path: 'src/server/webhooks.ts', key: 'webhooks', status: 'modified' },
  { path: 'src/metrics/deploy.ts', key: 'metrics', status: 'added' },
  { path: 'README.md', key: 'readme', status: 'modified' },
] as const;

function demoFiles(id: string) {
  const index = [...sampleHistory].reverse().findIndex((commit) => commit.id === id);
  return [0, 2, 3].map((offset) => files[(index + offset + files.length) % files.length]);
}

const priorPatch = { id: 'a'.repeat(40), subject: commits[0].subject, parents: [common], equivalent: commits[0].id };
const hotfix = { id: 'b'.repeat(40), subject: 'Keep legacy deployment fallback', parents: [priorPatch.id], equivalent: null };

export const sampleComparison: Comparison = {
  previousOid: priorPatch.id,
  previousPatches: [priorPatch],
  mainOid: commits.at(-1)!.id,
  common,
  commonCommit: older[2],
  commits,
  baselines: commits.map(({ id }) => id),
  rangeDiff: [
    `1: ${priorPatch.id.slice(0, 8)} = 1: ${commits[0].id.slice(0, 8)} ${priorPatch.subject}`,
    ...commits.slice(1).map(({ id, subject }, index) => `-: ------- > ${index + 2}: ${id.slice(0, 8)} ${subject}`),
  ].join('\n'),
};
export const sampleRepository = (path: string) => ({ path, previous: [previous, 'release/20261201'], release: null });
const releases = new Map<string, Release>();

export const prototypeApi: typeof api = {
  async open(repo, refresh) {
    if (refresh) await new Promise<void>((done) => setTimeout(done, 350));
    return { ...sampleRepository(repo), release: releases.get(repo) ?? null };
  },
  async compare(repo, branch) {
    if (branch === 'release/20261201') {
      const metadata = older[2];
      return { ...sampleComparison, common: earlier, commonCommit: older[1], previousOid: earlier, previousPatches: [],
        commits: [metadata, ...commits], baselines: [metadata.id, ...sampleComparison.baselines] };
    }
    if (!/deploy-tools[/\\]?$/.test(repo)) return sampleComparison;
    return {
      ...sampleComparison,
      previousOid: hotfix.id,
      previousPatches: [priorPatch, hotfix],
      rangeDiff: `${sampleComparison.rangeDiff}\n2: ${hotfix.id.slice(0, 8)} < -: ------- ${hotfix.subject}`,
    };
  },
  async history() { return { tip: sampleComparison.mainOid, commits: sampleHistory, hasMore: false }; },
  async files(_repo, id) { return demoFiles(id); },
  async diff(_repo, id, path) {
    const file = demoFiles(id).find((item) => item.path === path);
    if (!file) return '';
    return [
      file.status === 'added' ? '@@ -0,0 +1 @@' : file.status === 'deleted' ? '@@ -1 +0,0 @@' : '@@ -1 +1 @@',
      ...(file.status !== 'added' ? [`- ${file.key}: "previous"`] : []),
      ...(file.status !== 'deleted' ? [`+ ${file.key}: "updated"`] : []),
    ].join('\n');
  },
  async revealFile() {},
  async preview(_repo, request) {
    const base = request.mode.kind === 'full' ? request.main : request.mode.base;
    return { request, base, picks: request.mode.kind === 'partial' ? request.mode.picks : [], included: commits.slice(0, commits.findIndex((item) => item.id === base) + 1) };
  },
  async create(repo, request) {
    const plan = await prototypeApi.preview(repo, request);
    const release: Release = {
      branch: request.branch,
      status: 'ready',
      worktree: `${repo}/release-worktree`,
      conflicts: [],
      can_skip: false,
      commits: commits.filter((item) => plan.included.includes(item) || plan.picks.includes(item.id)),
      diagnostic: null,
    };
    releases.set(repo, release);
    return release;
  },
  async recover(repo) { return releases.get(repo) ?? null; },
  async resolve(repo, proceed) {
    const release = releases.get(repo)!;
    if (!proceed) releases.delete(repo);
    return { ...release, status: proceed ? 'ready' : 'aborted' };
  },
  async push(repo) {
    const release: Release = { ...releases.get(repo)!, status: 'pushed' };
    releases.set(repo, release);
    return release;
  },
  async acknowledgePush(repo, branch) {
    const release = releases.get(repo);
    if (!release) return;
    if (release.status !== 'pushed' || release.branch !== branch) throw new Error('当前发版记录已变化，请重新打开仓库。');
    releases.delete(repo);
  },
  async skip(repo) { return releases.get(repo)!; },
  async openWorktree() {},
};
