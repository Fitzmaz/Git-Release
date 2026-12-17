use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
};

pub type Result<T> = std::result::Result<T, String>;
const MAIN: &str = "refs/remotes/origin/main";
const RELEASE_PREFIX: &str = "refs/remotes/origin/release/";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub id: String,
    pub subject: String,
    pub author: String,
    pub authored_at: String,
    pub merge: bool,
    pub parents: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Repository {
    pub path: String,
    pub previous: Vec<String>,
    pub release: Option<Release>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Comparison {
    pub previous_oid: String,
    pub main_oid: String,
    pub common: String,
    pub common_commit: Commit,
    pub commits: Vec<Commit>,
    pub baselines: Vec<String>,
    pub range_diff: String,
    pub previous_patches: Vec<PreviousPatch>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPage {
    pub tip: String,
    pub commits: Vec<Commit>,
    pub has_more: bool,
}

#[derive(Serialize)]
pub struct ChangedFile {
    pub path: String,
    pub status: &'static str,
}

#[derive(Serialize)]
pub struct PreviousPatch {
    pub id: String,
    pub subject: String,
    pub parents: Vec<String>,
    pub equivalent: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Mode {
    Full,
    Partial { base: String, picks: Vec<String> },
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Request {
    pub previous: String,
    pub main: String,
    pub branch: String,
    pub mode: Mode,
}

#[derive(Serialize)]
pub struct Plan {
    pub request: Request,
    pub base: String,
    pub picks: Vec<String>,
    pub included: Vec<Commit>,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct Release {
    pub branch: String,
    pub worktree: String,
    pub status: String,
    pub conflicts: Vec<String>,
    pub can_skip: bool,
    pub commits: Vec<CommitSummary>,
    pub diagnostic: Option<String>,
}

#[derive(Clone, Deserialize, Serialize)]
pub struct CommitSummary {
    pub id: String,
    pub subject: String,
}

#[derive(Deserialize, Serialize)]
struct Session {
    branch: String,
    worktree: PathBuf,
    previous: String,
    base: String,
    picks: Vec<String>,
    phase: String,
    diagnostic: Option<String>,
}

fn git_command(repo: &Path, args: &[&str]) -> Command {
    let mut command = Command::new("git");
    command
        .arg("--literal-pathspecs")
        .args(args)
        .current_dir(repo)
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_EDITOR", "true");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
}

fn git_output(repo: &Path, args: &[&str]) -> Result<Output> {
    git_command(repo, args)
        .output()
        .map_err(|error| format!("无法启动系统 Git：{error}"))
}

fn patch_ids(repo: &Path, range: &str) -> Result<Vec<(String, String)>> {
    let mut log = git_command(
        repo,
        &[
            "log",
            "--no-merges",
            "--no-decorate",
            "--format=commit %H",
            "--patch",
            "--no-ext-diff",
            "--no-textconv",
            "--no-color",
            range,
            "--",
        ],
    )
    .stdout(Stdio::piped())
    .spawn()
    .map_err(|error| error.to_string())?;
    let output = git_command(repo, &["patch-id", "--stable"])
        .stdin(log.stdout.take().ok_or("无法读取补丁。")?)
        .output();
    let status = log.wait().map_err(|error| error.to_string())?;
    if !status.success() {
        return Err("无法读取发版提交的补丁。".into());
    }
    let text = output_text(output.map_err(|error| error.to_string())?)?;
    Ok(text
        .lines()
        .filter_map(|line| {
            let mut fields = line.split_whitespace();
            Some((fields.next()?.into(), fields.next()?.into()))
        })
        .collect())
}

fn output_text(output: Output) -> Result<String> {
    if output.status.success() {
        return Ok(String::from_utf8_lossy(&output.stdout)
            .trim_end_matches(['\n', '\r'])
            .into());
    }
    let error = String::from_utf8_lossy(&output.stderr);
    let stdout = String::from_utf8_lossy(&output.stdout);
    Err(format!(
        "{}{}{}",
        error.trim(),
        if error.is_empty() || stdout.is_empty() {
            ""
        } else {
            "\n"
        },
        stdout.trim()
    ))
}

fn git(repo: &Path, args: &[&str]) -> Result<String> {
    output_text(git_output(repo, args)?)
}

fn resolve_ref(repo: &Path, value: &str) -> Result<String> {
    git(
        repo,
        &[
            "rev-parse",
            "--verify",
            "--end-of-options",
            &format!("{value}^{{commit}}"),
        ],
    )
}

fn check_oid(value: &str) -> Result<()> {
    if [40, 64].contains(&value.len()) && value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err("提交 ID 无效。请重新对比提交。".into())
    }
}

fn commits(repo: &Path, args: &[&str]) -> Result<Vec<Commit>> {
    let mut command = vec![
        "log",
        "--no-decorate",
        "--format=%H%x00%P%x00%an%x00%aI%x00%s",
        "-z",
    ];
    command.extend(args);
    command.push("--");
    let log = git(repo, &command)?;
    let fields: Vec<_> = log.strip_suffix('\0').unwrap_or(&log).split('\0').collect();
    Ok(fields
        .chunks_exact(5)
        .map(|row| Commit {
            id: row[0].into(),
            merge: row[1].split_whitespace().count() > 1,
            parents: row[1].split_whitespace().map(str::to_owned).collect(),
            author: row[2].into(),
            authored_at: row[3].into(),
            subject: row[4].into(),
        })
        .collect())
}

pub fn history(repo: &Path, snapshot: Option<&str>, offset: u32) -> Result<HistoryPage> {
    let tip = match snapshot {
        Some(oid) => {
            check_oid(oid)?;
            resolve_ref(repo, oid)?
        }
        None => resolve_ref(repo, MAIN)?,
    };
    const PAGE_SIZE: usize = 100;
    let mut page = commits(
        repo,
        &[
            "--topo-order",
            &format!("--max-count={}", PAGE_SIZE + 1),
            &format!("--skip={offset}"),
            &tip,
        ],
    )?;
    let has_more = page.len() > PAGE_SIZE;
    page.truncate(PAGE_SIZE);
    Ok(HistoryPage {
        tip,
        commits: page,
        has_more,
    })
}

pub fn open(repo: &Path, refresh: bool) -> Result<Repository> {
    let root = PathBuf::from(git(repo, &["rev-parse", "--show-toplevel"])?);
    git(&root, &["remote", "get-url", "origin"])?;
    if refresh {
        git(&root, &["fetch", "--prune", "origin"])?;
    }
    resolve_ref(&root, MAIN)?;
    let refs = git(
        &root,
        &[
            "for-each-ref",
            "--sort=-refname",
            "--format=%(refname)",
            RELEASE_PREFIX,
        ],
    )?;
    Ok(Repository {
        path: root.to_string_lossy().into_owned(),
        previous: refs
            .lines()
            .filter_map(|name| name.strip_prefix("refs/remotes/origin/").map(str::to_owned))
            .collect(),
        release: recover(&root)?,
    })
}

pub fn compare(repo: &Path, previous: &str) -> Result<Comparison> {
    if !previous.starts_with("release/") {
        return Err("请选择远端 release 分支。".into());
    }
    let previous_oid = resolve_ref(repo, &format!("refs/remotes/origin/{previous}"))?;
    let main_oid = resolve_ref(repo, MAIN)?;
    let common = git(repo, &["merge-base", &previous_oid, &main_oid])?;
    let range = format!("{common}..{main_oid}");
    let previous_range = format!("{common}..{previous_oid}");
    let history = commits(repo, &["--topo-order", "--reverse", &range])?;
    let baselines = git(repo, &["rev-list", "--first-parent", &range])?
        .lines()
        .map(str::to_owned)
        .collect();
    let other_history = commits(repo, &["--topo-order", "--reverse", &previous_range])?;
    let range_diff = if history.is_empty() || other_history.is_empty() {
        let (old, new) = (
            if history.is_empty() {
                other_history.as_slice()
            } else {
                &[]
            },
            history.as_slice(),
        );
        old.iter()
            .enumerate()
            .map(|(index, item)| {
                format!(
                    "{}: {} < -: ------- {}",
                    index + 1,
                    &item.id[..12],
                    item.subject
                )
            })
            .chain(new.iter().enumerate().map(|(index, item)| {
                format!(
                    "-: ------- > {}: {} {}",
                    index + 1,
                    &item.id[..12],
                    item.subject
                )
            }))
            .collect::<Vec<_>>()
            .join("\n")
    } else {
        git(
            repo,
            &[
                "-c",
                "color.ui=false",
                "range-diff",
                "--no-color",
                &format!("{previous_oid}...{main_oid}"),
            ],
        )?
    };
    let previous_patches = if other_history.is_empty() {
        Vec::new()
    } else {
        let main_patches: HashMap<_, _> = patch_ids(repo, &range)?.into_iter().collect();
        let equivalents: HashMap<_, _> = patch_ids(repo, &previous_range)?
            .into_iter()
            .filter_map(|(patch, commit)| {
                main_patches
                    .get(&patch)
                    .map(|equivalent| (commit, equivalent.clone()))
            })
            .collect();
        other_history
            .into_iter()
            .map(|commit| PreviousPatch {
                equivalent: equivalents.get(&commit.id).cloned(),
                id: commit.id,
                subject: commit.subject,
                parents: commit.parents,
            })
            .collect()
    };
    let common_commit = commits(repo, &["-1", &common])?
        .pop()
        .ok_or("找不到共同祖先。")?;
    Ok(Comparison {
        previous_oid,
        main_oid,
        common,
        common_commit,
        commits: history,
        baselines,
        range_diff,
        previous_patches,
    })
}

const FILE_DIFF_OPTIONS: &[&str] = &[
    "show",
    "--format=",
    "--root",
    "--diff-merges=first-parent",
    "--no-renames",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
];

pub fn commit_files(repo: &Path, oid: &str) -> Result<Vec<ChangedFile>> {
    check_oid(oid)?;
    let mut args = FILE_DIFF_OPTIONS.to_vec();
    args.extend(["--name-status", "-z", oid, "--"]);
    let output = git(repo, &args)?;
    let fields: Vec<_> = output.split_terminator('\0').collect();
    if fields.len() % 2 != 0 {
        return Err("无法读取提交的文件状态。".into());
    }
    Ok(fields
        .chunks_exact(2)
        .map(|entry| ChangedFile {
            status: match entry[0].trim_start_matches('\n') {
                "A" => "added",
                "D" => "deleted",
                _ => "modified",
            },
            path: entry[1].to_owned(),
        })
        .collect())
}

pub fn file_diff(repo: &Path, oid: &str, path: &str) -> Result<String> {
    check_oid(oid)?;
    let mut args = FILE_DIFF_OPTIONS.to_vec();
    args.extend(["--patch", oid, "--", path]);
    git(repo, &args)
}

pub fn detail(repo: &Path, oid: &str) -> Result<String> {
    check_oid(oid)?;
    git(
        repo,
        &[
            "show",
            "--stat",
            "--patch",
            "--no-color",
            "--no-ext-diff",
            "--no-textconv",
            oid,
            "--",
        ],
    )
}

pub fn plan(repo: &Path, request: Request) -> Result<Plan> {
    check_oid(&request.main)?;
    check_oid(&request.previous)?;
    if !request.branch.starts_with("release/") {
        return Err("发版分支名须以 release/ 开头。".into());
    }
    git(
        repo,
        &[
            "check-ref-format",
            &format!("refs/heads/{}", request.branch),
        ],
    )?;
    if resolve_ref(repo, MAIN)? != request.main {
        return Err("origin/main 已更新，请重新对比并确认提交。".into());
    }
    let common = git(repo, &["merge-base", &request.previous, &request.main])?;
    let (base, picks) = match &request.mode {
        Mode::Full => (request.main.clone(), Vec::new()),
        Mode::Partial { base, picks } => {
            check_oid(base)?;
            let mainline = git(
                repo,
                &[
                    "rev-list",
                    "--first-parent",
                    &format!("{common}..{}", request.main),
                ],
            )?;
            if base != &common && !mainline.lines().any(|oid| oid == base) {
                return Err("基准必须位于本次对比的主线历史上。".into());
            }
            let history = commits(
                repo,
                &[
                    "--topo-order",
                    "--reverse",
                    &format!("{base}..{}", request.main),
                ],
            )?;
            let selected: Vec<_> = history
                .into_iter()
                .filter(|item| picks.contains(&item.id))
                .collect();
            if selected.len() != picks.len() {
                return Err("所有勾选提交都须在基准之后，且每条提交只能选一次。".into());
            }
            if selected.iter().any(|item| item.merge) {
                return Err("合并提交只能通过选定基准或全量发布带入。".into());
            }
            (
                base.clone(),
                selected.into_iter().map(|item| item.id).collect(),
            )
        }
    };
    let included = commits(
        repo,
        &["--reverse", &format!("{}..{base}", request.previous)],
    )?;
    Ok(Plan {
        request,
        base,
        picks,
        included,
    })
}

fn session_dir(repo: &Path) -> Result<PathBuf> {
    Ok(PathBuf::from(git(
        repo,
        &["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?)
    .join("git-release"))
}

fn read_session(repo: &Path) -> Result<Option<Session>> {
    let path = session_dir(repo)?.join("session.json");
    match fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes)
            .map(Some)
            .map_err(|error| format!("无法读取发版记录：{error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

fn save_session(repo: &Path, session: &Session) -> Result<()> {
    let dir = session_dir(repo)?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let temp = dir.join("session.tmp");
    let body = serde_json::to_vec(session).map_err(|error| error.to_string())?;
    fs::write(&temp, body).map_err(|error| error.to_string())?;
    fs::rename(&temp, dir.join("session.json")).map_err(|error| error.to_string())
}

fn active_session(repo: &Path) -> Result<Session> {
    read_session(repo)?.ok_or_else(|| "当前没有发版记录。".into())
}

fn lock_session(repo: &Path) -> Result<fs::File> {
    let dir = session_dir(repo)?;
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let file = fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("operation.lock"))
        .map_err(|error| error.to_string())?;
    file.try_lock()
        .map_err(|_| "该仓库正由另一个发版操作使用。".to_string())?;
    Ok(file)
}

fn worktree(repo: &Path, session: &Session) -> Result<()> {
    if !session.worktree.is_dir() {
        return Err("发版工作目录已移除。".into());
    }
    let root = git(&session.worktree, &["rev-parse", "--show-toplevel"])?;
    let canonical = fs::canonicalize(root).map_err(|error| error.to_string())?;
    if canonical != fs::canonicalize(&session.worktree).map_err(|error| error.to_string())?
        || session_dir(&session.worktree)? != session_dir(repo)?
        || git(&session.worktree, &["branch", "--show-current"])? != session.branch
    {
        return Err("发版工作目录与记录不符。".into());
    }
    Ok(())
}

fn remove_worktree(repo: &Path, path: &Path) -> Result<()> {
    git(
        repo,
        &["worktree", "remove", path.to_str().ok_or("无效工作目录")?],
    )?;
    Ok(())
}

fn cleanup_pushed_worktree(repo: &Path, session: &Session) -> Result<()> {
    worktree(repo, session)?;
    let changes = git(
        &session.worktree,
        &[
            "status",
            "--porcelain",
            "--untracked-files=normal",
            "--ignored",
            "--ignore-submodules=none",
        ],
    )?;
    if !changes.is_empty() {
        return Err("工作目录中有未提交的改动、未跟踪文件或忽略文件。".into());
    }
    remove_worktree(repo, &session.worktree)
}

fn conflicts(path: &Path) -> Result<Vec<String>> {
    Ok(git(
        path,
        &["diff", "--name-only", "--diff-filter=U", "-z", "--"],
    )?
    .split_terminator('\0')
    .map(str::to_owned)
    .collect())
}

fn empty_pick(path: &Path) -> Result<bool> {
    Ok(resolve_ref(path, "CHERRY_PICK_HEAD").is_ok()
        && conflicts(path)?.is_empty()
        && git_output(path, &["diff", "--cached", "--quiet", "--"])?
            .status
            .success()
        && git_output(path, &["diff", "--quiet", "--"])?
            .status
            .success())
}

fn present(repo: &Path, session: &Session) -> Result<Release> {
    let active = !["pushed", "aborted"].contains(&session.phase.as_str());
    let has_worktree = session.worktree.is_dir();
    if active && has_worktree {
        worktree(repo, session)?;
    }
    let conflict_files = if active && has_worktree {
        conflicts(&session.worktree)?
    } else {
        Vec::new()
    };
    let status = match session.phase.as_str() {
        "applying" | "conflict" => "conflict",
        "creating" if has_worktree => "conflict",
        phase => phase,
    };
    let history = if session.phase == "aborted" || !has_worktree && session.phase == "creating" {
        Vec::new()
    } else {
        commits(
            repo,
            &[
                "--reverse",
                &format!("{}..refs/heads/{}", session.previous, session.branch),
            ],
        )?
    };
    Ok(Release {
        branch: session.branch.clone(),
        worktree: session.worktree.to_string_lossy().into_owned(),
        status: status.into(),
        conflicts: conflict_files,
        can_skip: status == "conflict" && empty_pick(&session.worktree)?,
        commits: history
            .into_iter()
            .map(|item| CommitSummary {
                id: item.id,
                subject: item.subject,
            })
            .collect(),
        diagnostic: session.diagnostic.clone(),
    })
}

pub fn status(repo: &Path) -> Result<Release> {
    present(repo, &active_session(repo)?)
}

pub fn recover(repo: &Path) -> Result<Option<Release>> {
    read_session(repo)?
        .filter(|session| session.phase != "aborted")
        .as_ref()
        .map(|session| present(repo, session))
        .transpose()
}

pub fn acknowledge_push(repo: &Path, branch: &str) -> Result<()> {
    let _lock = lock_session(repo)?;
    let Some(session) = read_session(repo)? else {
        return Ok(());
    };
    if session.phase != "pushed" || session.branch != branch {
        return Err("当前发版记录已变化，请重新打开仓库。".into());
    }
    fs::remove_file(session_dir(repo)?.join("session.json")).map_err(|error| error.to_string())
}

fn remote_tip(repo: &Path, branch: &str) -> Result<Option<String>> {
    let head = format!("refs/heads/{branch}");
    let push_urls = git(repo, &["remote", "get-url", "--push", "--all", "origin"])?;
    let mut push_urls = push_urls.lines();
    let url = push_urls.next().ok_or("origin 未设置推送地址。")?;
    if push_urls.next().is_some() {
        return Err("origin 有多个推送地址。发版要求一个推送目标。".into());
    }
    let refs = git(repo, &["ls-remote", "--refs", "--", url, &head])?;
    Ok(refs
        .lines()
        .filter_map(|line| line.split_once('\t'))
        .find(|(_, name)| *name == head)
        .map(|(oid, _)| oid.into()))
}

fn apply(repo: &Path, session: &mut Session, args: &[&str]) -> Result<Release> {
    let result = git(&session.worktree, args);
    session.phase = if result.is_ok() { "ready" } else { "conflict" }.into();
    session.diagnostic = result.err();
    save_session(repo, session)?;
    present(repo, session)
}

pub fn create(repo: &Path, request: Request) -> Result<Release> {
    let _lock = lock_session(repo)?;
    if let Some(session) = read_session(repo)? {
        if !["pushed", "aborted"].contains(&session.phase.as_str()) {
            return Err("请先完成或中止当前发版。".into());
        }
    }
    let plan = plan(repo, request)?;
    let branch = plan.request.branch;
    if resolve_ref(repo, &format!("refs/heads/{branch}")).is_ok()
        || remote_tip(repo, &branch)?.is_some()
    {
        return Err(format!("分支 {branch} 已存在。"));
    }
    let worktree = session_dir(repo)?
        .join("worktrees")
        .join(branch.replace('/', "_"));
    fs::create_dir_all(worktree.parent().unwrap()).map_err(|error| error.to_string())?;
    if worktree.exists() {
        return Err("发版工作目录已存在。".into());
    }
    let location = worktree.to_str().ok_or("工作目录路径无效。")?;
    let mut session = Session {
        branch,
        worktree: worktree.clone(),
        previous: plan.request.previous,
        picks: plan.picks,
        base: plan.base,
        phase: "creating".into(),
        diagnostic: None,
    };
    save_session(repo, &session)?;
    if let Err(error) = git(
        repo,
        &[
            "worktree",
            "add",
            "-b",
            &session.branch,
            location,
            &session.base,
        ],
    ) {
        session.diagnostic = Some(error.clone());
        save_session(repo, &session)?;
        return Err(error);
    }
    start_picks(repo, &mut session)
}

fn start_picks(repo: &Path, session: &mut Session) -> Result<Release> {
    if session.picks.is_empty() {
        session.phase = "ready".into();
        save_session(repo, session)?;
        return present(repo, session);
    }
    session.phase = "applying".into();
    save_session(repo, session)?;
    let picks = session.picks.clone();
    let mut args = vec!["cherry-pick", "--no-edit"];
    args.extend(picks.iter().map(String::as_str));
    apply(repo, session, &args)
}

pub fn resolve(repo: &Path, proceed: bool) -> Result<Release> {
    let _lock = lock_session(repo)?;
    let mut session = active_session(repo)?;
    if ["pushed", "aborted"].contains(&session.phase.as_str()) {
        return Err("当前发版已结束。".into());
    }
    if proceed {
        worktree(repo, &session)?;
        if !["creating", "applying", "conflict"].contains(&session.phase.as_str()) {
            return Err("当前没有等待处理的 cherry-pick。".into());
        }
        let sequencer = git(
            &session.worktree,
            &[
                "rev-parse",
                "--path-format=absolute",
                "--git-path",
                "sequencer",
            ],
        )?;
        if resolve_ref(&session.worktree, "CHERRY_PICK_HEAD").is_err()
            && !Path::new(&sequencer).exists()
        {
            let head = resolve_ref(&session.worktree, "HEAD")?;
            if head == session.base {
                return start_picks(repo, &mut session);
            }
            let count = git(
                &session.worktree,
                &["rev-list", "--count", &format!("{}..{head}", session.base)],
            )?;
            if count.parse::<usize>().ok() == Some(session.picks.len()) {
                session.phase = "ready".into();
                session.diagnostic = None;
                save_session(repo, &session)?;
                return present(repo, &session);
            }
            return Err("cherry-pick 状态已改变。请检查工作目录或中止本次发版。".into());
        }
        let pending = conflicts(&session.worktree)?;
        let mut check = vec!["diff", "--check", "--"];
        check.extend(pending.iter().map(String::as_str));
        if !pending.is_empty() {
            check_conflict_markers(&session.worktree, &check)?;
        }
        check_conflict_markers(&session.worktree, &["diff", "--cached", "--check", "--"])?;
        for file in pending {
            git(&session.worktree, &["add", "-A", "--", &file])?;
        }
        return apply(repo, &mut session, &["cherry-pick", "--continue"]);
    }
    if session.worktree.is_dir() {
        worktree(repo, &session)?;
        if resolve_ref(&session.worktree, "CHERRY_PICK_HEAD").is_ok() {
            git(&session.worktree, &["cherry-pick", "--abort"])?;
        }
        // Git refuses to remove a dirty worktree. Preserve any additional changes.
        remove_worktree(repo, &session.worktree)?;
        git(repo, &["branch", "-D", &session.branch])?;
    }
    session.phase = "aborted".into();
    session.diagnostic = None;
    save_session(repo, &session)?;
    present(repo, &session)
}

fn check_conflict_markers(path: &Path, args: &[&str]) -> Result<()> {
    let output = git_output(path, args)?;
    let diagnostic = String::from_utf8_lossy(&output.stdout);
    if diagnostic
        .lines()
        .any(|line| line.ends_with("leftover conflict marker"))
    {
        return Err(format!(
            "仍有 Git 冲突标记，请修复后再继续。\n{}",
            diagnostic.trim()
        ));
    }
    Ok(())
}

pub fn skip(repo: &Path) -> Result<Release> {
    let _lock = lock_session(repo)?;
    let mut session = active_session(repo)?;
    worktree(repo, &session)?;
    if session.phase != "conflict" || !empty_pick(&session.worktree)? {
        return Err("当前提交仍有改动或冲突。".into());
    }
    apply(repo, &mut session, &["cherry-pick", "--skip"])
}

pub fn push(repo: &Path) -> Result<Release> {
    let _lock = lock_session(repo)?;
    let mut session = active_session(repo)?;
    if !["ready", "pushing"].contains(&session.phase.as_str()) {
        return Err("当前分支还未准备好推送。".into());
    }
    worktree(repo, &session)?;
    let reference = format!("refs/heads/{}", session.branch);
    let tip = resolve_ref(repo, &reference)?;
    let remote = remote_tip(repo, &session.branch)?;
    let already_pushed = session.phase == "pushing" && remote.as_deref() == Some(&tip);
    if remote.is_some() && !already_pushed {
        return Err(format!("远端分支 {} 已存在。", session.branch));
    }
    session.phase = "pushing".into();
    save_session(repo, &session)?;
    if already_pushed {
        git(
            repo,
            &[
                "update-ref",
                &format!("refs/remotes/origin/{}", session.branch),
                &tip,
            ],
        )?;
        git(
            repo,
            &[
                "branch",
                "--set-upstream-to",
                &format!("origin/{}", session.branch),
                &session.branch,
            ],
        )?;
    } else {
        // An empty lease permits creation only, including when another client pushes concurrently.
        git(
            repo,
            &[
                "push",
                "-u",
                &format!("--force-with-lease={reference}:"),
                "origin",
                &format!("{reference}:{reference}"),
            ],
        )?;
    }
    session.phase = "pushed".into();
    session.diagnostic = None;
    save_session(repo, &session)?;
    if let Err(error) = cleanup_pushed_worktree(repo, &session) {
        session.diagnostic = Some(format!(
            "已保留发版工作目录 {}\n{error}",
            session.worktree.display()
        ));
        save_session(repo, &session)?;
    }
    present(repo, &session)
}
