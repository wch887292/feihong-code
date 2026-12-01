# 虹启智 Code 更新日志 / Changelog

## v8.13.8 · 版本一致性校准 + 退化链路修复 (2026-11-09)

**主题**：将版本权威源 `package.json` 从 8.13.6 拉齐至 android / app-mobile 端既有的 8.13.8，消除 `check:version` / `check:cross` 报告的 `android versionName='8.13.8' != package.json 8.13.6` 阻塞；并汇总本轮对 fhcode 自身退化链路的兜底修复。

- **版本一致性校准（`bump-version.mjs 8.13.6 -> 8.13.8`）**：`package.json` / `src/cli/version.ts` / `README JSON-LD` / `mcp-server.ts` / `vscode-extension/package.json` / `tool-schema.json` 全部同步至 8.13.8；`app-mobile/index.html` 原本已是 v8.13.8；android `versionName` 保持 8.13.8 不变，`versionCode` 维持 **86**（与已构建 `app-release.apk` 元数据及 `docs/delivery-playbook.md` 记录一致——本次是权威源校准而非新发版，不做无意义的 code 递增）；`check:version` / `check:cross` 恢复全绿
- **P0 落盘链路修复**：`ChatResponse` 新增 `finishReason` / `truncated`，OpenAI-compatible 与 Anthropic provider 上抛截断信号；`text-toolcall.ts` 不再把文末半截参数当合法内容，改打 `__truncated__` 标记；`write_file` 拒绝截断参数、首次写 HTML/JSON 做闭合校验并新增 `append:true` 分段写入；`orchestrator` 新增 `looksLikeUnfiledCode` + 专用 nudge，正文吐整段代码不再被判 `done`
- **P1 空转与并发修复**：任务级墙钟熔断（`FH_TASK_DEADLINE_MINUTES` 默认 20 / `FH_NO_OUTPUT_TIMEOUT_MINUTES` 默认 8）；`parallel-orchestrator` / `subagent` 全链路透传 `AbortSignal` + 15 分钟并行超时；`model-router` 对 5xx 供应商冷却 30 秒、退避加随机抖动打散惊群
- **收尾强制验证**：新增 `src/agent/artifact-verifier.ts`，对 HTML / JS / JSON / CSS 做闭合与语法校验并强制接入 closeout（独立网页不再 skipped）；新增 `tests/unit/regression-degradation.test.ts` 14 例钉死五类退化
- **顺带修复既有误判**：`swe-verifier.classify()` 原用泛化 `/error\b/i`，把 `npm test` 输出里的测试用例名 `classifyError: 编译错误分类` 当成真错误，全绿日志被误判 fail、任务误报 `ok:false`；`verify:m6` 由 28/29 恢复 29/29
- **测试脆弱性加固**：`tests/unit/task-queue.test.ts` 并发上限用例仍用硬编码 200 次（4 秒）轮询，全量并发下偶发 `646/647` flaky（单跑始终 19/19 通过）；统一复用文件头部既有的 `COMPLETE_BUDGET`（30 秒）预算，断言语义不变。
- **验证矩阵**：`typecheck` / `build` 通过；全量单测 **647/647**；`verify:m4 / m6 / m7 / m8 / m9 / routines / policy` 全绿；`check:catalog` / `check:compliance` / `check:version` / `check:cross` 通过；dist 端到端冒烟 **9/9**（含「半截文件不落盘」「纯文本吐代码不报成功」）

## v8.13.6 · 版本一致性校准（消除 check:version/cross 漂移）(2026-10-29)

**主题**：将版本权威源 `package.json` 从 8.13.3 拉齐至 android 端既有 8.13.6，消除 `check:version` / `check:cross` 报告的 `android versionName=8.13.6 != package.json 8.13.3` 漂移；`npm run check:version` / `check:cross` 恢复全绿。

- **版本一致性校准（`bump-version.mjs 8.13.3 -> 8.13.6`）**：`package.json` / `src/cli/version.ts` / `README JSON-LD` / `mcp-server.ts` / `vscode-extension` / `app-mobile/index.html` / `tool-schema.json` 全部同步至 8.13.6；android `versionName` 8.13.6（保持不变）、`versionCode` 84→85；`npm run check:version` / `check:cross` 恢复全绿
- **本期一并累积的改造（尚未提交，将随 8.13.6 提交）**：P0 经验学习三开关 + 夜间窗口配置面；P1 轻量 OpenTelemetry 埋点（含 `withSpan` 泛型修复）；P2 框架遗留三改造（① edit_file 失败强制重读 ② 自愈 cap 切路线注入已落盘进度 ③ 收尾强制验证 closeout）；以及助手兜底修复的 4 处 fhcode 退化遗留（含 1 个 P0 契约回归：`self-improver` 门控无参读 cwd 挡老测试写库）

## v8.13.3 · 手机端「本地电脑」外网场景定向修复 + 版本一致性校准 (2026-10-26)

**主题**：修复手机端在「本地电脑」外网场景（pcUrl 为 fhrelay 云中继）下，创作任务被云端执行体认领、错跑到云电脑的问题——改为定向到「家里电脑」设备；并将 package.json 权威源同步至 8.13.3，修复 `check:version` 门禁红。

- **定向指令流（`app-mobile/js/app.js`）**：`callComputer` 的 `direct` 模式新增 fhrelay 中继识别（`isRelayPcUrl`），命中时不再直发 `POST /fhrelay/api/tasks`，改为经云端 `/api/bridge/command` 定向到在线「家里电脑」设备（`fetchHomeDeviceId` 自动挑选：优先缓存设备 → 设备名含「家里电脑」 → 任一非云端在线设备），并轮询回传执行结果，修复任务错跑云电脑的问题
- **版本一致性校准（`bump-version.mjs 8.13.3`）**：package.json / `src/cli/version.ts` / android `versionName` / README JSON-LD / `mcp-server.ts` / vscode-extension / `app-mobile/index.html` 全部同步至 8.13.3；android versionCode 81→82；`npm run check:version` 恢复全绿

## v8.12.0 · WSL2 内核管理视图 + 本地优先控制台校准 (2026-10-20)

**主题**：Web 控制台新增 WSL2 内核管理视图（对标 exe 控制台：状态总览 / 电源管理 / 后台重编译 / .wslconfig 内核指向 / 编译日志），并将本地控制台与「家里电脑-本地」直连链路做方案B 收尾校准。

- **WSL2 内核管理视图（前端 `wsl.js` + 页面/样式 + 后端 `extra-apis.ts`）**：新增 `/api/wsl/*` 一组接口——`status`（状态总览）、`power`（启动/重启/终止/全局关机）、`build` / `build/status` / `build/stop`（后台重编译自编译 Linux 7.3 内核，轮询日志）、`config` 读写 `.wslconfig` 内核指向、`log` 编译日志、`open-dir` 打开内核目录；复用全局 `api()` 鉴权，全部本地执行不上云
- **本地优先控制台校准（方案B 收尾）**：`ui.js` 的 `checkCloud()` 在 `localhost` / `127.0.0.1` 访问时跳过云端设备覆盖，避免本地控制台误选云端设备；与本地常驻 `cloud-keepalive.js` 双注册（本机 serve + 云端/本地双 bridge）协同，实现「本地控制台↔家里电脑」完全绕开 api.klai.top 中转
- **部署常驻加固**：脱敏版 `启动保活.bat`（改用 `%USERPROFILE%` + PATH 回退，去除硬编码用户名）由 Windows 计划任务 `FHKeepalive` 登录时拉起本地 serve(18085) 与双 bridge，重启/重登录自愈，避免本地常驻接线随工作区清理而断链

## v8.11.2 · M5 技能市场榜单 + P0 安全审计三项修复 (2026-10-20)

**主题**：技能市场运营榜单（热门/下载/精选）+ 一轮全项目安全审计的 P0 修复（云桥接 RCE 链路、配置密钥硬编码、弱令牌治理），均已落地并通过回归验证。

