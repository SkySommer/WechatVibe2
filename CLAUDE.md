# CLAUDE.md

Claude Code 在本仓库的一切开发工作遵守 [`AGENTS.md`](AGENTS.md)（开发规范主文件，两者保持同步）。

要点速记（细则以 AGENTS.md 为准）：

- 目标平台是 **Windows 10/11 x64**；macOS 只做源码开发与合成数据测试，不做 macOS 适配。Windows 构建/完整回归走 GitHub Actions `Build Windows EXE`。
- 固定工具链：Node 24.11.1、Python 3.14（mise 安装）；Python 依赖按锁文件 `--no-deps` 装 `.venv`。
- 不做无关重构；保持架构分层（`docs/backend-architecture.md`）与分析缓存/加密格式兼容；新运行模块必须加入 `scripts/stage-real-client.py` 打包清单。
- 禁止提交真实聊天记录、分析缓存、API Key、签名私钥等个人数据；测试只用合成数据。
- 工作流：同步 `main` → 切 `claude/<topic>` 分支 → 测试通过后更新 `docs/plus-progress.md` → 中文提交、推送、建 PR；未经指示不合并、不发版。
