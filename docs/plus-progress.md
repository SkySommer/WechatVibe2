# WechatVibe 群聊分析

## 使用

添加群会话不会自动开始画像分析。在 Windows 客户端打开群聊，进入群画像，通过「开始分析」启动该群的画像读取与分析，侧栏同一按钮或「结束分析」停止；停止期间不能重复启动，等待任务排空后可从断点继续。点击「群聊分析」打开四页弹窗：默认读取最近 30 个本地自然日，调整日期后点击「开始分析」（已有结果时为「更新范围」）。再次进入时直接加载缓存，不重复读取或调用模型。点击成员可突出直接关系，点击连线可查看双方统计，点击原话或热点标题可返回原聊天位置。

默认执行本机统计。需要语义分类、称号或文案时，沿用原模型菜单中已启用的 API 模型。点击「本页 AI 分析」并确认本次发送范围。原本地 Laya 不负责生成这些内容。建议先分析话题，再生成人物卡片和趣味总结，以便复用话题与短评。趣味页可切换三种风格。弹窗内的「结束分析」会同时停止该弹窗接管的读取与模型批次；关闭弹窗也视为停止自己启动的任务，切换会话、页面或模型来源后仍生效。

相同账号、群、模型来源和分析版本复用原加密结果库中的缓存。新增消息后更新范围并再次分析，仅处理新增消息；无新增时只核对末尾重叠页，模型请求为零，更早消息的静默修改不保证被发现。「重新分析」会跳过本页缓存。停止会保存已完成批次与读取断点，已发出的单个模型请求可能仍完成并计费。沿用原有分析缓存清理入口。

## Claude 迭代（2026-12-24，feature/claude-development）

### 内容

- 合入 Codex WIP（`codex/group-analysis-control` 0899670）：四页分析的持久化缓存（`bridge/group_snapshots.py`，数据写入 `group_plus_v1` 加密表）、增量处理（`chatui/plus/resume.js` 及四页 `checkpoint`）、群画像启停控制（`backend_service.py` 的 `group_turn`/`group_provider`/`_stop_group`、`cachedOnly` 只读缓存路径）。
- 修复交接文档遗留问题 1：`renderMembers` 的 `host.stop` 放宽为只需同一微信账号，弹窗关闭即停止自己接管的任务，切走会话、页面或模型来源不再漏停；「尚未开始分析」给出停止中的明确提示（056abec）。
- 界面测试新增「切走会话后关闭弹窗必须停止」场景；`.gitignore` 增加 `.ui-venv/`。
- 版本升至 1.4.0，更新 `CHANGELOG.md` 与本文件。

### 验证（Windows 11 x64 本机）

- `npm test` 全量通过：typecheck + Node 测试（含新增 group-task-control、plus-resume 共 19 项 plus 相关用例）+ 12 组脚本测试 + Python 全量回归（含 `test_group_control`、`test_group_snapshots`、`test_group_plus` 12 项）。
- `.ui-venv`（Playwright 1.58 + Chromium headless shell）运行 `python tests/plus-ui.py` 通过，覆盖缓存加载、停止、断点、四页切换、成员栏生产路径。
- 交接文档遗留问题 2–4 经现有合成测试核对：停止后排空与重启（test_group_control）、缓存隔离与清除、旧画像/标签复用、首次进入零模型调用（test_group_snapshots）。

### 遗留

- 增量核对只校验尾部重叠页（设计边界，已写入更新日志）。
- 应用内更新通道仍指向上游 tswawa/WechatVibe Releases，本次迭代未改动，需单独决策。
- 真实微信 4.2.0.53 的实机验收（真实群聊引用、头像、加密缓存）待用户在打包版上确认。

## Claude 迭代（2026-12-25，claude/group-analysis-api-fix）

### 修复：API 群聊分析在思考型模型下必然报错