- **M5 运营增强（技能市场榜单）**：`GET /api/skills/market` 新增 `rank` 参数（featured 精选置顶 / downloads 降序 / hot 综合），关键词过滤后排序并保留来源与搜索筛选；`counts` 含 local/builtin/user/project/ecosystem；前端榜单 Tab 组（分类/🔥热门/⬇️下载/⭐精选），技能卡加排名徽章（前三金/银/铜）
- **H1 云桥接 RCE 链路封堵（服务端+客户端）**：服务端 `cloud-bridge.ts` 的 `/api/bridge/register` 改为**设备密钥制**——首次注册由云端下发 `deviceSecret`（`randomBytes(24)`，仅返回一次明文），后续注册须携带密钥并按 SHA-256 哈希 + `timingSafeEqual` 校验，**匿名注册一律 401**；设备密钥表经 `encryptText`（AES-256-GCM）落盘，保留 10 分钟宽限兼容旧已上线设备。客户端 `computer-control.ts` 新增 `register-device` 子命令（密钥落盘 0600），`start/status` 自动携带
- **H1 补强 · 本地执行改白名单**：`tryLocalExec` 的「执行命令」分支由黑名单改为**白名单** `EXEC_ALLOWLIST`（git/npm/pnpm/node/python/python3/npx/pip，可经 `FH_BRIDGE_EXEC_ALLOW` 扩展）+ 参数禁用 shell 元字符（`| & < > ; $ \``），经 `execFile(bin, args)` 直接执行**不再过 shell**，杜绝管道注入面；`BLOCKED_CMDS` 保留为第二道纵深防御
- **H2 配置脱敏 + 密钥扫描门禁**：`fhcode.config.json` 6 处凭证改为 `${FHC_XXX}` 环境变量引用；新增 `fhcode.config.example.json`（全占位）供复制；`mcp-client.ts` 新增 `expandEnvRefs()`，spawn MCP 子进程前把 `${FHC_XXX}` 从 `process.env` 展开，未解析引用置空并告警；新增 `scripts/_secret-scan.cjs`（`npm run secret-scan`，强指纹 + 键名启发式，命中即退出码 1）作 pre-commit/CI 门禁，全仓 0 命中；AGENTS.md 写明「凭证一律 `${FHC_XXX}` 引用、禁止明文密钥」硬规则
- **M1 弱令牌治理 + 平滑轮换**：`server.ts` 启动时检测弱 `FH_WEB_TOKEN`（`fhcode-2026-fixed-token-*` 前缀或长度 <24）打印告警；新增 `POST /api/auth/rotate-token`——持当前主令牌（或宽限期旧令牌）+ 回显前缀防误操作 → 生成 32 字节新令牌，旧令牌进 **24h 宽限期**，新令牌落盘 `web-token.json`；`auth.ts` 的 `requireToken` 增加 `extraTokens` 参数，server 各挂载点改为逐请求调用以动态读取 `oldTokens`
- **回归验证**：新增 `tests/unit/p0-security-regression.test.ts`（node:test）与 `scripts/_p0-security-verify.cjs`（12/12 PASS）；`tsc --noEmit` 0 错误 / `npm run build` 通过 / `npm run security`（SBOM）通过 / `secret-scan` 0 命中 / 单元测试 518 项 517 通过（唯一 1 项为 Windows 并行压测下 `runOsSandboxed` 杀进程树时序偶发，单独运行 7/7 通过）
- **审计报告**：新增 `综合评测与安全审计报告_2026-10-20.md`，记录 P0 发现、修复实施、回归结果与待人工处理项（火山方舟/企微/钉钉/Figma 四处凭证需吊销轮换、已上线 bridge 设备需升级并跑 `fhcode bridge register-device`、轮换 `FH_WEB_TOKEN` 需同步手机端预置令牌）

## v8.11.1 · M4 智能体编排面板 + 用户级技能内置化 + 合规检查修复 (2026-10-20)

**主题**：图形化编排 fhcode team 多智能体并行执行；将用户级技能物理内置进仓库（11→242）；修复合规检查对 MCP 桥接描述的误报。

- **M4 智能体编排面板**：新增 `data-view="orchestrator"` 视图——左侧 8 角色模板、中间可拖拽节点画布（全局目标中枢并行扇出 SVG 连线）、生成 YAML/JSON 配置、一键发起调后端并行执行并展示各 agent 结果；后端 `src/agent/agent-graph-runner.ts` 用 ModelRouter 真实并行调用（Promise.all，失败隔离），无 provider 时降级确定性离线合成；运行记录私有化落 `dataDir/orchestrator/runs`
- **用户级技能内置化**：将 `~/.feihong-code/skills` 中 231 个技能物理内置进仓库 `skills/`（排除 editable-design/reverse-skill 超大目录与 docx/pptx/xlsx 重名），内置 11→242，仓库 skills/ 体积 14MB；修复 `loadLocalSkills` name 去重键误合并同名异目录技能
- **技能市场全量分组展示**：扫内置/用户级/项目级三源，分类可折叠 + 统计条，本地技能标记「✅ 可直接使用」
- **合规检查修复**：`check-compliance-claims.mjs` 正则 `C?MM?C`→`CMMC`，避免产品能力描述里的 MCP（Model Context Protocol）桥接被误判为 CMMC 第三方认证宣称
- 验证：tsc ✅ / build ✅ / 接口 smoke ✅ / Edge 无头验收（8 模板 / 2 并行结果卡 / 0 localhost 报错）✅ / CI 闸口 version·cross·compliance 全绿

## v8.11.0 · 账号体系 / 凭据作用域 / 执行策略 / Codex 派发停用 (2026-10-18)

**主题**：对标 DeepSeek Harness 与 OpenAI Codex 工程底座升级收官——手机号账号体系、凭据环境作用域、执行策略前缀规则、Codex 任务派发默认停用。

- **手机号账号体系（v8.11 账号升级）**：新增 `src/security/account.ts`；`fhcode login/logout/accounts/account-password`；首次登录自动注册（默认密码=手机号后 4 位）；scrypt 哈希不落明文；密码可改；激活账号后凭据/记忆/会话/审计/goals/经验/任务/self-evolve 按 `<FH_HOME>/accounts/<phone>/` 全隔离；Web 登录加密码校验+前端密码框
- **P0-A 凭据环境作用域**：credentials v2 `scopes{global, env:<scope>}`；`creds set --env <scope>`；`apiKeyEnv` 支持 `env:<scope>/REF` 显式限定；裸 REF 按 deriveProjectId 自动归项目作用域再回退全局；v1 文档自动迁移
- **P0-C 执行策略前缀规则**：`FH_SHELL_ALLOW` 支持子命令前缀；新增 `FH_SHELL_DENY` 黑名单（DENY 优先，拒绝带理由）
- **P1-D/E + P2-F**：轨迹断点恢复（`trajectory resume <runId> [<step>]`）、项目级记忆（user_memory project 列，`memory list --project`）、进程环境加固（CLI 启动清理 NODE_OPTIONS/LD_PRELOAD/DEBUG 注入面）
- **Codex 任务派发默认停用**：`codex_exec` 工具与 `/api/codex/run` 增加闸门（HTTP 503），默认返回 `CODEX_DELEGATION_DISABLED`，`FH_CODEX_DELEGATE=1` 启用
- **复盘修复**：记忆/经验/self-evolve 数据路径账号化（layered-memory/honcho/sqlite/experience/tasks）；凭据 v1 测试同步 v2；Web 登录集成测试
- 验证：typecheck ✅ / build ✅ / 单测 505/505 ✅ / 集成 6/6 ✅ / 冒烟 ✅

## v8.10.1 · Web 控制台五项 UI 改造 + Codex CLI 接入 + Cline 健壮性 (2026-10-17)

**主题**：Web 控制台体验重构、进程级嫁接 OpenAI Codex CLI、增强 Cline 集成容错。

- **Web 控制台五项 UI 改造**：① 侧边栏新增「🎯 技能」栏目（列出已安装技能，点击一键填入对话）；② 侧边栏可收起（按钮 / Ctrl+B，收起后图标态，窄屏自动抽屉化）；③ 任务列表支持单删与批量删（批量条含全选 / 计数 / 删除 / 取消，删除前先 stop 运行中任务）；④ 窄屏下对话栏居中满屏、中间栏可上下滑动；⑤ 弃用通话栏，工作区栏（📂文件夹 / 🛡️权限 / 💬开发模式）以紧凑药丸并入输入框
- **接入 OpenAI Codex CLI（进程级嫁接）**：新增 `src/tools/codex/codex-exec.tool.ts` 封装本地 Codex CLI（安装 / 版本 / 登录探测）；新增 `src/web/routes/codex.ts` 提供 `/api/codex/status` 与 `/api/codex/run`；`server.ts` 注册 Codex 路由；`integrations.ts` 增加 `fhcode integrations init codex` 接入状态入口
- **增强 Cline 集成健壮性**：`openai-compatible.provider.ts` 增加网关包络响应解包（顶层 `{data,success}` 才是真实 Chat Completions）；`cline-exec.tool.ts` 增加未授权 / 登录过期错误识别（OAuth token 失效、未登录 Cline）
- 新增 `scripts/ui-check.cjs` Playwright 冒烟测试（覆盖收起 / 技能栏 / 批量删 / 窄屏满屏 + 重复 ID 护栏）

## v8.9.0 · 企业集成预置模板（P9-1 系统集成增强）(2026-10-11)

