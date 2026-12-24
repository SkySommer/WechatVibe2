# WechatVibe 群聊分析

## Claude 接管基线（2026-12-24）

Claude Code 接管后续开发。本轮只做接管与环境基线，不修改业务功能。

### 环境

- macOS 开发机：mise 管理 Node 24.11.1 与 Python 3.14.11，新增仓库级 `mise.toml` 固定版本（与 `package.json` engines 及 Windows CI 一致）。全局 `python` 经 mise 指向 3.14。
- `.venv` 按锁文件 `--no-deps` 安装；macOS 跳过 4 个 Windows 专属包（`pywin32`、`comtypes`、`uiautomation`、`wechatauto-replica`）。
- 新增 `AGENTS.md`（Claude/Codex 共同开发规范）与 `CLAUDE.md`（指向前者）；`.gitignore` 移出对 `AGENTS.md` 的忽略以便入库共享。

### 测试基线（macOS）

- `npm run typecheck` 通过。
- `npm run test:node` 829/829 通过。
- `npm run test:scripts` 12/12 组通过。修复 3 个脚本测试的 macOS 兼容问题（仅测试夹具，不改产品代码）：macOS `os.tmpdir()` 返回 `/var/...` 而 `/var` 是 `/private/var` 的符号链接，触发更新器/辅助器的符号链接安全校验；夹具统一改用 `fs.realpathSync.native(os.tmpdir())`。涉及 `test-real-client-update-final-ready.cjs`、`test-real-client-update-helper.cjs`、`test-real-client-update-security.cjs`。
- `npm run test:python` 无法整跑：第 2 个文件起依赖 `wechatauto`（Windows 专属）。逐文件扫描 85 个 Python 测试文件：65 通过、20 失败，归因如下：
  - 16 个为 Windows 专属依赖（`wechatauto` 14 个、`win32crypt`、启动器命名互斥体、`ctypes.WinDLL`），macOS 不可跑，属预期；
  - `test_real_backend.py` 账号状态 KeyError，与此前 Linux 记录一致（Windows 未重现），维持已知问题；
  - `test_advisor_boundaries.py` 1/35 失败：macOS BSD `localtime` 对超大时间戳不抛 `OverflowError`，渲染出异常年份而未回落「时间未知」；Windows/Linux 行为正确，不改产品，记录为 macOS 已知限制；
  - `test-launcher-port-selection.py`：`scripts/start-real-client.py` 四处直接读 `lstat().st_file_attributes`（非 Windows 无此属性，先于互斥体检查崩溃）。候选修复为按 `bridge/process_lock.py` 已有的 `getattr(..., 0)` 防护模式处理，待用户批准后下一轮实施。
- Python 测试在 macOS 需 `TMPDIR=/private/tmp`（规避 `/var` 符号链接对 `process_lock.checked_path` 等路径安全校验的影响），已记入 AGENTS.md。

### 遗留问题与下一步

- `scripts/start-real-client.py` 的 `st_file_attributes` 防护（待批准）；`test_advisor_boundaries.py` 的时间戳回落是否加范围上限（涉及产品行为，待讨论）。
- 真实 Windows 10/11 桌面验收仍未做（EXE 启动、真实群聊引用/头像、跳转、加密缓存、模型输出），沿用 Codex 记录。
- Windows 构建继续走 GitHub Actions `Build Windows EXE`，本轮未触发。


## 使用

在 Windows 客户端打开群聊，进入群画像，点击「群聊分析」。默认读取最近 30 个本地自然日，调整日期后点击「更新范围」。点击成员可突出直接关系，点击连线可查看双方统计。点击原话或热点标题可返回原聊天位置。

默认执行本机统计。需要语义分类、称号或文案时，沿用原模型菜单中已启用的 API 模型。点击「本页 AI 分析」并确认本次发送范围。原本地 Laya 不负责生成这些内容。建议先分析话题，再生成人物卡片和趣味总结，以便复用话题与短评。趣味页可切换三种风格。

相同账号、群、模型来源和批次输入复用原加密结果库中的缓存。新增消息后更新范围并再次分析，未变化的批次命中缓存。日期起点或上下文改变可能使多批失效。「重新分析」会跳过本页缓存。取消会停止后续批次，已发出的请求可能仍完成并计费。沿用原有分析缓存清理入口。

## 实现与边界

