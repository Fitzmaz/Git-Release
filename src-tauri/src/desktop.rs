use crate::git::{self, Comparison, Plan, Release, Repository, Request, Result};
use std::{
    path::{Path, PathBuf},
    process::Command,
    sync::Mutex,
};

static OPERATIONS: Mutex<()> = Mutex::new(());

async fn run_git<T: Send + 'static>(
    repo: PathBuf,
    action: impl FnOnce(&Path) -> Result<T> + Send + 'static,
) -> Result<T> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = OPERATIONS
            .lock()
            .map_err(|_| "发版操作已中断。请重启应用。")?;
        action(&repo)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
async fn open_repository(repo: PathBuf, refresh: bool) -> Result<Repository> {
    run_git(repo, move |path| git::open(path, refresh)).await
}

#[tauri::command]
async fn compare_release(repo: PathBuf, previous: String) -> Result<Comparison> {
    run_git(repo, move |path| git::compare(path, &previous)).await
}

#[tauri::command]
async fn commit_history(
    repo: PathBuf,
    tip: Option<String>,
    offset: u32,
) -> Result<git::HistoryPage> {
    run_git(repo, move |path| git::history(path, tip.as_deref(), offset)).await
}

#[tauri::command]
async fn commit_files(repo: PathBuf, oid: String) -> Result<Vec<git::ChangedFile>> {
    run_git(repo, move |path| git::commit_files(path, &oid)).await
}

#[tauri::command]
async fn file_diff(repo: PathBuf, oid: String, file: String) -> Result<String> {
    run_git(repo, move |path| git::file_diff(path, &oid, &file)).await
}

#[tauri::command]
async fn commit_detail(repo: PathBuf, oid: String) -> Result<String> {
    run_git(repo, move |path| git::detail(path, &oid)).await
}

#[tauri::command]
async fn preview_release(repo: PathBuf, request: Request) -> Result<Plan> {
    run_git(repo, move |path| git::plan(path, request)).await
}

#[tauri::command]
async fn create_release(repo: PathBuf, request: Request) -> Result<Release> {
    run_git(repo, move |path| git::create(path, request)).await
}

#[tauri::command]
async fn resolve_release(repo: PathBuf, proceed: bool) -> Result<Release> {
    run_git(repo, move |path| git::resolve(path, proceed)).await
}

#[tauri::command]
async fn push_release(repo: PathBuf) -> Result<Release> {
    run_git(repo, git::push).await
}

#[tauri::command]
async fn acknowledge_release_push(repo: PathBuf, branch: String) -> Result<()> {
    run_git(repo, move |path| git::acknowledge_push(path, &branch)).await
}

#[tauri::command]
async fn skip_pick(repo: PathBuf) -> Result<Release> {
    run_git(repo, git::skip).await
}

#[tauri::command]
async fn release_status(repo: PathBuf) -> Result<Option<Release>> {
    run_git(repo, git::recover).await
}

#[tauri::command]
async fn open_repository_location(
    repo: PathBuf,
    terminal: bool,
    file: Option<PathBuf>,
) -> Result<()> {
    run_git(repo, move |path| {
        let path = path.canonicalize().map_err(|error| error.to_string())?;
        if !path.is_dir() {
            return Err("仓库路径不是文件夹。".into());
        }
        let mut reveal = true;
        let path = if let Some(file) = file {
            if file.as_os_str().is_empty()
                || file
                    .components()
                    .any(|part| !matches!(part, std::path::Component::Normal(_)))
            {
                return Err("文件路径无效。".into());
            }
            let mut target = path.join(file);
            while target.symlink_metadata().is_err() && target != path {
                target.pop();
                reveal = false;
            }
            target
        } else {
            path
        };
        #[cfg(target_os = "macos")]
        {
            let mut command = Command::new("/usr/bin/open");
            if terminal {
                command.args(["-a", "Terminal"]);
            } else if reveal {
                command.arg("-R");
            }
            let output = command
                .arg(&path)
                .output()
                .map_err(|error| error.to_string())?;
            if !output.status.success() {
                return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
            }
        }
        #[cfg(target_os = "windows")]
        {
            let mut command = if terminal {
                use std::os::windows::process::CommandExt;
                let mut command = Command::new("cmd.exe");
                command.current_dir(&path).creation_flags(0x00000010);
                command
            } else {
                let mut command = Command::new("explorer.exe");
                if reveal {
                    command.arg(format!("/select,{}", path.display()));
                } else {
                    command.arg(&path);
                }
                command
            };
            command.spawn().map_err(|error| error.to_string())?;
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            if terminal {
                return Err("当前系统的终端启动方式未配置。".into());
            }
            Command::new("xdg-open")
                .arg(&path)
                .spawn()
                .map_err(|error| error.to_string())?;
        }
        Ok(())
    })
    .await
}

#[tauri::command]
async fn open_worktree(repo: PathBuf) -> Result<()> {
    run_git(repo, |path| {
        let release = git::status(path)?;
        let worktree = PathBuf::from(release.worktree);
        if !worktree.is_dir() {
            return Err("发版工作目录已移除。".into());
        }
        #[cfg(target_os = "macos")]
        let opener = "open";
        #[cfg(target_os = "windows")]
        let opener = "explorer";
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let opener = "xdg-open";
        Command::new(opener)
            .arg(worktree)
            .spawn()
            .map_err(|error| error.to_string())?;
        Ok(())
    })
    .await
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            open_repository,
            compare_release,
            commit_history,
            commit_files,
            file_diff,
            commit_detail,
            preview_release,
            create_release,
            resolve_release,
            skip_pick,
            push_release,
            acknowledge_release_push,
            release_status,
            open_repository_location,
            open_worktree
        ])
        .run(tauri::generate_context!())
        .expect("failed to launch Git Release");
}