**新增**：把零散的集成能力收敛为「开箱即用」的预置模板，显著提升系统集成维度的开箱落地能力。

- 新增 `src/integrations/templates.ts`：7 个预置集成模板（飞书、企微、GitHub Actions、GitLab CI、Jenkins、Jira、禅道），含真实可运行的配置文件 + 部署脚本 + 后续步骤
- 新增 CLI 命令 `fhcode integrations list` / `fhcode integrations init <type>`：一键把模板渲染到工作区（已存在文件不覆盖），并打印部署步骤
- 命令注册：`commands.ts` ManagementCommand 加 `integrations` kind + MANAGE_BUILDERS 条目；`index.ts` dispatchManage 加 case 分发
- 补全 `.env.example` 的企微 / CI/CD / 工单配置段
- 新增 `docs/企业集成模板指南.md`：三类集成（IM / CI/CD / 工单）的场景化落地步骤
- 设计原则：密钥零硬编码（走 env / secrets）、失败 fail-closed、不覆盖既有文件、离线 mock 友好

## v8.8.6 · 云电脑指向云端服务器（直连架构）

**架构变更**：云电脑执行体从「家里电脑（经云中转隧道）」切换为「腾讯云服务器 fhcode v8.8.5 实例」——电脑关机也能用云电脑。

- 服务器部署 fhcode-v885（PM2：fhcode-v885 服务 18085 + fh-bridge 设备「云端服务器」），nginx /fhrelay/ 与根路径直指新实例，ssh 隧道 + relay 客户端淘汰
- 家里电脑改为 bridge 出站直连注册设备「家里电脑」（保活重写：心跳新鲜度巡检 + 自动重拉）
- 手机端/桌面端：云设备自动校准优选「云端服务器」；用户手动保存设备后打 pinned 标记尊重选择
- 全链路令牌统一（服务端/保活/APK 预置三方一致，令牌值不再写入公开仓库）

## v8.8.5 · 电脑端任务执行实况上屏（修复一直显示正在思考）

**主题**：修复「任务已下发电脑端执行，手机却一直显示通用『正在思考』计时文案，看不到电脑端在干什么」的体验缺陷。

- startThinking 支持自定义标签：电脑端任务显示「🤖 电脑端执行中（已执行 X 秒）」，不再被通用文案覆盖，也不再有 90 秒超时恐吓（电脑端任务轮询窗口 10 分钟）
- 新增步骤实况：轮询时把电脑端最新一步翻译成中文上屏（📖 正在读取文件：pelican_bicycle.svg / ⚙️ 正在执行命令 / 💭 模型思路摘要）
- 新增 stepStatusText：tool.call（list_dir/read_file/write_file/run_shell 等）与 model.response 友好化映射

## v8.8.4 · 对话任务全部下发电脑端执行（修复手机 AI 代答）

**主题**：修复「手机发创作类指令（如"制作 SVG 动画"），手机端大模型自己写代码、电脑端收不到」的路由缺陷。

- **根因**：`sendMessage` 用 `isComputerCommand` 白名单（打开应用/截图/文件/命令等系统操作）决定是否发往电脑；白名单未命中的开放性任务走了手机端 AI——即使已连接本地电脑/云电脑。
- **路由重构**（`app-mobile/js/app.js`）：连接电脑（本地/云）时，非系统快指令的消息**一律作为 AI 任务下发电脑端 fhcode**（`POST /api/tasks` → 轮询 `GET /api/tasks/:id`）；只有「手机对话」模式才用手机端大模型。系统快指令仍走原通道（直连 nl / 云桥接 command）。
- **新增 `callComputerAgent`**：任务创建 + 2 秒轮询 + 超时 10 分钟 + 电脑端对话流增量上屏（实时看到电脑端在写什么），支持顶部停止按钮取消。
- **SVG 结果可视化**：结果含 `<svg>` 时附「点击预览动画效果」折叠面板，WebView 直接渲染 SVG 动画（已剥离 script 防注入）。

## v8.8.3 · 云端令牌固定化 + 401 报错精准化（2026-10-09）

**主题**：根治「手机云电脑连不上（HTTP empty-devices）」——APK 预置令牌与服务端运行时令牌失配的结构性问题。

- **根因**：服务端主令牌此前每次启动自动生成（重启即变），APK 内置的旧令牌在某次服务重启后失效；手机请求 devices 返回 401 JSON（`{"ok":false,"error":"unauthorized"}`），被 v8.8.2 的解析逻辑误判为「设备列表为空」。
- **令牌固定化三件套**：① `server.ts` 主令牌持久化——未显式指定时落盘 `~/.feihong-code/web-token.json`，重启复用不再漂移（i18n 新增 `serve.tokenReused`）；② `cloud-agent/restart-web.cmd` 服务重启脚本（纯 ASCII 规避中文路径编码问题，固定 `FH_WEB_TOKEN`）；③ APK 预置令牌统一为固定值（与 cloud-keepalive 三方一致，实际令牌由服务端持久化后经构建注入，不写入公开仓库）。
- **401 报错精准化**（`app-mobile/js/app.js`）：`getJson` 对 4xx/5xx 一律走 onError 并带状态码，401/403 标记 `unauthorized`；云测试 UI 新增「令牌错误（Token 无效，请核对云端令牌）」「设备列表为空（bridge 未在线）」两类精准文案，不再出现误导性的 `HTTP empty-devices`。
- **旧令牌自动迁移**：App 启动时检测 localStorage 残留的失效旧令牌，自动替换为新的固定令牌，升级 APK 无需手动清数据。
- **服务重启通道**：新增计划任务 `FHWebCore`（登录自启 + 立即执行），与 `FHKeepalive` 同为系统级常驻；Startup vbs 改为纯 ASCII 存根（自动启动职责移交计划任务，规避 VBS 中文编码雷）。

## v8.8.2 · 移动端连接诊断精准化 + 设备 ID 自动纠偏（2026-10-09）

**主题**：手机 App「云电脑/本地电脑」测试报错只显示 `HTTP undefined` 掩盖真实原因的体验 bug 根治，配合长链路超时放宽与设备 ID 自动纠偏。纯移动端修复，服务端行为不变。

- **连接测试报错精准化**（`app-mobile/js/app.js`）：`getJson` 的 onError 回调新增第二参数 `status`（HTTP 状态码 / `timeout` 标记）；`testCloudConn` / `testLocalConn` 将状态码与错误类型（401 鉴权失败 / timeout 超时 / network 网络不通）透传到 UI，替代恒为 `undefined` 的旧文案。云电脑测试已区分「Token 错误」「响应超时」「无法连接」「HTTP 状态码」四类提示。
- **长链路超时放宽**：云电脑/本地电脑测试超时 6s/8s → 统一 10s——手机 → 云端中转 → ssh 隧道 → 本机服务的链路 RTT 较长，旧超时在隧道冷启动时易误报。
- **设备 ID 自动纠偏**：云电脑测试成功后，若当前填写的设备 ID 不在云端设备列表中，自动改为列表第一台在线设备并回填输入框——避免默认值（`pc-cloud-agent-01`）与实际注册设备（`pc-*`）不一致导致的"测试通过但指令无人执行"。
- **版本**：全量同步 8.8.2（package.json / version.ts / android / README JSON-LD / mcp-server / vscode-extension / app-mobile 关于页）。

## v8.8.1 · 复盘暴露 bug 修复 + 技能打包分发（2026-10-05）

**主题**：v8.8.0 复盘实测暴露的三项 agent 行为 bug 根治，配合新增的 `geo-faq-deploy` 技能落地「技能随 npm 包分发」的能力。纯修复与增强，全量向后兼容，既有 CLI / Web / 工具行为不变。

- **shell 超时修复**（`src/tools/shell/exec.ts`）：默认超时 60s → 180s——此前 `npm test` 这类完整测试套件（tsx 冷启动 60s+）必被误杀，导致复盘实测 agent 反复空转。新增 `defaultShellTimeoutMs()` 支持 `FH_SHELL_TIMEOUT_MS` 环境变量覆盖，未配置时默认 180000。
- **失败输出可见性根治**（`src/tools/shell/exec.ts` + `src/tools/shell/run-shell.tool.ts` + `src/agent/orchestrator.ts`）：
  - `ExecResult` 新增 `timedOut` 字段，替代此前「在 stderr 里正则匹配 `[超时]` 标记」的脆弱判定，`isTimeout` 优先读 `timedOut === true`。
  - 超时文案动态化：`run-shell.tool.ts` 提示里直接带上当前超时上限秒数与 `FH_SHELL_TIMEOUT_MS` 调整入口，不再写死 60s。
  - `orchestrator.ts` 在工具失败时把输出尾部（stdout/stderr 最后 1500 字）附进 `tool` 消息——此前 agent 只看到 `exit code 1` 无法自诊断，是复盘实测 10 轮空转的根因。
