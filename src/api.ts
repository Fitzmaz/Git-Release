import { invoke } from '@tauri-apps/api/core';

export type CommitSummary = { id: string; subject: string };
export type Commit = CommitSummary & { author: string; merge: boolean; parents: string[] };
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
  detail: (repo: string, oid: string) => invoke<string>('commit_detail', { repo, oid }),
  preview: (repo: string, request: Request) => invoke<Plan>('preview_release', { repo, request }),
  create: (repo: string, request: Request) => invoke<Release>('create_release', { repo, request }),
  recover: (repo: string) => invoke<Release | null>('release_status', { repo }),
  resolve: (repo: string, proceed: boolean) => invoke<Release>('resolve_release', { repo, proceed }),
  push: (repo: string) => invoke<Release>('push_release', { repo }),
  skip: (repo: string) => invoke<Release>('skip_pick', { repo }),
  openWorktree: (repo: string) => invoke<void>('open_worktree', { repo }),
};
