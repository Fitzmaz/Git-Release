# Git Release Implementation Plan

**Goal** — Build and verify the five-step desktop release workflow.

**Architecture** — React displays Git snapshots and plans. Tauri invokes a Rust Git service that persists a session beside Git metadata and owns a separate worktree.

**Tech stack** — Tauri 2, React, TypeScript, Rust and system Git.

- [x] Implement comparison, planning, worktree creation, continuation, abort and push in `src-tauri/src/git.rs`. Verify against disposable repositories with `cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features`.
- [x] Connect the UI in `src/App.tsx` to the Tauri commands in `src-tauri/src/desktop.rs`. Verify `npm run build` and macOS application launch.
- [x] Build both installers. Mount the DMG and verify the app signature and arm64 executable. Verify that the Windows binary targets x64 and the installer is an NSIS executable.
- [ ] Run the full workflow by clicking through the installed desktop UI and verify installation on a Windows host.