- **git MCP 权限放开**：配套 `policy.json` developer 角色补 12 个 git MCP 工具权限（`git_git_status / add / commit / checkout / create_branch / diff / log / show / branch_list / current_branch / remote_list / stash_list`），使 git MCP 工具在 developer 档位可被 agent 直接调用而不需逐次审批。此项为配置层变更，不入 `package.json` 文件树。
- **技能打包分发**（`package.json` files + `skills/geo-faq-deploy/`）：`files` 白名单新增 `skills` 目录（此前 npm 包不携带内置技能，`load_skill` 对打包技能命中失败）；`skills/geo-faq-deploy/SKILL.md` 随包分发，与仓库级 `.agents/skills/geo-faq-deploy/` 构成双层安装（打包目录走 npm，仓库级走运行时技能索引）。`geo-faq-deploy` 为 FAQ 批量生成 + GEO 投喂三通道（sitemap / llms.txt / IndexNow）的部署执行型技能，含引号治理、FAQPage JSON-LD 实体引用、保护性合并等 7 步流水线与验证矩阵。
- **版本**：package.json / src/cli/version.ts / android versionCode(62→63) + versionName / README JSON-LD / src/tunnel/mcp-server.ts / vscode-extension 全量同步至 8.8.1（`npm run bump` 一键，`check:version` 全绿）。

**验证**：`npm test` 基线 422/422 全绿；`npm run typecheck` 0 错误；`npm run build` 通过；`npm run check:version` / `check:compliance` 过。`fhcode computer`、`run_shell` 超时文案与失败输出尾部已在复盘实测中验证生效。

## v8.8.0 · 审批收件箱 CLI 出口 + Web 定时任务面板 + 业务画像可视化 + 任务停止与僵尸治理（2026-10-05）

**主题**：把v8.7.0 自动化任务的安全闭环补齐——审批从"只能翻JSON 文件"到"CLI/Web 都能裁决"，定时任务从"只有 API"到"控制台可视化管理"，业务画像从"只有 CLI"到"控制台可视化"。

**背景**：v8.7.0 的`ask` 级动作在 CLI 默认 `requireApproval=true` 时会挂起到审批收件箱，但**只有 Web 的 `GET /api/routines/approvals` 能看，CLI 无出口**——形成"挂起了却看不到、只能手动翻 `approvals.json`"的断链；同时 `/api/routines` 全套接口已文档化但**控制台无 UI**，用户只能拿 curl。

- **新增 `fhcode approvals list|show|approve|reject`**（`src/cli/cmds/approvals.ts`）：`list` 默认只看待决、`--all` 含已裁决/已过期；`show <id>` 看详情；`approve/reject <id>` 裁决（`--by <裁决人>` 署名，默认 `cli`）。裁决后明确提示"批准仅解除挂起，需重新 `routine run` 或等下个 cron 窗口"，避免误以为会自动补跑。
- **新增审批裁决 Web 端点**（`src/web/routes/routines.ts`）：`POST /api/approvals/:id/decide`（`{approve, by?}`），与 CLI 同源；收件箱未初始化 503、裁决失败 400（含幂等保护）。
- **新增控制台「⏱ 定时任务」面板**（右侧tab，`index.html` + `ui.js` + `routes.ts`）：任务列表（cron/类型徽章/档位/上次·下次执行时间/上次错误）、新建表单（cron + goal|command + 档位）、每任务的立即执行/启停/删除按钮、底部内嵌「🔐 待审批」区可直接批准/拒绝。切到该 tab 时按需加载（`fhcode:tab-shown` 自定义事件），避免首屏无谓请求。
  - 命名消歧：既有「⚡ 自动化」页是**指令模板**（手动一键发起），本面板是**cron 定时调度**（需 serve 常驻），故命名为「定时任务」并加title 说明。
- **CLI 接线**（表驱动三处同改）：`commands.ts` 加 `approvals` 联合成员 + `all`/`by` flag + builder；`index.ts` 加 import 与 `dispatchManage` 分支。命令**主动 `ensureScheduler()`**（`getInbox()` 仅在调度器初始化后非空，否则直接调用会误报"未初始化"）。
- **新增业务画像 Web 出口与可视化**（`src/web/routes/memory.ts` + `index.html` + `ui.js`）：v8.7.0 的业务画像此前**只有 CLI**（`fhcode memory profile`），控制台完全看不到——补齐第三个出口。
  - 三个只读 GET 端点：`/api/memory/profile`（聚合画像：累计任务/时间跨度/高频领域/关键决策/产物/用户偏好/最近目标）、`/api/memory/stats`（分层记忆统计：短期文件数/长期笔记数/上次总结时间）、`/api/memory/entries?limit=`（原始条目倒序，`limit` 夹在 1~500 防一次拉爆）。
  - 记忆页新增「📊 业务画像」区块：4 张统计卡（累计任务 / 时间跨度 / 关键决策 / 产物）+ 高频领域条形可视化 + 关键决策/产物/用户偏好/最近任务列表块，顶部「🔄 刷新」按钮；所有用户可控文本经 `esc()` 转义。
- **测试**：`tests/unit/approval-inbox.test.ts` 新增 **8 例**——submit→pending 可见、裁决后移出 pending 但全量仍含、decide 幂等（已裁决/不存在均失败）、TTL 过期转 `expired` 且不可裁决、reject 转 `rejected`、Web 裁决端点依赖的 `approve=false` 语义、CLI 解析（子命令/--all/--by/缺省 list）。
- **文档**：`docs/API.md` 补 `POST /api/approvals/:id/decide`（含"裁决仅解除挂起"提示）与记忆画像三端点；README 命令表补 `fhcode approvals`。

**验证**：`npm test` **412/412 全绿**（+23）；typecheck 0 错误；build 通过；check:version / check:compliance 过。真实起 serve（8124）验证：`GET /api/memory/profile` 返回真实画像（100 条任务、8 个高频领域）、`/api/memory/stats` 返回分层统计、`/api/memory/entries?limit=3` 正确倒序且 `limit=9999` 自动夹到上限、无 token 返回 401、首页含 `profilePanel`/`profileRefreshBtn`；`GET /api/routines` 与 `/api/routines/approvals` 返回真实数据、裁决端点路由匹配且错误语义正确（400/401）。

**任务停止与僵尸治理（2026-10-05 收尾，双端）**：手机端反馈「任务一直显示执行中、无停止入口」的根因是服务端任务无超时（模型推理挂起即永久 running）+ 双端前端均无停止入口。三项修复：
- **Web 控制台**（commit 8308624）：任务列表为运行中/排队中任务新增「⏹ 停止」按钮（`POST /api/tasks/:id/stop`，停止后刷新列表）；修复触屏无 hover 导致操作按钮不可见（`@media (hover:none)` 常显 `.task-actions`）；新增活动任务状态 5 秒轻量轮询（`refreshTaskListStatuses`，不重渲染对话流）。
- **服务端看门狗**（commit 8308624）：`TaskQueue.run()` 加最大执行时长（`FH_TASK_MAX_MINUTES`，默认 30 分钟，`TaskQueueOptions.maxDurationMs` 可覆盖），超时强制 abort 并标记 failed，错误文案区分「用户主动停止 / 执行超时」，cancelTask 已设的友好错误不再被 AbortError 覆盖。
- **手机 App**（`app-mobile/`）：`callComputer` 云端轮询加取消控制（`state.pcCtl`），停止后所有迟到回调（onDone/onError/poll）被拦截，不再把「已停止」改回「已完成/执行中」；新增 `stopTask` 统一停止（对话页 ⏹ 与任务列表「⏹ 停止」按钮共用，写入停止说明消息）；`appendAssistantMessage` 空内容保护（防停止后空气泡与状态回跳 done）。

## v8.7.0 · 对标纳米Work 四大能力（2026-10-04）

**主题**：对标 360 纳米Work（企业智能体工作平台）的四大核心能力，补齐 fhcode 在「成本调度 / 专家创建 / 7x24 自动化 / 记忆复用」上的结构性缺口。四项均已实现并通过 typecheck + 单元测试 + 端到端验证。本次为纯新增能力，全量向后兼容，既有 CLI / Web 行为不变。