- 现象：激活 anthropic 协议（如智谱 GLM）后执行四页分析，请求稳定返回 503 `output-truncated`。
- 根因：`group_plus.py` 硬编码 `maxOutputTokens=2048`，思考型模型的推理计入该预算，正文输出前即被截断；`analysis_server.ts` 的 `model:generate` 校验同样封顶 2048。
- 修复（沿用画像分类器的既有方案）：非 anthropic 协议不再发送输出上限（交由服务商默认值）；anthropic 按上下文窗口放大（`max(4096, min(32768, contextTokens // 2))`）；`node_analysis.model_generate` 支持 `None` 上限并在 wire 上省略字段；`analysis_server.ts` 校验放宽到与 `generateStructured` 一致的 1–32768；顺带剥离 chat_completions 网关内联的 `<think>` 段。缓存摘要不含上限值，已缓存批次不受影响。
- 验证：本地 mock API（anthropic 形态、思考占预算）复现 503 → 修复后同一场景 200 正常返回；`test_group_plus` 新增预算与 `<think>` 回归用例；全量 `npm test` 通过。

### 修复：模型输出的常见形状偏差导致前端格式校验失败（实机反馈追加）

- 现象：修复 output-truncated 后，用户在 GLM 下仍看到「分析失败…」且无状态码后缀——错误发生在前端格式校验层而非 HTTP 层。
- 容忍常见形状（沿用 1.2.x「画像容忍常见输出形状」先例）：话题/事件/引用编号接受数字字符串（`"ids": ["1","2"]`）；角色卡 `index`/`quote` 同样接受数字字符串；趣味经典语录编号经 `Number` 归一。
- `group_plus.py`：JSON 解析失败时尝试提取夹在前后缀文本中的 JSON 值；最终失败时报错携带输出前 120 字符（仅本地 UI 显示，不落日志）。
- 错误可见性：`api()` 对所有非 2xx 解析响应体（`error.code`/`error.serverMessage`，503 preparation 语义不变）；四页弹窗失败文案附带具体原因（格式错误文本 / 服务端消息 / 状态码），不再一律显示通用文案。
- 验证：`test_group_plus` 新增字符串编号回归；`plus-topics` 新增字符串编号与引用解析用例；plus 相关 Node 测试 20/20 通过，桥接 13 项通过，全量 `npm test` 通过。

### 修复：GLM 批次响应时间超过 model:generate 的 180 秒预算（实机反馈追加）

- 现象：错误详情显示 `(timeout)`——思考型模型一批话题分类的响应时间超过 `model:generate` 固定的 180 秒响应预算（Node 连接器本身不限时，限制在 Python 侧）。
- 修复：`model:generate` 响应预算放宽到 270 秒，与画像分类（同为「思考型模型 + 结构化 JSON」批次）对齐；guidance 240、其余命令 180 保持不变。
- 验证：桥接测试 96 项（含 group 三套与 api_workers/insights）通过；全量 `npm test` 通过。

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

## Claude 迭代（2026-12-27，claude/plus-shared-data-layer，三层架构阶段 1）

依据 `.local/audit/WechatVibe-群聊分析架构审计报告.md` 与《架构升级计划》，实施「统一数据层与跨模型共享」阶段：群聊四页的标准化消息页、基础统计与读取断点不再按模型来源隔离，切换 API 模型后复用已有读取与统计，只重跑目标模型尚未完成的语义任务。

### 内容

- 共享检查点命名空间（`bridge/group_snapshots.py`）：`stats`/`pending`/窗口指针改存 `shared:plus` 身份下（常量 `SHARED_GROUP_SOURCE` 位于 `bridge/backend_contracts.py`）；四页 AI 结果（network/roles/topics/fun/comments）仍按 `源ID:plus` 隔离，键路径与旧摘要基数不变，旧缓存继续可读。
- 统一标准化消息层（`bridge/result_store.py`）：新增 `group_messages_v1`（按稳定消息 id 去重，含 content_hash，只收模型无关字段，情绪/意图标签永不入库）与 `group_message_inventory_v1`（覆盖水位）；`pending` 保存改为行入表 + 状态检查点，`resume`/`open` 从表按时间窗重建页（新块在前、块内按时间正序，兼容 worker 既有消费顺序）。
- 标签与共享数据解耦：`chatui/plus/resume.js` 的 collect 不再逐页读取标签；新增 `attachLabels`（每 200 条一批）在生成阶段按当前来源统一附加情绪/意图；`chatui/plus/index.js` 传给 worker 的 roster 剥离成员画像，保证共享统计不含任何来源数据。
- 旧缓存兼容：共享层未命中时回退读取旧的按源检查点（只读不写回）；`pending` 显式重置写入墓碑，避免回退 resurrect 旧页。
- 清理语义：`clear_analysis_cache`（按来源清除）天然不触碰 `shared:plus`；`clear_scope`（按会话清除）现在连同共享检查点一并清除（`bridge/result_store.py`）。消息表属聊天数据副本，两种清除均保留。