- M1 已核对群画像、历史分页、原文跳转、模型池、加密结果库及客户端发布清单。独立界面模块位于 chatui/plus，桥接入口位于 bridge/group_plus.py。
- M2 已接入力导向图、排行、社群和总结。引用取消息 XML 作者，@ 按微信特殊空格和唯一显示名识别，同一消息对同一对象计一次。昵称变化、重名及格式缺失会漏计。明确互动权重 1，一分钟内交替接话推测权重 0.25。十分钟静默划分讨论段，用于估算发起与带动。超过 256 个节点抽样估计中介中心性。仅描述聊天互动。
- M3 已接入成员卡片与展开详情，复用可用的画像快照、六维数据和消息情绪。少于 5 条或缺少文字依据的成员不生成称号。原话从本地记录选取。
- M4 已接入话题占比、排行、趋势、词云、偏好热力图、热点时间轴与前十。每批 48 条，附前 5 条上下文，每条最多取前 200 字。跨批同名事件在一小时内尝试合并。未能归类的消息保留在分母中。
- M5 已接入数据奖项、经典片段与三种总结。经典片段从连续窗口抽样，不保证找到全时段最长争论。模型文案需要结合原文判断。
- M6 已检查 Chromium 合成截图并调整首屏图高、深色及窄窗口布局。截图见 assets/plus。界面验证使用合成消息和模拟模型返回，未上传真实记录。

## 验证与下一步

- npm run typecheck 通过。npm run test:node 829 项通过，含新增 11 项及十万条合成消息的统计测试。npm run test:scripts 12 组通过。
- 在 bridge 下使用项目 Python 运行 python -m unittest test_group_plus test_result_store test_api_source_guard test_api_insights.ApiInsightTests，77 项通过。打包与运行时暂存脚本测试另有 11 项通过。新增文件均已列入打包清单。
- Linux 下使用 Python Playwright 和 /usr/bin/chromium 运行 python tests/plus-ui.py 通过。覆盖原成员栏函数、日期空状态、拒绝授权、取消、格式失败重试、页签、筛选、卡片展开和定位回调。复跑会更新截图。
- Linux 完整 npm run test:python 因 wechatauto 依赖 Windows win32ui 中断。扩展运行 test_api_insights 时两个 ProfileOverviewCacheTests 也受该依赖影响。
- 下一步按 [Windows 构建说明](windows-build.md) 解压并启动 WechatVibe.exe。仍需在 Windows 10/11 验证桌面启动、真实群聊的引用和头像、跳转、加密缓存和选定模型的输出。

## 版本管理

本轮在 SkySommer/WechatVibe2 的 codex/group-plus 分支整理 M1–M6 的已有改动，以同仓库 main 为 PR 目标。提交前复跑 TypeScript、11 项群分析 Node 测试、2 项桥接测试和 Chromium 交互测试，均通过。后续每个重要阶段检查差异、运行相关测试、更新本文档、提交并推送独立分支，核对远端 SHA 和同一 Fork 内的 PR。未经指示不合并。

## Windows 云端构建

在 codex/windows-exe 分支将简版工作流替换为 Build Windows EXE。复用原打包及发布脚本，单次构建生成标准版和可选完整版。actionlint 1.7.9、29 项构建相关测试及合成 Chromium 交互验证通过。云端运行结果另行记录。

首轮 Windows 运行 51441432930 已通过环境与下载步骤，在更新交接路径测试失败。改用 Runner 的规范临时目录，保留原路径安全检查及断言。

第二轮 51441943106 通过交接测试，发现群引用消息重复解码。复用已解码的内容，不改变引用作者、消息输出或测试断言。原失败用例和 2 项群分析桥接测试在本机通过。

第三轮 51442655067 发现助手合成 SQLite 测试依赖原有的三元组分类接口。保留该接口，仅在群引用分支复用解码结果。两个原失败用例及群分析测试均通过。

第四轮 51443133531 的 Windows npm test 通过，自动选择推理设备的离线烟雾测试长时间未结束。云端测试改为显式 CPU 并设置 10 分钟失败上限，保留全部断言。actionlint、类型检查及 39 项模型相关测试通过。

第五轮 [51444903029](https://github.com/SkySommer/WechatVibe2/actions/runs/51444903029) 在 Windows Server 2022 x64 成功。构建提交 3d74cdf0ce9f31d8308f4a8e97302111d7123933。npm test 通过（Node 829 项、12 组脚本、Python 套件含原有 2 项条件跳过），本地 Laya CPU 推理、Chromium 合成 UI 测试通过。Linux 单独运行 test_real_backend.py 的 3 项账号状态问题未在 Windows 重现。

已验证 WechatVibe.exe、8,251 个暂存清单文件、双版本 ZIP 和 SHA256，四项 Artifact 已上传，保留 30 天。未在实际 Windows 10/11 桌面启动客户端，未发布 Release。见 [PR #2](https://github.com/SkySommer/WechatVibe2/pull/2)。
