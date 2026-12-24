# WechatVibe2 群聊分析迭代交接

本文补充 [开发进度](plus-progress.md)。当前按用户要求暂停开发，仅记录现场。收到继续开发的指示后再修改源码、提交或构建。

## 先确认你拿到了工作区

**本轮代码仅在 Codex 工作区，GitHub 上没有这些改动。** 直接克隆 Fork 只能拿到基线。请在保留未提交和未跟踪文件的同一工作区接手，或先取得包含这些文件的工作区副本。单独导出普通 `git diff` 会漏掉 6 个新增文件。

- 仓库为 [SkySommer/WechatVibe2](https://github.com/SkySommer/WechatVibe2)，当前路径为 `/workspace/WechatVibe2`。
- 本地分支为 `codex/group-analysis-control`，HEAD 为 `f77f71b62efd717d026dc498986241cf935ecbf8`，从当时的 `origin/main` 创建。当前没有本轮提交、推送、PR 或合并。
- 用户要求移除旧方案。[PR #3](https://github.com/SkySommer/WechatVibe2/pull/3) 已关闭，`codex/cache-continuity` 本地和远端分支已删除。不要恢复旧分支的首次启动导入、跨安装迁移或备份功能。
- 接手时先运行以下只读命令。交接文档写入前有 16 个已跟踪文件被修改、6 个新增文件未跟踪。若只有本文而没有下列源码，请先找回工作区。

```bash
git status --short --branch
git rev-parse HEAD
git diff --stat
git ls-files --others --exclude-standard
```

## 本轮边界

只优化四项群聊分析的持久化和增量处理、群画像任务启停，并完成版本更新、回归测试和 Windows x64 打包。保留原客户端、聊天读取、模型配置、账号验证和数据保护。测试只用合成数据及模拟模型。不得上传聊天记录、密钥、数据库或本地配置。

## 已写入工作区的实现

| 范围 | 入口和当前行为 |
|---|---|
| 群画像后端 | `bridge/backend_service.py` 复用会话选择和 requested 状态。已注册群需在当前进程显式开启。用 `group_turn` 跟踪执行中的任务，`group_provider` 绑定当前独占的模型工作进程，`_stop_group` 关闭后续调度、更新失效标记并尝试取消请求。不能即时取消时等待任务退出。 |
| 接口与缓存 | `bridge/real_http.py` 支持画像查询 `cachedOnly=1`、群分析历史读取 `groupAnalysis=1` 和 `POST /api/group-plus/cache`。`bridge/group_plus.py` 处理经授权的模型批次。`bridge/result_store.py` 补充本地来源缓存清理。 |
| 恢复和断点 | 新增 `bridge/group_snapshots.py`。复用账号库已有的 `group_plus_v1` 与 ResultStore 加密机制。读取 `batch_progress_v1`、`profile_state_v1`、`api_portrait_v1` 和 API 消息标签，只取当前来源及匹配版本的结果。没有新建数据库。 |
| 群画像界面 | `chatui/app.js`、`chatui/view-state.js`、`chatui/index.html`、`chatui/style.css`。群聊添加后跳过自动预载，画像优先读缓存。通过 `requestConversationAnalysis` 和 `/api/conversation-selection` 启停，轮询 `stoppingSessions`。四页单独开启时使用 plus 状态，避免同时启动上层画像和后台扫描。 |
| 四页分析 | `chatui/plus/index.js` 打开时先恢复最近范围和结果。新增 `chatui/plus/resume.js` 保存历史页与游标，手动更新时核对缓存尾部。匹配后仅处理新增消息，失配时回读所选范围。`worker.js`、`network.js` 处理网络增量，`topics.js`、`roles.js`、`fun.js` 处理分类、成员卡、文案和批次断点。 |
| 打包 | `scripts/stage-real-client.py` 已加入 `group_snapshots.py`、`resume.js`。当前版本仍为 1.3.6，尚未更新 `package.json`、`package-lock.json` 和 `CHANGELOG.md`。 |

缓存接口使用 `open`、`labels`、`save` 三种操作。账号、群、来源、分析版本、时间范围、各页版本与趣味文风参与隔离。读取进度保存在 `pending`，统计完成写入 `stats` 并清除临时页。语义结果由前端核对快照 token、消息数量及末条 ID。扩展截止日期时可尝试继承同起始日的旧快照。原画像没有保存完整互动证据，首次手动分析仍需读取缺失的原始消息。打开页面和主动检查更新是两条不同路径。

## 接手后优先检查

1. **弹窗关闭后可能遗留任务。** `chatui/app.js` 的 `renderMembers` 传入 `host.stop`，目前先判断 `valid()`。切换群、模型或退出画像会让该判断失败，`chatui/plus/index.js` 的 `dialog.onclose` 即使发现自己拥有任务也可能无法停止。建议核对原账号、原群和任务归属后停止，防止误停新账号或后来启动的任务。补测手动关闭、切换会话、模型切换和启动中立即停止。
2. **确认停止已生效。** 检查弹窗和上层对 `stoppingSessions` 的处理是否一致。确认停止期间不能重复启动，旧请求返回后不会继续发起模型请求或翻页。重点测试不可取消的提供方、后台扫描、同群快速连点和多个群同时运行。
3. **核对缓存边界。** 检查跨日恢复未完成分页、同起始日延长截止日期、旧消息编辑或撤回、空群、成员重名和一次分析失败后其余三页的恢复。尾页核对不保证发现更早的静默修改。当前缓存 POST 上限 128 MiB，完整统计快照仍包含消息，需用大规模合成样本检查内存、写入时间和界面响应。
4. **检查兼容性。** 用合成旧库核对群整体和成员画像、标签、原始进度游标、来源切换及重启后的结果。首次进入不可自动调用模型。点击更新且没有新消息时允许核对尾页，模型请求应为零。保留现有加密和版本校验。

## 已有测试证据与复跑方式

中断前的 Linux 记录显示 TypeScript 检查、12 组脚本和一次 829 项 Node 回归通过。该 Node 运行早于新增测试全部写完。Python 的 `test_group_control`、`test_group_snapshots`、`test_group_plus` 合计 12 项通过。Chromium 合成页面早期运行通过。另一次桥接回归有 2 项受 Linux 缺少 `win32ui` 影响。**最终工作树尚未完成全量回归。**

新增且未跟踪的四个测试文件为 `bridge/test_group_control.py`、`bridge/test_group_snapshots.py`、`tests/group-task-control.test.cjs`、`tests/plus-resume.test.cjs`。另有已跟踪的 `tests/plus-ui.py` 被修改。前文所述两个新运行模块也必须随工作区交接。

从仓库根目录按以下方式复跑。Python 测试使用项目虚拟环境，界面测试使用安装了 Playwright 和 Chromium 的环境。界面测试会重写 `docs/assets/plus/`，请先检查是否已有改动，避免覆盖他人的文件。

```bash
npm run typecheck
node --test tests/group-task-control.test.cjs tests/plus-*.test.cjs
(cd bridge && ../.venv/bin/python -m unittest test_group_control test_group_snapshots test_group_plus)
python tests/plus-ui.py
npm run test:node
npm run test:scripts
git diff --check
```

## 版本、PR 和 Windows 交付

- 完成修复及验证后再确定新版本号，更新根包版本、锁文件根条目和更新日志。按阶段检查变更、测试、更新 `docs/plus-progress.md`、提交并推送独立分支。只向自己的 Fork `SkySommer/WechatVibe2:main` 创建 PR，不向上游提交，不直接修改 main。
- 复用 [Windows 构建说明](windows-build.md) 和 `.github/workflows/build-windows.yml`。分支推送后从 Actions 选择该分支，或执行 `gh workflow run build-windows.yml --repo SkySommer/WechatVibe2 --ref codex/group-analysis-control -f full=false`。如需同时生成含模型包，选择 `full=true`。
- 核对运行的提交 SHA、完整 npm test、离线推理、合成界面测试、EXE、运行时及新增模块、ZIP 和 SHA256。失败时按日志修复重跑，不跳过校验。
- **本轮尚未触发 Windows 构建，没有新版下载地址，也未实机启动。** 旧记录中的构建产物不能作为本轮验证。最终报告分别列出分支、最新 SHA、推送状态、PR、合并状态、构建及下载地址和 Windows 10/11 实机验证状态。
