# WechatVibe2 开发规范（Agent 共同守则）

本文件是 Claude Code 与 Codex 共同遵守的开发规范。Claude Code 侧的入口文件 `CLAUDE.md` 直接引用本文件，两者保持一致；修改任一文件时必须同步另一个。

## 项目定位

- WechatVibe2 是基于 WechatVibe Windows 客户端（上游 tswawa/WechatVibe，v1.3.6）的二开项目，此前由 Codex Cloud 开发「群聊分析 Plus」等功能，现由 Claude Code 接管后续迭代。
- **目标运行平台始终是 Windows 10/11 x64**。开发环境是 macOS，只做源码开发、单元测试与模拟数据测试；**不做 macOS 适配**，不为了在本机运行而改动 Windows 专属路径（win32ui、注册表 MIME、`xwechat_files` 等）。
- Windows 构建、打包与完整 `npm test` 回归由 GitHub Actions（`Build Windows EXE` 工作流）完成，见 `docs/windows-build.md`。

## 必读文档

| 文档 | 内容 |
| --- | --- |
| `docs/backend-architecture.md` | 后端分层、模块职责与依赖边界（改动 bridge/electron 前必读） |
| `docs/plus-progress.md` | 群聊分析 Plus 开发进度、验证结果与遗留问题 |
| `docs/testing.md` | 测试客户端（合成数据）说明 |
| `docs/windows-build.md` | Windows 云端构建流程 |
| `docs/pr-integration-acceptance.md` | 功能验收边界 |
| `CHANGELOG.md` / `docs/releases/` | 历史版本改动 |

## 环境与命令

- 固定版本：Node.js **24.11.1**、Python **3.14**（见 `package.json` engines）。仓库根目录的 `mise.toml` 已固定这两个版本，`mise install` 后进入目录自动切换；全局 `python` 也应通过 mise 指到 3.14。
- Python 依赖按 `python-requirements.lock.txt` 以 `--no-deps` 安装到项目 `.venv`，脚本通过 `scripts/run-project-python.py` 或 `WECHATVIBE_PYTHON` 选择解释器。**macOS 上需跳过 4 个 Windows 专属包**：`pywin32`、`comtypes`、`uiautomation`、`wechatauto-replica`（仅真实微信读取使用）。
- **macOS 的 `os.tmpdir()` 返回 `/var/...`，它是 `/private/var/...` 的符号链接**，会触发多处路径安全校验（符号链接检查）失败。跑测试前统一设 `TMPDIR=/private/tmp`，测试夹具代码则统一使用 `fs.realpathSync.native(os.tmpdir())` 作为临时目录基路径（Node 侧已修复 3 个脚本测试；Python 侧不改源码，仅依赖 TMPDIR 覆盖）。
- 本机验证命令（按范围选择，不必每次全跑）：

```sh
npm run typecheck        # tsc --noEmit（最快，先跑）
npm run test:node        # Node 主测试（tests/*.test.ts|cjs）
npm run test:scripts     # 桌面/打包脚本测试
npm run test:python      # Python 回归（wechatauto 相关用例在非 Windows 上会条件跳过或失败）
npm test                 # 以上全部
```

- 桥接单项测试：在 `bridge/` 下用项目 Python 运行 `python -m unittest test_<module>`。
- 群聊 UI 交互测试 `python tests/plus-ui.py` 需要 Chromium + Playwright，可在本机跑（用合成数据）；真实微信读取路径只能靠 Windows 验收，不要伪造。

## 架构与兼容性红线

1. **不进行无关重构**。保持原项目功能、架构及分析缓存兼容性；不改加密结果库格式、缓存作用域键（账号/会话/模型来源/版本）和已发布数据读取兼容。
2. **分层边界**（详见 `docs/backend-architecture.md`）：纯契约模块不反向依赖服务、存储或进程适配器；导入模块不得在导入时启动数据库、模型或网络请求。`real_backend.py`、`electron/api-insights.ts` 等旧导入路径只保留兼容导出，不承载新业务。
3. **新增运行模块必须加入 `scripts/stage-real-client.py` 的显式打包清单**，否则 Windows 运行包会缺文件。
4. 修改词库时保留既有 ID，改 `scripts/*-source.json` 后运行 `npm run catalog:generate`。
5. 模型画像、消息标签的重试次数、批次上限、上下文预算等参数各有独立策略（见架构文档），不得把不同任务的参数混用。

## 数据安全红线

- **严禁提交**：真实微信聊天记录、真实账号数据库、分析缓存（`.local/`、`.models/`、`.venv/` 等，已在 `.gitignore`）、API Key、Ed25519 签名私钥或任何个人数据。
- 测试一律使用合成数据（`npm run start:test`、`tests/` 与 `bridge/test_*.py` 中的合成夹具）。日志、截图与 PR 描述中不得出现真实姓名、账号和对话。
- Release 签名私钥只在发布端使用，不进入源码或应用包。

## Git 工作流

1. 开发前先同步：`git checkout main && git pull`。
2. 从最新 `main` 切出独立开发分支，命名沿用现有风格：`claude/<topic>`（Codex 用 `codex/<topic>`）。
3. 完成后：跑相关测试 → 更新 `docs/plus-progress.md`（迭代内容、技术决策、测试结果、遗留问题）→ 提交（中文 conventional 风格，如 `feat(群画像): ...`、`fix: ...`、`docs: ...`）→ 推送 → 在本 Fork 内对 `main` 创建 PR。
4. **未经用户明确指示不合并 PR、不发布 Release、不动 tag**。
5. 提交信息与 PR 描述使用中文，与仓库现有风格一致。

## 进度文档维护

- 每次迭代在 `docs/plus-progress.md` 追加或更新对应小节：修改内容、技术决策、测试结果（含具体数字）、遗留问题与下一步。
- 两个 Agent 共用该文档；写入时注明分支/PR 与验证环境，避免覆盖对方的记录。
