# WechatVibe 群聊分析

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

## 缓存兼容与增量分析

- 审查确认原版 .local/real-client-data 按账号 SHA-256 命名 SQLite。结果按会话、消息 ID、分析版本隔离。profile_state_v1 和 batch_progress_v1 保留情绪、意图、好感度、六维与 MBTI 累计证据；API 的标签、画像、分片账本分别按来源、协议修订、成员和分类器版本区分，画像保留 highwater、after、resume 和分片进度。保护密钥在 .local/real-client-runtime，原地升级沿用原更新器的 .local 搬迁和模型校验。
- 第一阶段完成关系增量计算及话题增量分类。17 项合成 Node 测试通过，包括重叠分页、同名变化、部分批次追加与跨批热点合并。下一阶段接入持久化和首次导入。
- 第二阶段完成首次启动导入。仅在全新便携版默认实例启动服务前提示。关闭原版后选择含 WechatVibe.exe 的可信目录，同一 Windows 用户验证密钥，独立备份至新目录 resources/client/.local/plus-backups，校验数据库、账号与来源后发布副本。默认本地模式，不导入原始微信库或登录凭据，不覆盖已有分析库。迁移后需正常验证微信账号并选择原来源。14 项合成迁移测试及 12 组脚本通过，包括 WAL、模拟系统保护、游标保留和失败回滚。待真实 Windows 验证。