### 验证（Windows 11 x64 本机）

- 新增 `bridge/test_group_shared_layer.py` 6 项：跨源统计复用、pending 行入表/去重/剥离标签/时间窗重建、重置墓碑、按源清除保留共享层、AI 结果按源隔离、旧格式统计回退。
- Python 全量 952 项：950 通过；2 项失败（`test_backend_layers` 层边界扫描 `backend_service` 含 `connect`、`test_analysis_scope_reset` 串行化计时）经干净 main 基线（worktree 8ef200d）复跑确认为主干既有问题，与本轮无关。
- Node 全量（设 `WECHATVIBE_PYTHON` 指向 venv）838 项全部通过；`tests/plus-resume.test.cjs` 按新契约更新（collect 零标签读取、attachLabels 全上下文附加）。
- `npm run typecheck` 通过。

### 遗留

- 旧检查点若含历史标签数据（升级前写入），在共享统计回退读取时原样呈现，重新分析一次即被无标签版本覆盖。
- 2 项主干既有测试失败未在本轮处理；`group_snapshots` 模块直连 SQL 的模式系沿袭既有代码，后续可下沉仓储层。
- 本阶段为三层架构第 1 步；后续阶段（第一层预处理服务化、第二层轻量批量、第三层 Agent、增量与缓存、UI 与构建）另行迭代。

### 阶段 2 追加（同分支，第一层预处理）

- `bridge/result_store.py`：标准化消息层新增 SQL 侧预处理——`group_messages_search`（FTS5 全文检索，中文逐字分词短语匹配，无 FTS5 环境自动降级 LIKE）、`group_member_aggregates`（按成员的条数/首末时间/类型分布/24 小时时段直方图，固定 UTC+8，与 `history_browser.date_bounds` 一致）、`group_reply_pairs`（回复关系对计数）。数据源为共享消息表，不依赖任何模型；供后续 Agent 按需查询与增量影响标记使用。
- `bridge/test_group_shared_layer.py` 新增检索/聚合/回复对测试；Python 全量 953 项中 951 通过，仅剩主干既有的 2 项失败（见上）。

### 阶段 3 追加（同分支，第二层轻量模型路由）

- 轻量模型档（镜像既有 assistantProfileId 旁路）：`bridge/model_source.py` 新增 `lightProfileId` 持久化、`set_light_profile`/`light_selection`，`public()` 暴露该字段；`POST /api/model-source/light` 配置（`bridge/real_http.py`、`backend_service.model_source_light_select`）。
- 分层路由：`bridge/group_plus.py` 按 `tier:"light"` 把高频键（`topics-v1`，`LIGHT_KEYS`）路由到轻量档案；缓存与检查点身份跟随实际执行源——**切换重型模型不再作废轻量层的话题结果**；轻量档案未配置/未存密钥时回退当前源。`bridge/group_snapshots.py` 中话题检查点身份同步按源解析（`LIGHT_FEATURE_KEYS`）。
- 前端：`chatui/plus/index.js` 对轻量键附加 `tier`（配置了轻量模型才发送）；`chatui/app.js` host 暴露 `lightSourceId`。配置入口 UI 留待界面阶段。
- 验证：`test_group_shared_layer` 新增 2 项（轻量路由与缓存身份、话题检查点跟随轻量源）；`test_model_source` 契约更新（`lightProfileId` 字段）。Python 全量 955 项 953 过（仅剩主干既有 2 项），Node 全量 838 项全绿，typecheck 通过。

### 阶段 4 追加（同分支，第三层 Agent 编排）