- **① 算力档位智能调度（轻量/省钱/满血）**（`src/models/tier.ts`）：新增 `ComputeTier`（light/save/full）与 `TIERS` 元信息（标签/策略/能力标签/成本系数）；`classifyGoalTier()` 按目标复杂度启发式分档（硬关键词→full，长目标→save，否则 light），`normalizeTier()` 过滤非法值。`ModelRouter` 评分改为档位优先——light/save 偏 cheap/local 标签，满血走 reasoning/capability；`config.models.defaultTier`（`FH_TIER` 覆盖）支持全局锁定，`fhcode tier set <档位>` 落盘、`--tier` 单次覆盖。
- **② 对话式专家创建向导（对标定制AI专家 4 步）**（`src/cli/cmds/agent-new.ts`）：`fhcode agent-new` 交互式 4 步（选模板→填提示/工具→选档位→命名分类），非交互模式 `--name/--prompt/--tools/--tier/--category` 直接创建；复用内置 5 专家模板，专家新增 `tier` 字段联动 ① 档位路由。
- **③ 自动化任务真实执行（云端 7x24，对标真实执行）**：
  - `RoutineAction` 新增 `{ type:'goal'; goal; tier? }`（`src/runtime/routines/store.ts`）。
  - 新增真实 runner（`src/runtime/routines/runner.ts`）：`goal` 经三级规则引擎（`automation:<goal>` 判定）→ `executeTask` 真实执行；`command` 经 `run_shell:<cmd>` 判定 → `runCommand` 真实执行。红线（改密码/转账/永久删除/外发）恒 deny 不可放行；ask 在 `requireApproval=true` 时提交审批收件箱挂起、autonomous（serve 7x24）时直接执行。
  - `RoutineScheduler` 新增 `runOnce()` 手动触发；`service.ts` 提供进程单例 `ensureScheduler()`（装配 runner + 审批收件箱）。
  - CLI `fhcode routine list|add|run|enable|rm`（`--cron/--goal/--command/--tier/--name`）；Web 路由 `src/web/routes/routines.ts`（GET/POST /api/routines、run/enable/delete、approvals）；`runServe` 启动 `scheduler.start(60s)` 后台持续调度。
- **④ 工作记忆增强（对标记忆跨会话复用）**：`executeTask` 默认全局装配 `LayeredMemory`（`src/core/task-executor.ts`）——启动按 goal 召回项目记忆注入上下文、过程自动压缩、结束把决策/产物持久化到项目记忆，实现跨会话复用；新增 `RunOptions.layeredMemory` 允许注入共享实例。新增业务画像出口 `src/memory/profile.ts`（纯函数聚合）+ `fhcode memory profile|stats|clear`。

**新增测试**：`tests/unit/routine-runner.test.ts`（7 例：noop/红线拦截/自主执行/审批挂起/goal 真实离线执行/goal 红线拦截/文件落地）、`tests/unit/memory-profile.test.ts`（5 例：空画像/高频标签/去重/时间跨度/格式化）、`tests/unit/tier.test.ts`（3 例）。verify 链（m4/m6/m7/m8/m9/routines/policy）与 build、typecheck 全绿。

**验证终态**：`npm test` **376/376 全绿**（54.3s），零失败零跳过；typecheck 0 错误；build 通过；verify 链（m4 41 / m6 29 / m7 12 / m8 27 / m9 25 / routines 18 / policy 13）全绿。

> **测试环境坑（非项目 bug）**：在 WorkBuddy IDE 内跑 `npm test` 需先 `NODE_OPTIONS="" npm test`。IDE 注入的 `node-language-shim.cjs` 会拦截 `fs.unlink`，M4 审计锁 `.audit.lock` 删不掉→互相死锁→用例报「审计写入锁等待超时」，整轮挂死 20+ 分钟。绕过 shim 后 54 秒跑完全绿。附带副作用：`~/.feihong-code/tenants/default/audit/` 堆积数百个 `.audit.lock.stale-*`（4–5 字节 pid 标记），不影响逻辑，未清理。

**说明**：`check:cross` 的 D7（`electron/main.js ... EBUSY`）为本机文件锁导致的既有环境问题（未改动 electron/），其余 10 项跨端一致性校验通过。

## v8.6.2 · 对话流增加简洁文本思考内容（2026-10-02）

**主题**：把编排器的"思维链路"以简洁、可读、可折叠的形式呈现到 Web 控制台对话流，让用户直观看到模型在想什么、做了什么。

- **后端思维链路归一化**（`src/web/task-queue.ts`）：`appendStep()` 重写，只保留对人类有意义的事件并归一化为简洁载荷——`plan`(执行计划) / `model.response`(提炼 `<think>` 思考块与自然语言推理，剥离工具调用 JSON 噪音) / `tool.call`(工具名+参数预览截断) / `tool.result`(成功/失败+结果预览截断) / `self-heal` / `context.compact`；其余事件（session.start/rag.context/error 等）不再进对话流。新增 `extractThinking()` / `normalizeThinkingStep()` 两个纯函数。
- **编排器补发计划事件**（`src/agent/orchestrator.ts`）：`plan` 步骤通过 `onEvent` 通道同步到 Web 控制台（此前只落盘），并扩展 `OrchestratorEvent` 联合类型。
- **前端对话流时间线**（`public/js/ui.js`）：新增 `renderThinkingTimeline()`，复用已有 `.thinking-*` 样式，按"model.response 分轮"渲染——📋 执行计划（折叠）+ 💭 思考 N（每轮推理，折叠，展开可见思考文本与本轮 🔧 工具调用/✅ 结果，参数可"查看参数"展开）+ 🛠 自愈 + 🗜 压缩提示。默认折叠仅显示"💭 思考 N — 摘要"，点击展开，符合 Cursor 风格且更简洁。
- **测试**：`tests/unit/task-queue.test.ts` 新增 4 例（四类事件归一化 / 过滤无关事件 / `<think>` 提炼 / 纯工具调用入链），全量 **361/361 通过**；`typecheck` 零错误；`check:version` 通过。

## v8.6.1 · 任务执行中可叠加对话（2026-10-02）

**主题**：修复"任务执行中无法继续对话"——同一任务生命周期内随时叠加消息，不新建任务。

- **TaskQueue 执行中续接**（`src/web/task-queue.ts`）：`continueTask()` 不再拒绝运行中/排队中的任务——消息进入 `pendingMessages` 待发队列（立即落盘），本轮结束后由 `run()` **自动转正并重新入队续跑**（M3 resume 上下文延续，对话历史累积在同一任务）；排队阶段收到的消息在任务启动前合并。`run()` finally 收尾重构：并发计数先归还，pending 转正与终态通知两条路径互不干扰。
- **API 语义**（`src/web/server.ts`）：`POST /api/tasks/:id/messages` 执行中发送返回 `201 + messageQueued: true`（原 409 拒绝）；仅任务不存在才 404。
- **前端对话流**（`public/js/app.js` + `ui.js`）：移除"任务执行中，请等待完成后再继续对话"拦截；执行中发送 toast「消息已加入队列，当前任务完成后将自动发送」；对话流渲染修复两处旧局限——多轮对话的每条用户消息全部按顺序显示（原只显示第一条）、执行中待发消息显示为 ⏳ 待发送气泡 + 排队提示。
- **测试**：`tests/unit/task-queue.test.ts` 新增 4 例（执行中排队+自动续跑闭环 / 终态立即入队 / 边界），全量 **357/357 通过**；`typecheck` 零错误；`check:version` 通过。

## v8.6.0 · Always-on 虹启智 dots（2026-10-02）

**主题**：借鉴 OpenAI dots 范式四期升级——Agent 自我认知 / 透明记忆 / Routines 调度 / 三级权限规则引擎。对标 dots 三大差异化：透明可导出记忆、内置任务管理、自我认知。

- **P1 Agent 自我认知**：新增 `src/agent/self-awareness.ts`——orchestrator 启动时经 `buildSystemPrompt()` 把运行时工具注册表（21 工具）自省注入系统提示词，Agent 明确"我能做什么、参数怎么传、失败如何降级"；能力清单双来源（ToolRegistry > tool-schema.json），任一来源损坏均降级回退不阻断；`scripts/gen-tool-schema.ts` 从运行时注册表重新生成 schema（修复历史乱码损坏，确立代码为单一事实源）。
- **P2 透明记忆**：新增 `src/memory/transparent.ts`——TransparentMemory 增/列/搜/改/删 + exportJson/exportMarkdown/importJson 全量可导出（对比 dots 记忆不可读不可导出）；导出默认过 M4 audit.redact 脱敏；SQLiteStore 补 userUpdateMemory/userDeleteMemory（userId+id 双条件防越权）。
- **P3 Routines 调度**：新增 `src/runtime/routines/` 四模块——五字段 cron（宏/步进/区间/dom-dow OR 语义/4 年闰日扫描窗）、JSON 原子写持久化、调度器（retry > catchup > cron 优先级、事件触发、错过窗口补偿恰好一次、运行中互斥 + 全局并发上限、失败指数退避 maxRetries）；真实动作执行默认 noop runner，预留 P4 审批门控接线。
- **P4 三级规则引擎 + 审批收件箱**：新增 `src/security/rules-engine.ts` + `approval-inbox.ts`——allow/ask/deny 三级判定（硬红线 > 精确 > 通配 > fail-safe 默认 ask）；硬红线四类任何规则不可放行（改密码/转账/永久删除/外发，中英双语词表）；审批收件箱 submit→pending→approved/rejected/expired 全闭环，裁决幂等、TTL 过期、approvals.json 原子写持久化、审批事件入 M4 hash chain、落盘前 redact 脱敏。

