# fhcode 对标全球 Top20 Agent Skill 全套优化升级方案（正式落地版）

> 下发方：WorkBuddy 调度中枢（吴总授权）
> 执行方：fhcode（虹启智Code）v8.13.8
> 日期：2026-11-17
> 本文件是本次升级的唯一需求基准，fhcode 按阶段读取并执行，每阶段完成后输出阶段报告到本目录。

## 〇、升级总纲（严格锁定架构契约，永不改动）

1. 上层主模型：任务拆解、需求审核、流程监督、Bug验证、文档生成、决策判断
2. fhcode 底层：纯执行引擎，不做决策、不做拆解，只负责编码、运行、修复、审计、落地
3. 对标体系：anthropics/skills + vercel agent-desktop + cloudflare 安全审计体系
4. 遵循既定规范：Skill 六步流程、渐进式披露、可插拔、权限隔离、归档规范
5. 目标：从「代码生成工具」升级为「企业级可审计、可管控、可插件化、可桌面联动的标准化智能体执行引擎」

## 〇一、现状基线（调度方已侦察，执行前先核对）

- 版本：8.13.8（package.json），TS + tsc 构建，verify 链路含 typecheck/check:version/check:catalog/build/m4~m9/routines/policy
- 已有模块：src/agent（orchestrator/planner/swe-agent/code-review.ts/quality-gate.ts/context-budget/compactor/layered-memory 等）、src/core/task-executor.ts、src/harness（executor/verifier/reporter）、src/skills（skill-loader/skill-market/skill-curator）、src/security（rules-engine/credentials/approval-inbox/account）、src/runtime（sandbox/os-sandbox/provenance/trajectory/event-log/session-persist）、src/tools/desktop（desktop-guard/desktop.tool/feihong-win）、src/tools/browser/browser.tool.ts、src/plugins（manager/plugin-loader/marketplace）、templates/skills 15 个模板技能
- 工作区有少量未提交修改（orchestrator.ts/stall-detector.ts/cli/* 等），属于既有修复成果，禁止回退覆盖
- 缺口判断：能力雏形已在，缺的是「标准化契约 + 强制约束 + 报告闭环 + 版本化治理」，本次以补齐和固化为主，不做推倒重写

## 〇二、全局约束（每阶段都必须遵守）

1. 禁止破坏现有 npm run verify 全链路；每阶段结束前必须跑通 `npm run typecheck` 与 `npm run build`，并运行与改动相关的单测（npm test 全量太慢，按目录跑相关测试文件即可）
2. 禁止回退 git 工作区中已有的未提交修复；新改动与旧修改可共存
3. 所有新增模块必须有 TSDoc 注释 + 单元测试（tests/unit/ 下），命名与现有 feature-first 风格一致
4. 所有报告输出到 `H:/feihong-code/reports/upgrade-20261117/`，命名 `S<N>-<名称>-报告.md`
5. 代码中不得出现硬编码密钥；临时文件一律写入 `C:/Users/Administrator/Doubao/`（本条与 P0-2 归档约束一致）
6. 每阶段一个 commit（本地提交，不推送），commit message 用中文，格式 `feat(升级S<N>): 摘要`
7. 涉及删除文件、覆盖配置的操作，必须先校验再执行，并在阶段报告中列出「回滚方案」

## S1【P0-1】强隔离双层架构重构（对标 anthropics/skills）

目标：决策层与执行层代码彻底分离，Skill 全外置可插拔，全程留痕。

任务：
1. 审计 src/agent/orchestrator.ts、planner.ts 与 src/core/task-executor.ts、src/harness/executor.ts 的职责边界，输出「决策/执行耦合点清单」
2. 抽出标准化执行指令接口（StandardTaskCommand）：{ taskId, skillId, inputs, permissions, deadline, auditLevel }，决策层只能通过该接口下发任务，禁止直接调用执行实现
3. 执行层（core/harness/tools）禁止 import 决策层模块（orchestrator/planner/steer 等），用 eslint 边界或 tsc 项目引用固化；在本仓库用轻量脚本 scripts/check-layer-boundary.mjs 做静态扫描（扫描 import 语句），接入 npm run verify
4. Skill 加载全部走 src/skills/skill-loader.ts 的外置通道，禁止执行层内置技能逻辑
5. 执行日志、变更记录、风险记录接入 src/runtime/event-log.ts + provenance.ts + trajectory.ts，形成统一留痕管道，每次任务执行产出 audit 记录

验收标准：
- scripts/check-layer-boundary.mjs 存在且 verify 通过（执行层文件 import 决策层时报警）
- StandardTaskCommand 类型定义落盘且有单测
- 留痕管道有单测覆盖（一次模拟任务产生 event + provenance + trajectory 记录）
- `npm run typecheck` 与 `npm run build` 通过
- 产出 S1-双层架构-报告.md：耦合点清单、改动文件列表、边界扫描结果、回滚方案

## S2【P0-2】桌面 Agent 能力强化（对标 vercel-labs/agent-desktop）

目标：本地工程环境全权可控：先验证、再执行、再删除；临时文件强制归档；操作可回滚。

任务：
1. 强化 src/tools/desktop/desktop-guard.ts：实现「前置校验 → 执行 → 复核」三段式守卫；删除/覆盖/移动类操作必须先生成校验快照（路径、大小、mtime、hash）
2. 新增归档约束模块：所有临时文件、中间产物强制写入 `C:/Users/Administrator/Doubao/`（常量 ARCHIVE_ROOT），其他路径写临时文件时自动重定向并记录
3. 新增目录扫描、文件对比、差异校验能力（可放 src/tools/desktop/ 下新文件），支持两目录 diff 摘要
4. 每次桌面操作自动输出操作报告：{ 操作类型, 目标路径, 前置校验结果, 风险点, 回滚方案 }，落盘到 reports 目录并接入 event-log
5. 单元测试覆盖：守卫拦截（危险路径/越权路径）、归档重定向、diff 摘要

验收标准：
- desktop-guard 三段式守卫 + 单测通过
- ARCHIVE_ROOT 常量唯一出口，全仓库临时文件写入路径经它解析
- 目录 diff 工具可对两个样例目录产出差异报告
- `npm run typecheck`、`npm run build` 通过
- 产出 S2-桌面Agent-报告.md：能力清单、测试结果、回滚方案

## S3【P0-3】Cloudflare 级安全审计模块（对标 cloudflare/security-audit-skill）

目标：每一段 fhcode 产出代码自带「安全合规证书」。

任务：
1. 新建 src/security/code-audit.ts：静态扫描器，检测维度——危险函数（eval、new Function、child_process 任意执行、动态 require 等）、路径遍历（../、拼接 abs path、未校验的 path.join）、权限越权模式（绕过 approval-inbox / 直接写工作区外）、硬编码密钥（ak/sk/token 正则）
2. 扫描结果输出标准化审计报告 JSON + Markdown：{ 文件, 行号, 等级(P0/P1/P2), 规则ID, 证据, 修复建议 }
3. 提供 CLI 子命令 `fhcode audit <path>`（接入现有 cli 命令注册），可对单文件/目录执行审计
4. 与 templates/skills/security-audit 技能打通：审计能力由技能触发，底层调用 code-audit 模块
5. 单元测试：构造含漏洞样例代码，断言各规则可命中

验收标准：
- code-audit.ts 落盘，至少覆盖 4 类规则、8 条具体规则
- `fhcode audit` 命令可用（对 src/security 自身跑一遍产出报告）
- 单测通过，typecheck/build 通过
- 产出 S3-安全审计-报告.md

## S4【P1-4】阿里级自动化 Code Review（对标 alibaba/open-code-review）

目标：主模型只做终审，细节问题 fhcode 自检。

任务：
1. 强化 src/agent/code-review.ts：输出五维评分——规范符合度、冗余度、逻辑漏洞风险、性能瓶颈、可读可维护性（各 0-100，附依据）
2. 新增自动清理建议：死代码、重复代码块、超长函数、未使用导出
3. 评审结果接入 quality-gate.ts：低于阈值（默认 70）的任务标记「需人工终审」
4. 对本仓库任一中等规模文件跑一次真实评审，样例报告落盘

验收标准：五维评分落盘且有单测；quality-gate 联动有单测；typecheck/build 通过；产出 S4-CodeReview-报告.md

## S5【P1-5】标准化 Skill 插件库系统（对标 addyosmani/agent-skills）

目标：技能独立目录、独立版本、按需加载、自动注册，遵循六步流程。

任务：
1. 制定技能目录规范：skills/<skill-id>/SKILL.md + skill.json（name/version/description/permissions/entry）+ 可选 scripts/；兼容现有 templates/skills
2. skill-loader 支持版本号读取与按需加载（懒加载，不常驻内存）
3. 新增技能自动注册机制：扫描 skills/ 目录生成注册表 manifest.json，启动时增量刷新
4. 创建内置技能池目录骨架（只建目录 + SKILL.md 骨架，不实现业务逻辑）：reactos-dev、esp8266-hardware、miniprogram-cloud-fn、ziwei-physiognomy-backend、cad-viewer、meeting-recorder-app、image-processing-app
5. 每个技能骨架遵循六步流程文档化（触发→加载→执行→校验→留痕→归档）

验收标准：manifest.json 生成脚本 + 单测；7 个技能骨架目录落盘；skill.json 含版本号；typecheck/build 通过；产出 S5-Skill插件库-报告.md

## S6【P1-6】Agent Browser 联动（对标 vercel agent-browser）

目标：打通本地代码 → 线上环境闭环。

任务：
1. 强化 src/tools/browser/browser.tool.ts：接口调试（GET/POST/PUT/DELETE，超时与重试）、API 批量轮询测试（并发受控、汇总延迟/状态码分布）
2. 站点自动化测试：基于 playwright-core 已有依赖，支持「打开页面→断言元素/文案→截图存档（存 ARCHIVE_ROOT）」最小链路
3. 前端问题定位：抓取 console 错误、网络失败请求清单
4. 所有浏览器能力默认需权限（走 approval-inbox），外发请求域名需在允许清单

验收标准：browser 工具新能力有单测（mock http）；权限校验单测；typecheck/build 通过；产出 S6-Browser-报告.md

## S7【P2】长期生态升级

任务：
1. 本地推理兼容层：在 src/models 下定义 LocalInferenceAdapter 接口（load/chat/embed），提供 Ollama 适配实现骨架 + 单测（mock 服务端），为脱离外网 API 预留
2. 项目演进日志自动化：新建 scripts/gen-evolution-log.mjs，从 git log + CHANGELOG.md 自动生成「版本更新 / Bug修复 / 能力新增 / 风险清单」四段式演进报告，接入 npm run verify 可选脚本
3. 垂直行业 Skill 目录骨架：ai-contest-dev、minnan-heritage-digitize、ue5-cgi-tools、tcm-noninvasive-tools、insurance-marketing-copy（仅目录 + SKILL.md 骨架）

验收标准：适配器接口 + 单测落盘；演进日志脚本对当前仓库可运行并产出样例；5 个行业技能骨架落盘；typecheck/build 通过；产出 S7-长期生态-报告.md

## S8 总验收

任务：汇总 S1~S7 全部阶段报告，输出总验收报告（含验证矩阵：每项能力 → 验证方式 → 结果 → 证据文件路径），更新 CHANGELOG.md，打本地 tag `v8.14.0-upgrade1`（不推送）。

验收标准：总验收报告落盘本目录；CHANGELOG 有本次升级条目；tag 已创建；全链路 verify 通过。
