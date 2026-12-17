import { invoke } from '@tauri-apps/api/core';

export type CommitSummary = { id: string; subject: string };
export type Commit = CommitSummary & { author: string; authoredAt: string; merge: boolean; parents: string[] };
export type HistoryPage = { tip: string; commits: Commit[]; hasMore: boolean };
export type ChangedFile = { path: string; status: 'added' | 'deleted' | 'modified' };
export type Release = {
  branch: string;
  status: 'creating' | 'ready' | 'conflict' | 'pushing' | 'pushed' | 'aborted';
  worktree: string;
  conflicts: string[];
  can_skip: boolean;
  commits: CommitSummary[];
  diagnostic: string | null;
};
export type Repository = { path: string; previous: string[]; release: Release | null };
export type PreviousPatch = CommitSummary & { parents: string[]; equivalent: string | null };
export type Comparison = {
  previousOid: string;
  mainOid: string;
  common: string;
  commonCommit: Commit;
  commits: Commit[];
  baselines: string[];
  rangeDiff: string;
  previousPatches: PreviousPatch[];
};
export type Request = {
  previous: string;
  main: string;
  branch: string;
  mode: { kind: 'full' } | { kind: 'partial'; base: string; picks: string[] };
};
export type Plan = { request: Request; base: string; picks: string[]; included: Commit[] };

export const api = {
  open: (repo: string, refresh: boolean) => invoke<Repository>('open_repository', { repo, refresh }),
  compare: (repo: string, previous: string) => invoke<Comparison>('compare_release', { repo, previous }),
  history: (repo: string, tip: string | null, offset: number) => invoke<HistoryPage>('commit_history', { repo, tip, offset }),
  files: (repo: string, oid: string) => invoke<ChangedFile[]>('commit_files', { repo, oid }),
  diff: (repo: string, oid: string, file: string) => invoke<string>('file_diff', { repo, oid, file }),
  revealFile: (repo: string, file: string) => invoke<void>('open_repository_location', { repo, terminal: false, file }),
  preview: (repo: string, request: Request) => invoke<Plan>('preview_release', { repo, request }),
  create: (repo: string, request: Request) => invoke<Release>('create_release', { repo, request }),
  recover: (repo: string) => invoke<Release | null>('release_status', { repo }),
  resolve: (repo: string, proceed: boolean) => invoke<Release>('resolve_release', { repo, proceed }),
  push: (repo: string) => invoke<Release>('push_release', { repo }),
  acknowledgePush: (repo: string, branch: string) => invoke<void>('acknowledge_release_push', { repo, branch }),
  skip: (repo: string) => invoke<Release>('skip_pick', { repo }),
  openWorktree: (repo: string) => invoke<void>('open_worktree', { repo }),
};