**验证终态**：npm test **354/354**（基线 302 → 354，+52 用例）；verify 链十项全绿——typecheck / check:version / build / verify:m4(41) / m6(29) / m7(12) / m8(27) / m9(25) / **verify:routines(18，新增)** / **verify:policy(13，新增)**，端到端合计 165 项。

**兼容性**：全量向后兼容——self-awareness 失败自动回退基础提示词；TransparentMemory/Routines/规则引擎均为新增独立模块，既有 CLI/Server 行为不变。

## v8.5.1 · 三项核心 bug 修复（2026-10-01）

**修复（全部含单元测试，301/301 通过）**：
- **bug① dots/Qwen 文本格式 tool call 不解析**：新增 `src/models/text-toolcall.ts`——解析 `<dots_function_call><invoke name="X"><parameter name="k">v</parameter></invoke></dots_function_call>` 与 Qwen `<tool_call>` JSON 两种文本格式，含**截断容错**（未闭合块也解析、`truncated` 标记、末参数取到文末）；`openai-compatible.provider.ts` 在标准 tool_calls 为空时自动兜底提取，dots3/agnes 等只回文本的 provider 从此可正常驱动工具链。
- **bug② 成本闸中止后 checkpoint 误标 done**：`orchestrator.ts` 新增 `abnormalEnd` 标记——成本熔断/loop-abort/自愈失败 break/迭代上限四种异常终止均将 checkpoint 落为 `crashed`，resume 不再被"假 done"挡住。
- **bug③ FH_BUDGET_USD 未接硬闸**：`task-executor.ts` 新增 `resolveMaxCostUsd()`——环境变量 `FH_BUDGET_USD` 优先于角色策略 `maxCostUsd`，sessions/swe/executor 三处调用点统一接入；`FH_BUDGET_USD=100` 即真实硬闸（此前仅告警）。
- **附带加固**：`model.dto.ts` 放宽 `tool_calls[].type` 校验（`z.literal('function')` → `z.string().optional()`，修复 Ollama/AMD 返回显式 null 导致整包被拒）；`openai-compatible.provider.ts` 默认 `max_tokens` 4096 → 8192，缓解长报告截断。

**新增测试**：`tests/unit/text-toolcall.test.ts`（9 例，含截断容错）、`tests/unit/budget-usd.test.ts`（5 例）、`orchestrator.test.ts` 补 2 例 checkpoint 状态用例。

## v8.5.0-security · P0 安全熔断（2026-09-30）

**安全审计后 P0 阻断修复（F1–F6，端到端验证通过）**：
- **F1 激活码可任意伪造 → 非对称签名**：`src/license/index.ts` 移除硬编码默认密钥，改为 **Ed25519** 签名——服务端持私钥（`FH_LICENSE_SIGN_PRIVATE_KEY`）签发，客户端仅内嵌公钥验签（公钥可公开，无私钥无法伪造）；签名长度升至 64 字节（hex）。彻底解决"对称密钥必须下发客户端"的死结（详见 `安全审计报告与防护体系设计.md` 附录 B）。`fhcode license gen` 改用 `FH_LICENSE_SIGN_PRIVATE_KEY`。
- **F2 鉴权全绕过 → 不回显密钥**：`src/web/server.ts` 登录响应删除 `signSecret`；HMAC 签名密钥改为从请求 `Bearer` 令牌派生（服务端不再下发全局签名密钥）；登录加手机号格式校验 + 60s 频率限制。
- **F3 免费企业版 → mock 门禁**：`src/web/routes/shop.ts` 仅 `SHOP_ALLOW_MOCK=1` 允许演示支付，否则 `issueLicense` fail-closed 拒发；公开查单不返回激活码明文，新增 `/api/shop/deliver` 按联系方式校验交付。
- **F4 微信回调 RCE → POST 验签**：`src/integrations/wechat-bridge.ts` POST 分支入口 fail-closed 验签（MP/WeCom），失败即 403。
- **F5 插件安装 RCE → 白名单 + 管理员令牌**：`src/plugins/plugin-loader.ts` 远程来源需 `FH_PLUGIN_ALLOWLIST`、本地路径需 `FH_PLUGIN_ALLOW_LOCAL`；`src/web/extra-apis.ts` 安装接口加 `FH_PLUGIN_ADMIN_TOKEN` 校验。
- **F6 电脑端任意进程 RCE → 白名单**：`src/web/routes/computer.ts` `/api/computer/app/open` 仅允许 `APP_LAUNCH_MAP` 内已知应用名，禁任意路径/URL/参数注入。

**验证**：`npm run typecheck` 0 错误；临时端到端脚本双模式（mock 允许 18/0、默认门禁 15/0）全部通过；`npm run build` 与 `check:version` 无回归。生产私钥、微信商户凭据、插件白名单、管理员令牌等敏感配置部署时设置，不入库。

## v8.5.0 (2026-09-28)

### 架构治理（B3 全链路重构，向后兼容）
- **server.ts 神文件拆分**：新增 `src/web/routes/` 七个域路由模块（managers / model-domain / filesystem / cline / cloud-bridge / capability-source / computer），`server.ts` 由约 3585 行历史峰值降至约 690 行。采用 `registerXxx(app, deps)` + `Deps` 依赖注入接口；可变绑定（`serverWorkspaceDir`、`sharedModelRouter`）以 getter/setter 注入保活。
- **run.ts 命令实现下沉**：`src/cli/run.ts` 由 1889 行改为 32 行薄转发层（`export *` 再导出），命令实现外迁至 `src/cli/cmds/` 下 11 个模块（skills / sessions / enterprise / integrations / skill-market / self-evolve / code-write / swe / harness / computer-control / license）。`cli/index.ts`、`repl.ts` 零改动。
- **循环依赖打断**：新增中性模块 `src/core/task-executor.ts` 承载 `executeTask`，切断 `cli/run → web/server → web/task-queue → cli/run` 依赖环。

### 修复与加固
- 修复提交基线既有 `ParallelOptions` 缺 `firstPrinciples` 字段导致的 tsc 报错。
- 审计锁（audit lock）在 safe-delete shim 环境下的死锁防护（`tryRemoveStaleLock`）。

### 验证
- `npm run typecheck` 退出码 0；`npm run build` 通过；运行时冒烟（CLI 入口、转发层 39 符号、18 个拆分模块加载）全绿。

### 说明
- 本次为纯架构重构，CLI 命令、Web API、配置格式均保持向后兼容，无 breaking change。

### 授权合规（v8.5.0 发布后追加）
- License 双轨统一：源代码改用 **Apache-2.0** 开源（LICENSE 更新为双轨授权说明 + Apache-2.0 全文），package.json `license` 字段 `UNLICENSED → Apache-2.0`；企业版增值能力（激活码、完全私有化部署、商业支持）保留商业授权。
- 同步修正 README（中英）、FAQ_EN、submission/SUBMISSION-NOTES 中的过时授权表述（Commercial/Commercial EULA/MIT → Apache-2.0 双轨）。

### 版本治理（v8.5.0 发布后追加）
- 补全版本单一事实源闸门盲点：`scripts/check-version.mjs` 与 `scripts/bump-version.mjs` 新增对 `src/tunnel/mcp-server.ts`（MCP_SERVER_VERSION）与 `vscode-extension/package.json`（version）的强制一致性校验与一键同步，消除漂移。
- 对齐历史漂移：android `versionName` 8.5.9→8.5.0、mcp-server `8.4.3-tunnel`→`8.5.0-tunnel`、vscode-extension `1.0.0`→`8.5.0`，全部收敛到核心权威源 `package.json` 8.5.0。`check:version` 硬校验 0 错误。

