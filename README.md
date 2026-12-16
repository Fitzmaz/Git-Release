# Git Release

用桌面应用完成提交对比、全量或部分发版、创建分支和推送。支持 Windows x64 和 macOS Apple Silicon。

## 使用

1. 安装系统 Git，通过 Git 自带的凭据助手或 SSH 配置好 `origin` 的访问权限。
2. 从 Current repository 添加或选择本地仓库。点击 Fetch Origin，选定上次的 `release/*` 与 `origin/main` 对比。
3. 在提交图勾选本次发布的提交。应用会推导基准和 cherry-pick 列表，并提示可能回退的已发布补丁。
4. 预览并创建发版分支。如果 cherry-pick 冲突，在应用打开的独立目录中解决，再点击继续。
5. 核对并推送。复制发版分支名，在 Jenkins 网页中使用。

## 开发与打包

安装 Node.js 22、Rust 1.96 或更新版本，以及对应系统的 [Tauri 构建工具](https://v2.tauri.app/start/prerequisites/)。

```sh
npm ci
npm run tauri -- dev
cargo test --locked --manifest-path src-tauri/Cargo.toml --no-default-features
```

在对应系统执行打包命令。macOS 安装包输出到 `artifacts/`，Windows 安装包输出到 `src-tauri/target/x86_64-pc-windows-msvc/release/bundle/nsis/`。

```sh
# macOS Apple Silicon
./scripts/package-macos.sh

# Windows x64
npm run tauri -- build --target x86_64-pc-windows-msvc --bundles nsis
```

也可在 GitHub Actions 手动运行 **Desktop installers**，生成两个平台的安装包。安装包面向本地测试。macOS 包使用本地临时签名，Windows 包没有发布签名。

在打包命令的环境中设置 `VITE_RELEASE_PROTOTYPE=1`，即可生成使用示例数据的原型安装包。
