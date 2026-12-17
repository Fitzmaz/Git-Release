use git_release::git::{compare, create, plan, push, recover, resolve, status, Mode, Request};
use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
    sync::atomic::{AtomicU64, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

static NEXT_FIXTURE: AtomicU64 = AtomicU64::new(0);

struct Fixture {
    root: PathBuf,
    repo: PathBuf,
    remote: PathBuf,
    base: String,
}

fn git(path: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .args(args)
        .current_dir(path)
        .output()
        .unwrap();
    assert!(
        output.status.success(),
        "{args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8(output.stdout).unwrap().trim().to_owned()
}

impl Fixture {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!(
            "gitrelease-test-{}-{}-{}",
            std::process::id(),
            SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos(),
            NEXT_FIXTURE.fetch_add(1, Ordering::Relaxed)
        ));
        let repo = root.join("repo");
        let remote = root.join("remote.git");
        fs::create_dir_all(&repo).unwrap();
        fs::create_dir_all(&remote).unwrap();
        git(&remote, &["init", "--bare"]);
        git(&repo, &["init", "-b", "main"]);
        git(&repo, &["config", "user.name", "Release Test"]);
        git(&repo, &["config", "user.email", "test@example.invalid"]);
        git(&repo, &["config", "commit.gpgsign", "false"]);
        fs::write(repo.join("same.txt"), "base\n").unwrap();
        git(&repo, &["add", "."]);
        git(&repo, &["commit", "-m", "base"]);
        let base = git(&repo, &["rev-parse", "HEAD"]);
        git(&repo, &["branch", "release/20261207"]);
        git(
            &repo,
            &["remote", "add", "origin", remote.to_str().unwrap()],
        );
        git(&repo, &["push", "origin", "main", "release/20261207"]);
        Self {
            root,
            repo,
            remote,
            base,
        }
    }

    fn commit(&self, path: &str, content: &str, subject: &str) -> String {
        fs::write(self.repo.join(path), content).unwrap();
        git(&self.repo, &["add", "--", path]);
        git(&self.repo, &["commit", "-m", subject]);
        git(&self.repo, &["rev-parse", "HEAD"])
    }

    fn request(&self, base: Option<String>, picks: Vec<String>) -> Request {
        git(&self.repo, &["push", "origin", "main"]);
        let comparison = compare(&self.repo, "release/20261207").unwrap();
        Request {
            previous: comparison.previous_oid,
            main: comparison.main_oid,
            branch: "release/20261208".into(),
            mode: base.map_or(Mode::Full, |base| Mode::Partial { base, picks }),
        }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

#[test]
fn full_release_pushes_the_main_snapshot_and_preserves_working_files() {
    let f = Fixture::new();
    let tip = f.commit("included.txt", "include", "include");
    let request = f.request(None, vec![]);
    fs::write(f.repo.join("same.txt"), "dirty").unwrap();
    let preview = plan(&f.repo, request).unwrap();
    assert_eq!(preview.base, tip);
    let release = create(&f.repo, preview.request).unwrap();
    assert_eq!(release.status, "ready");
    let pushed = push(&f.repo).unwrap();
    assert_eq!(pushed.status, "pushed");
    assert!(!Path::new(&release.worktree).exists());
    assert!(!git(&f.repo, &["worktree", "list", "--porcelain"])
        .contains("branch refs/heads/release/20261208"));
    assert_eq!(git(&f.repo, &["rev-parse", "release/20261208"]), tip);
    assert_eq!(git(&f.remote, &["rev-parse", "release/20261208"]), tip);
    assert_eq!(git(&f.repo, &["branch", "--show-current"]), "main");
    assert_eq!(
        fs::read_to_string(f.repo.join("same.txt")).unwrap(),
        "dirty"
    );
}

#[test]
fn push_preserves_uncommitted_worktree_files_and_reports_cleanup_failure() {
    let f = Fixture::new();
    let tip = f.commit(".gitignore", "ignored-notes.txt\n", "ignore local notes");
    let release = create(&f.repo, f.request(None, vec![])).unwrap();
    let local_file = Path::new(&release.worktree).join("ignored-notes.txt");
    fs::write(&local_file, "keep this").unwrap();
    let pushed = push(&f.repo).unwrap();
    assert_eq!(pushed.status, "pushed");
    assert_eq!(fs::read_to_string(local_file).unwrap(), "keep this");
    assert_eq!(git(&f.remote, &["rev-parse", &release.branch]), tip);
    assert!(pushed
        .diagnostic
        .as_deref()
        .unwrap()
        .contains(&release.worktree));
    assert_eq!(
        recover(&f.repo).unwrap().unwrap().diagnostic,
        pushed.diagnostic
    );
}

#[test]
fn partial_release_orders_picks_and_excludes_other_changes() {
    let f = Fixture::new();
    let earlier = f.commit("earlier.txt", "first", "earlier");
    f.commit("excluded.txt", "exclude", "exclude");
    let later = f.commit("later.txt", "last", "later");
    let request = f.request(Some(f.base.clone()), vec![later.clone(), earlier.clone()]);
    let preview = plan(&f.repo, request).unwrap();
    assert_eq!(preview.picks, [earlier, later]);
    let release = create(&f.repo, preview.request).unwrap();
    let worktree = Path::new(&release.worktree);
    assert!(worktree.join("earlier.txt").exists());
    assert!(worktree.join("later.txt").exists());
    assert!(!worktree.join("excluded.txt").exists());
}

#[test]
fn conflicting_pick_can_be_recovered_and_continued() {
    let f = Fixture::new();
    f.commit("same.txt", "excluded\n", "excluded");
    let picked = f.commit("same.txt", "selected\n", "selected");
    let request = f.request(Some(f.base.clone()), vec![picked]);
    let release = create(&f.repo, request).unwrap();
    assert_eq!(release.status, "conflict");
    assert_eq!(recover(&f.repo).unwrap().unwrap().conflicts, ["same.txt"]);
    assert!(matches!(resolve(&f.repo, true), Err(error) if error.contains("冲突标记")));
    assert_eq!(recover(&f.repo).unwrap().unwrap().conflicts, ["same.txt"]);
    let worktree = Path::new(&release.worktree);
    fs::write(worktree.join("same.txt"), "resolved\n").unwrap();
    assert_eq!(resolve(&f.repo, true).unwrap().status, "ready");
    assert_eq!(status(&f.repo).unwrap().status, "ready");
}

#[test]
fn abort_cleans_the_app_worktree_and_branch() {
    let f = Fixture::new();
    f.commit("same.txt", "excluded\n", "excluded");
    let picked = f.commit("same.txt", "selected\n", "selected");
    let request = f.request(Some(f.base.clone()), vec![picked]);
    let release = create(&f.repo, request).unwrap();
    assert_eq!(release.status, "conflict");
    assert_eq!(resolve(&f.repo, false).unwrap().status, "aborted");
    assert!(!Path::new(&release.worktree).exists());
    assert!(recover(&f.repo).unwrap().is_none());
    assert!(git(&f.repo, &["branch", "--list", "release/20261208"]).is_empty());
}

#[test]
fn push_failure_keeps_a_retryable_release_and_blocks_existing_remote_branch() {
    let f = Fixture::new();
    let tip = f.commit("file.txt", "test", "selected");
    let request = f.request(None, vec![]);
    create(&f.repo, request).unwrap();
    git(
        &f.repo,
        &["push", "origin", "release/20261207:release/20261208"],
    );
    assert!(push(&f.repo).is_err());
    assert_eq!(status(&f.repo).unwrap().status, "ready");
    git(&f.repo, &["push", "origin", ":release/20261208"]);
    push(&f.repo).unwrap();
    assert_eq!(git(&f.remote, &["rev-parse", "release/20261208"]), tip);
}

#[test]
fn empty_pick_can_be_skipped_without_skipping_an_unresolved_change() {
    let f = Fixture::new();
    f.commit("same.txt", "picked\n", "already included");
    let base = git(&f.repo, &["rev-parse", "HEAD"]);
    f.commit("same.txt", "excluded\n", "excluded");
    let pick = f.commit("same.txt", "picked\n", "reapply change");
    let request = f.request(Some(base), vec![pick]);
    let release = create(&f.repo, request).unwrap();
    assert_eq!(release.status, "conflict");
    assert!(release.can_skip);
    assert_eq!(git_release::git::skip(&f.repo).unwrap().status, "ready");
}

#[test]
fn compares_the_prior_patch_series_after_a_cherry_pick_release() {
    let f = Fixture::new();
    f.commit("excluded.txt", "ignore", "excluded");
    let pick = f.commit("picked.txt", "included", "picked");
    f.request(Some(f.base.clone()), vec![]);
    git(&f.repo, &["checkout", "-b", "release/test", &f.base]);
    git(&f.repo, &["cherry-pick", &pick]);
    git(&f.repo, &["push", "origin", "release/test"]);
    let diff = compare(&f.repo, "release/test").unwrap();
    assert_eq!(diff.previous_patches.len(), 1);
    assert_eq!(
        diff.previous_patches[0].equivalent.as_deref(),
        Some(pick.as_str())
    );
    assert!(diff
        .range_diff
        .lines()
        .any(|line| line.contains(" = ") && line.ends_with("picked")));
    assert!(diff
        .range_diff
        .lines()
        .any(|line| line.contains(" > ") && line.ends_with("excluded")));
}

#[test]
fn can_select_a_non_merge_commit_from_a_merged_topic() {
    let f = Fixture::new();
    git(&f.repo, &["checkout", "-b", "topic"]);
    let pick = f.commit("selected.txt", "selected", "topic");
    git(&f.repo, &["checkout", "main"]);
    let base = f.commit("base.txt", "new main base", "base");
    git(&f.repo, &["merge", "--no-ff", "--no-edit", "topic"]);
    let request = f.request(Some(base), vec![pick.clone()]);
    let comparison = compare(&f.repo, "release/20261207").unwrap();
    assert!(comparison.commits.iter().any(|item| item.id == pick));
    let preview = plan(&f.repo, request).unwrap();
    assert_eq!(preview.picks, [pick]);
}

#[test]
fn existing_branch_on_the_push_url_blocks_creation() {
    let f = Fixture::new();
    let write_remote = f.root.join("push.git");
    fs::create_dir(&write_remote).unwrap();
    git(&write_remote, &["init", "--bare"]);
    f.commit("new.txt", "include", "new");
    let request = f.request(None, vec![]);
    git(
        &f.repo,
        &[
            "push",
            write_remote.to_str().unwrap(),
            "release/20261207:release/20261208",
        ],
    );
    git(
        &f.repo,
        &[
            "remote",
            "set-url",
            "--push",
            "origin",
            write_remote.to_str().unwrap(),
        ],
    );
    assert!(create(&f.repo, request).is_err());
    assert!(recover(&f.repo).unwrap().is_none());
}

#[test]
fn workspace_reads_real_history_and_individual_file_changes() {
    use git_release::git::{commit_files, file_diff, history};
    let f = Fixture::new();
    f.commit("deleted.txt", "old\n", "prepare");
    fs::remove_file(f.repo.join("deleted.txt")).unwrap();
    fs::write(f.repo.join("same.txt"), "changed\n").unwrap();
    fs::write(f.repo.join("new file.txt"), "new\n").unwrap();
    git(&f.repo, &["add", "-A"]);
    git(&f.repo, &["commit", "-m", "mixed"]);
    let tip = git(&f.repo, &["rev-parse", "HEAD"]);
    f.request(None, vec![]);
    let log = history(&f.repo, None, 0).unwrap();
    assert_eq!(log.tip, tip);
    assert_eq!(log.commits[0].author, "Release Test");
    assert!(!log.commits[0].authored_at.is_empty());
    assert_eq!(log.commits.last().unwrap().id, f.base);
    let files = commit_files(&f.repo, &tip).unwrap();
    for (path, status) in [
        ("deleted.txt", "deleted"),
        ("same.txt", "modified"),
        ("new file.txt", "added"),
    ] {
        assert!(files
            .iter()
            .any(|file| file.path == path && file.status == status));
    }
    let patch = file_diff(&f.repo, &tip, "new file.txt").unwrap();
    assert!(patch.contains("+new"));
    assert!(!patch.contains("same.txt"));
    assert_eq!(commit_files(&f.repo, &f.base).unwrap()[0].status, "added");
}

#[test]
fn starting_new_release_dismisses_only_the_completed_session() {
    use git_release::git::{acknowledge_push, open};
    let f = Fixture::new();
    let tip = f.commit("shipped.txt", "published\n", "ship");
    let request = f.request(None, vec![]);
    let release = create(&f.repo, request).unwrap();
    assert!(acknowledge_push(&f.repo, &release.branch).is_err());
    assert_eq!(
        open(&f.repo, false).unwrap().release.unwrap().status,
        "ready"
    );
    push(&f.repo).unwrap();
    assert_eq!(
        open(&f.repo, false).unwrap().release.unwrap().status,
        "pushed"
    );
    assert!(acknowledge_push(&f.repo, "release/other").is_err());
    acknowledge_push(&f.repo, &release.branch).unwrap();
    assert!(open(&f.repo, false).unwrap().release.is_none());
    acknowledge_push(&f.repo, &release.branch).unwrap();
    assert_eq!(git(&f.remote, &["rev-parse", &release.branch]), tip);
    assert_eq!(git(&f.repo, &["rev-parse", &release.branch]), tip);
}
