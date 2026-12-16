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
async fn skip_pick(repo: PathBuf) -> Result<Release> {
    run_git(repo, git::skip).await
}

#[tauri::command]
async fn release_status(repo: PathBuf) -> Result<Option<Release>> {
    run_git(repo, git::recover).await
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
            commit_detail,
            preview_release,
            create_release,
            resolve_release,
            skip_pick,
            push_release,
            release_status,
            open_worktree
        ])
        .run(tauri::generate_context!())
        .expect("failed to launch Git Release");
}