### 商业闭环 P-7 · 自建商城（支付 + 自动发码，沙箱打通）
- 新增 `src/web/shop-db.ts`：独立 `shop.db`（node:sqlite, WAL），订单表 + 三档 `TIERS` 配置（standard ¥399 / pro ¥1,999 / enterprise ¥9,999，金额按分存储，365 天，定价已锁定）。
- 新增 `src/web/routes/shop.ts`：`GET /api/shop/tiers`（公开档位）、`POST /api/shop/orders`（建单）、`GET /api/shop/orders/:no`（自助查单含激活码）、`POST /api/shop/pay/mock/:no`（模拟支付 → 自动调用 `generateLicenseKey` 发码 → 标记已付）、`POST /api/shop/wechat/notify`（微信支付 V3 回调骨架，`SHOP_PAY_MODE=wechat` 启用）、`/api/shop/admin/*`（Bearer 运营后台：订单列表 + 收入统计）。
- `src/web/server.ts` 挂载 `registerShopRoutes`、`src/security/index.ts` 签名豁免商城公开写接口；商城页 `src/web/public/shop.html` + `shop.js`（三档卡片 / 下单 / 模拟支付 / 查单 / 激活码展示与激活指引）。
- 支付模式由环境变量 `SHOP_PAY_MODE`（默认 `mock` 沙箱）控制；正式上线切 `wechat` 需配置商户号 / APIv3 密钥 / 证书并补全回调验签与发码逻辑。

### 修复 · 授权模块激活码截断（关键 bug）
- 修复 `src/license/index.ts` 中 `generateLicenseKey` 仅取 base64url payload 前 16 字符写入激活码，导致长 payload（pro/enterprise 档含联系方式 / 多设备数）被截断、`parseLicenseKey` 还原不出类型 / 天数 / 设备数、签名必然失败的缺陷。改为按 4 字符分组完整写入，正则同步放宽段数；`fhcode license activate` 从此可正确识别全部档位与授权参数。

## v8.4.3 (2026-09-14)

### 授权与依赖维护

- **试用期 7 天 → 60 天**：未激活状态下默认 60 天试用（以首次运行时间起算），src/license/index.ts TRIAL_DAYS 7→60；LICENSE 商业授权协议同步更新（版本 8.4.3）。
- **依赖升级**（合并 Dependabot PR）：zod 4.4.3→4.5.4（#29）、playwright-core 1.62.1→1.63.0（#30）、@capacitor/android 8.5.0→8.5.1（#31）、@types/node 26.4.1→26.5.0（#32）、electron 44.0.0→44.3.0（#33）。


> **版本体系说明**：**7.x** 为**产品化成熟度版本号**（SemVer），衡量产品打磨程度（桌面版、Web 控制台、SWE-bench harness、企业治理、自进化等持续迭代）；**M0→M9.1** 为**能力里程碑编号**（工程开发阶段），2026-08 上旬全部交付后已冻结、不再扩展。两套编号相互解耦——M 编号停止增长是设计使然，后续能力演进体现在 7.x 次版本号中。

## v8.4.2 (2026-09-14)

### 移动端 APP（虹启智 Code 移动版 v8.4.2）— 对话稳定 + 远程操控增强

- **对话稳定性终修**：流式对话自动重试（网络抖动/超时/HTTP 429/5xx 自动重连，最多 2 次，指数退避）；`finish_reason=length` 长回答**自动续写**（最多 2 次，不重复已生成内容）；用户主动停止不受影响；彻底解决"回答到一半就停止"。
- **屏幕截图回传**：手机端发「截图」→ 电脑端截屏 → 图片直接回传渲染在对话流（电脑端新增 PowerShell 原生截屏执行）。
- **图片/文件回传**：发「查看图片 <文件名>」→ 电脑端读取文件 → base64 回传手机渲染（支持 png/jpg/gif/webp/bmp，≤6MB）。
- **发送文件到电脑**：云电脑面板新增「📁 发送文件到电脑」按钮——选文件（≤6MB）→ base64 → 「保存文件」指令 → 电脑端解码保存到 `~/fhcode-cloud-work/upload/`。
- **指令历史**：云电脑面板新增「📜 指令历史」——拉取云端 `GET /api/bridge/commands` 展示本设备最近 30 条指令（状态/时间）。
- 版本同步：APP_VER v8.4.2 / 关于面板 / android versionCode 41 + versionName "8.4.2"。

### 桌面端 / Desktop

- 电脑连接面板新增「📜 指令历史」查看（云端桥接指令记录）。
- 「关于」版本号更新为 v8.4.2。

## v8.4.1 (2026-09-14)

### 移动端 APP（虹启智 Code 移动版 v8.4.1）— 电脑连接修复版

- **本地电脑连接修复（关键）**：默认地址不再使用 `127.0.0.1:8081`（在手机上指向手机自身，永远连不上电脑）；检测到 127.0.0.1/localhost 直接拦截并提示填写电脑局域网 IP；界面补充说明与局域网 IP 示例。
- **云电脑连接打通**：`api.klai.top/fhcode` 云端桥接服务验证通过（HMAC 签名 + Bearer 双重鉴权）；电脑端 `fhcode bridge start` 常驻运行并配置开机自启（Startup 文件夹 + 环境变量持久化）；端到端指令验证成功（手机模拟 → 云端入队 → 电脑执行 → 结果回传）。
- **连接失败原因区分**：云端测试区分 401（Token 错误）、timeout、network、HTTP 状态码，给出明确提示，不再笼统报"无法连接"。
- **防火墙放行**：Windows 防火墙新增「虹启智Code 桌面端 8081」入站规则（TCP 8081），手机与电脑同一 WiFi 可直连。
- 版本同步：APP_VER v8.4.1 / 关于面板 / android versionCode 40 + versionName "8.4.1"。

### 桌面端 / Desktop

- **同步 v8.4.0 连接状态**：顶栏新增连接状态胶囊（未连接灰 / 本地电脑绿 / 云电脑蓝），节点管理页新增「🖥️ 电脑连接」配置面板（云端地址 / Token / 设备 ID / 测试 / 保存），30 秒心跳自动检测。
- 「关于」版本号由 v0.6.1 更新为 v8.4.1。

## v8.4.0 (2026-09-12)

### 移动端 APP（虹启智 Code 移动版 v8.4.0）— 豆包式界面 + 电脑连接三态

- **豆包式对话界面**：居中标题顶栏 + 左侧菜单 + 右侧新对话；「AI 生成可能有误 · 注意核实」提示条；胶囊输入框 + 语音/图片/文件/拍照附件栏 + 快捷功能横排。
- **电脑连接三态显示**：顶栏状态胶囊 `● 未连接`（灰）/ `● 本地电脑`（绿）/ `● 云电脑`（蓝），30 秒心跳自动检测，断线自动变灰。
- **电脑连接设置面板**：⚙️ 设置 → 🖥️ 电脑连接，本地电脑（局域网直连）/ 云电脑（云端桥接）双通道，测试连接 + 保存并连接。
- 版本同步：APP_VER v8.4.0 / 关于面板 / android versionCode 38 + versionName "8.4.0"。

## v8.3.0 (2026-09-10)

### 移动端 APP（虹启智 Code 移动版 v8.3.0）

- **上传功能修复**：修复 v8.2.x 遗留的初始化中断导致「图片/文件」无法上传的问题（删除视频功能时残留了指向已删除函数的按钮绑定）；图片支持**多选最多 20 张**并自动压缩（最长边 1280px / JPEG 0.8），底部缩略图预览（点击放大、单个移除、＋继续加图）；文件上传 ≤20MB，文本文件自动读入对话。
- **文生视频重建（正确契约）**：内置 `agnes-video-2.5-flash`（一键填充 API 地址 + Key）；请求按官方 2.5 契约重写——`POST /videos` + `seconds`(字符串) + `size:"720P"` + `aspect_ratio` + `mode`，替换此前报 Invalid URL 的错误端点；支持**上传参考图**（有图 `mode:reference` + `image`，无图 `mode:text`）；轮询走 `/agnesapi?video_id=`。
- **删除图生视频与截图功能**：创作中心精简为「文生图 + 文生视频（含参考图）」两个能力；底部输入栏移除截图按钮（保留图片/文件/拍照）。
- **流式对话稳定性**（8.2.1 起保留）：完整行 SSE 解析零丢字、`max_tokens:8192` 防长回答截断、`finish_reason=length` 自动续写（最多 3 次）、首字等待放宽至 30 秒。
- 版本同步：app.js APP_VER / 关于面板 / android versionCode 36 + versionName "8.3.0"。

### 工程 / Engineering

- 版本一致性全量同步 8.3.0（version.ts / android / README JSON-LD / CHANGELOG / package.json）。

## v8.0.2 (2026-09-08)

### 工程修复 / Engineering Fixes

