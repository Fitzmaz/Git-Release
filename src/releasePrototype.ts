import type { api, Commit, Comparison, Release } from './api';

const common = '1000000000000000000000000000000000000000';
const previous = 'release/20261208';
const subjects = ['Update shipping rules', 'Draft next workflow', 'Normalize webhook status', 'Add deployment metrics'];
const commits = subjects.reduce<Commit[]>((items, subject, index) => [
  ...items,
  { id: `${index + 2}${'0'.repeat(39)}`, subject, author: 'Demo', merge: false, parents: [items.at(-1)?.id ?? common] },
], []);
const priorPatch = { id: 'a'.repeat(40), subject: commits[0].subject, parents: [common], equivalent: commits[0].id };
const hotfix = { id: 'b'.repeat(40), subject: 'Keep legacy deployment fallback', parents: [priorPatch.id], equivalent: null };

export const sampleComparison: Comparison = {
  previousOid: priorPatch.id,
  previousPatches: [priorPatch],
  mainOid: commits.at(-1)!.id,
  common,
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
      const older = '8'.padEnd(40, '0');
      const metadata: Commit = { id: common, subject: 'Update version metadata', parents: [older], author: 'Demo', merge: false };
      return { ...sampleComparison, common: older, previousOid: older, previousPatches: [],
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
  async detail(_repo, id) { return `commit ${id}\n\n    ${commits.find((item) => item.id === id)?.subject}\n`; },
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
  async skip(repo) { return releases.get(repo)!; },
  async openWorktree() {},
};
