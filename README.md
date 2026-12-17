# Git Release

用桌面应用完成提交对比、全量或部分发版、创建分支和推送。支持 Windows x64 和 macOS Apple Silicon。

## 使用

1. 安装系统 Git，通过 Git 自带的凭据助手或 SSH 配置好 `origin` 的访问权限。
2. 从 Current repository 添加或选择本地仓库。点击 Fetch Origin，选定上次的 `release/*` 与 `origin/main` 对比。
3. 在提交图勾选本次发布的提交。应用会推导基准和 cherry-pick 列表，并提示可能回退的已发布补丁。
4. 预览并创建发版分支。如果 cherry-pick 冲突，在应用打开的独立目录中解决，再点击继续。
5. 核对并推送。复制发版分支名，在 Jenkins 网页中使用。

## 常用命令

安装 Node.js 22、Rust 1.96 或更新版本，以及对应系统的构建工具。以下命令在项目根目录运行。[Tauri 构建环境](https://v2.tauri.app/start/prerequisites/)

| 用途 | 命令 |
| --- | --- |
| 安装前端依赖 | `npm ci` |
| 启动前端开发服务 | `npm run dev` |
| 启动 Tauri 桌面开发版 | `npm run tauri -- dev` |
| 在浏览器预览原型 | `npm run prototype` |
| 启动桌面原型 | `npm run prototype:desktop` |
| 编译前端并检查 TypeScript | `npm run build` |
| 运行 Git 集成测试 | `cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features` |

前端开发服务监听 `127.0.0.1:1420`。桌面开发版会自动启动该服务，适合调试实际 Git 操作、系统文件夹选择和 Finder 定位。原型使用示例数据。四种启动命令共用端口，每次运行其中一种。

### 打包与清理

默认打包 macOS Apple Silicon 版。需要 Windows 安装包时，在 Windows 上运行对应命令。

```sh
# macOS Apple Silicon
./scripts/package-macos.sh

# Windows x64
npm run tauri -- build --target x86_64-pc-windows-msvc --bundles nsis
```

macOS DMG 输出到 `artifacts/`。Windows 安装包默认输出到 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`，如需清理构建缓存，先把安装包移到 `artifacts/`。

打包完成并确认安装包已保存到 `artifacts/` 后，清理构建缓存：

```sh
cargo clean --manifest-path src-tauri/Cargo.toml
rm -rf dist node_modules/.vite node_modules/.vite-temp
```

### GitHub Actions 打包

工作流进入 GitHub 仓库的默认分支后，在 **Actions → Desktop installers → Run workflow** 选择要构建的分支并运行。两项任务分别在 macOS arm64 和 Windows x64 runner 上测试并打包。任务完成后，从运行详情的 **Artifacts** 下载：

- `git-release-macos-arm64`，包含 Apple Silicon 的 DMG。
- `git-release-windows-x64`，包含 Windows x64 的 NSIS 安装程序。

安装包面向本地测试。macOS 包使用本地临时签名，Windows 包没有发布签名。操作步骤见 [GitHub Actions 手动运行文档](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow)。

在打包命令的环境中设置 `VITE_RELEASE_PROTOTYPE=1`，即可生成使用示例数据的原型安装包。