- 受控查询面（`bridge/agent_tools.py`）：`AgentQueries` 封装 5 个硬上限工具——`overview`（总量/成员数/每日计数）、`member_stats`、`reply_pairs`、`search_messages`（≤30 条/查询长度≤64 字）、`member_profiles`（已保存画像摘要），整个运行共享 6 万字符结果预算，超限抛 `BudgetExhausted` 并在循环内转为「请基于已有信息作答」提示。只读共享消息层与既有分析结果，绝不直读微信库。
- 编排循环（`bridge/group_agent.py`，`POST /api/group-agent`）：协议无关的有界工具循环——每轮模型返回一个 JSON（`queries` 或 `answer`），后端执行查询并回灌，最多 6 轮；沿用 group_plus 的租约/epoch/防注入纪律，运行在当前（重型）模型上。容错解析抽为 `group_plus.parse_model_json` 复用。
- 新增仓库查询 `group_message_overview`（总量 + 最近 60 天每日计数，固定 UTC+8）。
- 验证：新增 `bridge/test_group_agent.py` 4 项（查询面与上限、两轮循环到答案、预算耗尽与轮次上限、请求校验）；Python 全量 959 项 957 过（仅剩主干既有 2 项）。

### 阶段 5 追加（同分支，界面与反馈闭环）

- Token 用量记账：`group_usage_v1` 按源×功能累计执行批次（缓存命中不记账），`open` 响应带回 `usage`；按源清除/按会话清除同步清账（usage 行存裸源 id，清理条件含精确匹配）。
- 设置界面：API 配置区新增「轻量模型（话题等高频批次）」选择（`chatui/index.html` + `chatui/app.js` 的 `syncLightProfileSelect`/`setLightProfile`，变更即写 `/api/model-source/light` 并刷新模型快照）。
- 四页弹窗（`chatui/plus/index.js`）：新增缓存元信息行（统计有无、已缓存页签、累计 Token、轻量模型标注）与「深度分析」入口（输入指令 → `/api/group-agent` 有界循环 → 渲染回答，可随时结束分析）；controls 同步禁用新控件。
- 验证：`tests/plus-ui.py` Playwright 全场景通过（修一处 harness 沙箱兼容——host 的轻量模型名改从快照 profiles 解析，不引用未注入的 modelProfiles）；Node 全量 838 项全绿；index/app/resume 语法校验通过；Python 组套件 23 项（含新增 usage 记账 1 项）全过。

### 验收反馈修复（同分支）

- 话题热点：向后扩展时间窗（如 12.16–12.26 已分析后扩到 11.26–12.26）现在复用已分析的尾部标签，仅对新增的更早时段发起批次；尾部话题名不泄漏进新批次的上下文，事件跨窗续接（`chatui/plus/topics.js` + 回归测试）。
- 深度分析结果增加关闭按钮（902fc5f）。

### 验收反馈第二轮（同分支）

- 话题热点复用升级为任意重叠范围：prior 标签按消息 id 全量对账（不再限于首/尾连续段），批内过滤已标注消息，洞状历史（多段旧窗口并存）同样只分析未标注部分；prior 话题名不进入新批次上下文（`chatui/plus/topics.js` + 洞状覆盖回归测试）。
- 用量前端可见：设置 → 分析缓存卡片新增「四页 N · 入X/出Y」计数（`result_store.analysis_cache_sources` 新增 plusCount/usage 字段）；四页弹窗元信息行悬停显示分功能用量明细。

### 阶段 6 追加（同分支，成员阶段性摘要）

- 新增 `chatui/plus/summaries.js`：按成员×窗口生成结构化阶段摘要（内容 ≤160 字 + 证据样本消息 id），成员键未变化即复用缓存，5 人/批逐批检查点；走 `key=member_summaries`、纳入轻量模型路由（`group_plus.LIGHT_KEYS`、`group_snapshots.LIGHT_FEATURE_KEYS`/`FEATURES`）。
- 四页弹窗新增「成员摘要」按钮：生成后在结果区渲染成员摘要列表（可关闭）；成员摘要供 Agent `member_profiles` 工具读取（`agent_tools` 返回最近保存的摘要及证据）。
- 测试：新增 `tests/plus-summaries.test.cjs`（增量跳过/分批/证据映射/排除规则/格式校验）与 `test_group_agent` 摘要读取断言；`test_group_snapshots` 改为显式排除 fun（FEATURES 追加成员摘要后原 `[:-1]` 切片假设失效）。Node 全量 842 项、Python 全量 960 项中 958 过（仅剩主干既有 2 项），Playwright 全场景通过。