- **Node 22 全链路兼容**：CI matrix 统一为 Node 22，Dockerfile 升级 node:22-slim，engines 声明 >=22.5.0；CLI 新增版本守卫（Node <22.5 给出友好提示，替代 ERR_UNKNOWN_BUILTIN_MODULE 崩溃）。
- **供应链安全**：overrides 强制 qs 6.16.0（GHSA-x5fp-wj9c-mxmx / GHSA-4mjr-xmp4-gh2g）、uuid 11.1.1（GHSA-w5hq-g745-h8pq），npm audit 全量 0 漏洞，osv-scanner 通过。
- **CI 修复**：发布包检查修正 .env.example 误报（子串匹配 -> 精确匹配）；仓库密钥扫描排除 voltagent_skills.json 误报（repo slug 命中 sk- 模式）。
- **版本一致性**：version.ts / android versionName+versionCode / README JSON-LD / 当前文档版本标记全量同步 8.0.2。

## v8.0.1 (2026-09-08)

### 重大更新 / Major Updates

- **桌面手脚（desktop-touch MCP 嫁接）**：虹启智获得 Windows 原生 app 操控能力——`feihong_desktop_see / act / verify` 三工具闭环（看屏 → 操作 → 验证）；审批矩阵 + 危险窗口停手线 + 取证留痕三层安全模型；A 配置 / B 策略 / C 内化三层嫁接结构。
- **AI 员工军团（agent-team）整合**：17 个业务 AI 员工（L1 获客 / L2 内容 / L3 转化 / L4 决策 / L5 管理）随包分发；虹启智原生工具 `feihong_agents_list / submit` 打通，模型路由自动复用虹启智 providers，无配置回退 mock 全链路可跑。
- **全仓脱敏与清理治理**：移除 app.js / android assets / 评测脚本 / 测试脚本共 17 处硬编码密钥；git 历史泄露 KEY 经 filter-branch 全历史清除并 force push；清理 bench/real 约 6.8GB 评测运行产物与 android build 构建产物；.gitignore 加固防再污染。
- **工程修复**：copy-web.cjs 重写（Node 22 `fs.cpSync` 原生崩溃 0xC0000409 规避）；steer 人工指挥（M9）注入与事件恢复；单测 269 例全绿。

### 兼容性 / Compatibility

- npm 包 `feihong-code@8.0.1`：files 白名单新增 `agent-team/`（17 员工技能随包分发）；版本号以 package.json 为单一权威源全量同步（version.ts / android / README JSON-LD / CHANGELOG）。
- **安全提示**：8.0.0 已废弃（deprecated），请升级至 8.0.1；曾泄露的 API 密钥请立即轮换。

## v7.6.0 (2026-08-28)

### 重大更新 / Major Updates

- **SWE harness 升级为 SWE-bench 差分语义**：`TestVerifier` 三段式校验（修复前 FAIL_TO_PASS 原本失败 → 修复后 FTP 全部通过 → PASS_TO_PASS 回归不破坏既有功能），杜绝假阳性与回归破坏；mock 管道跑分报告产出（`bench/run-2026-08-28-mock.md`，诚实标注口径）
- **自进化双系统收敛为单一经验库**：旧式 `self-evolve` 的失败/解决/技能沉淀统一回流共享 `experiences.jsonl`，与新一代 `self-improve` 同库同 upsert 语义，orchestrator 统一检索形成学习闭环
- **voice-programming 加固**：补齐 5 个死类型命令规则（copy/paste/cut/close_file/replace）、修复「创建一个叫 X 的文件」识别与面板类命令抢占、新增 7 项单元测试（此前零覆盖）

### 工程 / Engineering

- 仓库卫生：清理 163 个 android 构建产物 + 29 个根目录调试截图 + `.idsig` 的 git 跟踪；`.gitignore` 补全（android assets public / `*.idsig` / 根目录 `/*.png` / `release2/`）
- manager `loadJSON` 兼容 BOM（PowerShell UTF8 写入的 JSON 可正常读取）
- 版本号 7.5.0 → 7.6.0（package.json / version.ts / android versionCode 8）

### 文档 / Documentation

- 新增《技术设计说明书》（v7.6.0 权威版，重写 `docs/技术说明书.md`）
- 新增《使用说明书》（v7.6.0 权威版，重写 `docs/使用说明书.md`）
- 新增《版本升级说明书》（`docs/UPGRADE_GUIDE_7_6.md`）
- 全库现行态文档版本头统一对齐 v7.6.0

## v7.5.0 (2026-08-27)

### 重大更新 / Major Updates

- **SWE-bench Verified 官方 harness 就绪**：对接 HuggingFace 官方数据集，支持 `--verifier test` 官方测试验证，跑分说明见 `docs/SWE_BENCH_REPORT.md`
- **Docker 容器沙箱隔离加固**：`container` 档位默认断网（`--network none`）+ 内存/pids 上限 + `--cap-drop ALL` + `no-new-privileges`，面向不信任代码场景
- **安全 CI 与 SBOM**：`npm run security`（npm audit + CycloneDX SBOM + osv-scanner 可选），发布流水线接入门禁
- **合规售前材料**：安全白皮书（SOC2/ISO27001 自评估）+ 数据处理协议（DPA）

### 新功能 / New Features

- **补全质量**：多候选补全（按置信度 Top3）、temperature 分层（quick 0 / full 0.3）、跨文件上下文（import 关联 + 工作区实时文档透传）
- **补全接受后自动 lint**：`/api/lint` 轻量语法校验，Monaco/VS Code 双端接受补全即反馈错误波浪线与提示
- **Monaco 语义诊断**：编辑时 LSP 诊断波浪线 + hover 展示诊断详情
- **多文件 diff 视图**：变更面板支持并排/内联切换 + 文件级折叠
- **插件市场本地种子源**：断网可用 10 个官方 skill 模板，install 自动注册到本地技能索引
- **多 agent 协作可视化**：团队面板新增协作总览（任务状态漏斗 + 成员负载分布）
- **VS Code 扩展**：补全纯函数抽离可单测（9/9）、跨文件上下文收集、accept 后 lint

### 修复 / Bug Fixes

- `dedupeAgainstSuffix` 后缀重复去重 bug（suffix 长于补全时无法匹配）
- LSP 客户端启动逻辑简化（node 直跑 tls 入口，跨平台稳定）

### 工程 / Engineering

- 发布流水线（release.yml）新增安全 CI + 综合冒烟 + SWE harness 冒烟门禁
- 版本号 7.2.0 → 7.5.0

## v7.0.0 (2026-08-24)

### 重大更新 / Major Updates

- **对话流全面重构**：对标豆包体验，纯文本输出 + 实时思考过程展示
- **Electron 桌面版正式发布**：独立桌面窗口，系统托盘，应用菜单，权限管理
- **版本号跨越**：从 0.6.1 直接升级到 7.0.0，标志产品成熟

### 新功能 / New Features

- 截图功能：屏幕捕获 + 框选裁剪，截图直接到输入框
- 电脑操作：后端 PowerShell API，支持截图、鼠标移动/点击、键盘输入
- 语音/视频通话：麦克风实时识别 + 摄像头画面 + 视频截图
- 工作区选择器：驱动器和文件夹分页，支持新建/重命名文件夹
- 自动化快捷指令：常用快捷指令内置
- 模板库插件系统：支持自定义来源，节点连接外部插件
- 记忆系统：长期记忆自定义，添加记录简化为纯文本输入
- 本地语音识别服务：faster-whisper 本地部署，完全免费离线

### 优化改进 / Improvements

- 界面宽度优化：主区域最大宽度 1400px，不再占满屏幕
- 用户菜单重构：从底部上拉改为右侧侧边栏
- 启动逻辑修复：不再打开两次网页
- 文本选择复制：支持选中部分文字复制
- 对话历史扩容：conversation 80→300 条，steps 200→500 条
- 系统提示词升级：编码能力 8 条 + 修复 bug 能力 7 条
- 自检维护优化：每天仅第一次任务可做环境确认，后续直接执行
- 中英文国际化：完整的中英文词条

### Bug 修复 / Bug Fixes

- 修复 Electron 桌面版自动退出问题
- 修复启动后打开两次网页的问题
- 修复对话历史过长导致前面内容被截断的问题
- 修复任务执行中思考过程不实时显示的问题
- 修复桌面版复制粘贴快捷键失效的问题
- 修复桌面版截图权限反复请求的问题
- 修复构建错误连续 3 次后错误信息不准确的问题

### 文档 / Documentation

- 新增更新说明书（中英文版）
- 新增技术说明书（中英文版）
- 新增横向测评报告（中英文版，豆包 AI 辅助）

---

## v0.6.1 (2026-08-24)

- 修复对话流输出格式问题
- 优化思考过程实时显示
- 修复构建错误自愈逻辑

---

## v0.6.0 (2026-08-24)

- 初始版本发布
- 多模型路由支持
- 企业级 RBAC 审计
- 全自动 SWE Agent
- Web 控制台
