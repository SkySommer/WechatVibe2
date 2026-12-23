# Windows 10/11 x64 便携版构建

## 运行工作流

1. 进入 [SkySommer/WechatVibe2 的 Actions](https://github.com/SkySommer/WechatVibe2/actions)，选择 **Build Windows EXE**，点击 **Run workflow**。需要仓库写权限及启用 Actions。
2. 在 **Use workflow from** 下选择分支。GitHub 按该分支的提交检出代码，分支中须存在新版工作流及辅助脚本。手动入口在该工作流进入默认分支后可用。合并前，推送到本 Fork 的 codex/windows-exe 分支且涉及工作流、scripts/windows_ci.py 或 bridge/wechat_source.py 时，会自动验证两个包。
3. 版本号可留空，默认取 package.json 的版本。也可输入 1.0.0 这样的三段数字，不带 v、前导零、预发布或路径字符。输入仅更改分发文件名。程序内部名称、版本、更新校验均沿用源码。
4. 默认只生成标准版。勾选「同时生成含 Laya 模型的完整版」会额外生成完整版。点击运行后，在任务详情核对分支和提交。工作流只有读取仓库的权限，不签名、不发布 Release、不合并分支。

## 下载与启动

打开成功运行的 Summary，找到 Artifacts。产物保留 30 天。网页下载可能在分发 ZIP 外再套一层同名 Artifact ZIP，请先解开外层。

| Artifact | 内容 |
| --- | --- |
| Windows-x64 | WechatVibe-Plus-v1.0.0-Windows-x64.zip，保留 API 和应用内模型下载 |
| Windows-x64-Full | WechatVibe-Plus-v1.0.0-Windows-x64-Full.zip，含已校验的 Laya 模型 |
| SHA256 | SHA256SUMS.txt，记录本次分发 ZIP 的 SHA-256 |
| build-reports | 测试和构建日志、原打包脚本生成的验证报告。失败时仅包含已生成的文件 |

在分发 ZIP 所在目录打开 PowerShell，运行以下命令。将结果与 SHA256SUMS.txt 中对应文件的值核对，大小写不影响比较。

```powershell
Get-FileHash -Algorithm SHA256 -Path .\WechatVibe-Plus-*.zip
```

校验一致后将分发 ZIP 解压到可写短路径，例如 D:\WechatVibe。保留整个 win-unpacked 目录，运行其中的 WechatVibe.exe。无需另装 Node、Python 或 Electron。标准版可在应用中下载 Laya 或沿用原 API 模型配置。完整版内置本地模型，生成式 API 分析仍需用户配置及授权。此处为未签名便携包，遇到安全提示请先核实仓库来源、提交及哈希。

## 构建与检查

工作流使用 windows-2022 x64、Node 24.11.1 和 Python 3.14。npm ci 执行 Electron 安装钩子。项目虚拟环境按锁文件用 --no-deps 安装，WECHATVIBE_PYTHON 与 PATH 指向该环境，Node LICENSE 使用仓库固定副本。缓存 npm、pip 下载及 Laya 和 OpenCode 文件。原安装器再次校验模型及助手文件。即使只要标准版，原始暂存流程仍要求完整模型。

npm test 已包含 typecheck、Node 群分析用例、脚本和 Python 回归。随后使用原生 CPU 推理接口执行本地模型测试（限时 10 分钟）及独立 Playwright 环境中的合成聊天交互测试。npm run build:portable 内部重建助手 UI。scripts/windows_ci.py 只接受本次新增且验证报告一致的唯一 build-* 目录。原脚本比对暂存与最终树、脚本哈希和 app.asar，辅助脚本检查 x64、运行时、资源及群分析文件。scripts/build-windows-release.py 检查私有文件、内部版本、ZIP 结构与 CRC，默认剔除 .models，加 --with-model 时验证完整模型。仅上传分发包、校验和与指定报告。

## 常见问题

- 看不到按钮时，检查默认分支是否包含工作流、当前账号权限以及 Fork 的 Actions 设置。选中不含新版工作流的旧分支无法手动运行。
- 依赖、模型或助手下载失败时，查看首个失败步骤的 HTTP 状态、固定版本和哈希。网络异常可重新运行，缓存损坏时删除对应 Actions 缓存再试，保留所有校验。
- 缺少 python314.dll、运行库、Electron 或 Node LICENSE 时，核对 setup-python 的 x64 基础安装、npm ci 输出和仓库 licenses 目录。避免从其他电脑复制未知 DLL。
- 测试失败时查看 build-reports 中对应日志。尚未产生报告的早期失败请查看 Actions 步骤日志。若提示构建目录不唯一，检查是否有其他进程并发创建 build-*，不要手动选最新目录。
- 云端使用合成数据，不需要微信账号或付费密钥。真实 Windows 10/11 上的 EXE 启动、微信登录态、真实会话、头像、模型下载与外部 API 行为须人工验证。请勿上传个人配置、密钥或聊天数据库。
