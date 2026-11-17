# S2 桌面 Agent 能力强化报告

晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹

## 改造目标

落实 PLAN.md S2 阶段（P0-2 桌面 Agent 能力强化，对标 vercel agent-desktop）：
为 fhcode 的桌面操作链路补齐「前置校验 → 执行 → 复核」三段式守卫、临时文件强制归档、
目录差异校验、标准化操作报告与全程事件留痕，使桌面自动化操作可审计、可回溯、可兜底。

## 能力清单

| 模块 | 能力 |
|------|------|
| `src/tools/desktop/desktop-guard.ts` | 三段式守卫：`DesktopGuard` 类（guardPath 危险路径拦截 / createSnapshot 快照 / preCheck 前置校验 / postCheck 复核）+ 既有函数式 API（runGuardedDesktopAction 等）双形态；拦截系统目录、用户个人目录、`..` 逃逸；删除/覆盖/移动类操作强制生成含路径、大小、mtime、sha256 的校验快照 |
| `src/tools/desktop/archive-root.ts` | 归档约束：`ARCHIVE_ROOT = C:/Users/Administrator/Doubao`；`resolveArchivePath` 将相对路径一律重定向到归档根（返回 absolute/redirected/reason），`..` 逃逸与空路径直接拒绝；`shouldArchiveRedirect` / `listArchiveRedirections` 内存留痕；`FH_ARCHIVE_ROOT` 环境变量支持测试隔离；`DesktopEventLog` append-only JSONL 桌面事件日志 |
| `src/tools/desktop/dir-diff.ts` | 目录差异校验：`scanDirectory` 递归扫描（sha256 指纹 + defaultIgnorePatterns 忽略 node_modules/.git 等）、`diffDirectories` 输出新增/删除/修改清单与摘要、`fileHashOf` 单文件哈希、`validateDiff` 复核风险点 |
| `src/tools/desktop/desktop-report.ts` | 标准化操作报告：`OperationReport` 含操作类型、目标路径、前置校验结果、风险点、回滚方案；报告 JSON 落盘 `reports/desktop/`，并写入桌面事件日志 |
| `src/tools/desktop/desktop.tool.ts` | act 工具接入：每次桌面操作自动产出操作报告并落盘，前置/落盘/结果三阶段写入 DesktopEventLog，返回值附带报告路径供上层审计 |

## 验证矩阵

| 验证项 | 命令 | 实测结果 |
|--------|------|----------|
| 类型检查 | `npm run typecheck` | ✅ 无报错通过 |
| 构建 | `npm run build` | ✅ tsc + copy-web 全部通过 |
| 守卫单测 | `node --test ... tests/unit/desktop-guard.test.ts` | ✅ 15/15（危险路径拦截、逃逸拦截、快照完整性、复核比对、删除/覆盖/移动前置校验） |
| 归档单测 | `node --test ... tests/unit/archive-root.test.ts` | ✅ 12/12（常量、重定向、逃逸拒绝、根路径、事件留痕、路径形态一致） |
| 差异单测 | `node --test ... tests/unit/dir-diff.test.ts` | ✅ 15/15（空目录、新增/删除/修改识别、同哈希不误报、忽略规则、摘要统计） |
| 合计 | — | ✅ 42/42 全绿，0 失败 |

测试全部使用临时目录，未触碰任何真实用户文件；归档根通过 `FH_ARCHIVE_ROOT` 指向临时沙箱验证。

## 回滚方案

- 本次改动集中于 `src/tools/desktop/`（5 个文件）与 `tests/unit/`（3 个文件）、`reports/upgrade-20261117/`（本报告），均为新增能力，不改变既有工具默认行为。
- 快速回滚：`git revert <本次 commit>` 即可整体撤销；或按文件级回滚——桌面守卫回滚仅影响 `desktop.tool.ts` 的 act 链路，归档约束与差异校验为独立新模块，删除对应文件即可，无残留状态。
- 事件日志落在 `~/.feihong-code/event-log/desktop.jsonl`（append-only），回滚后可保留作审计存档；操作报告落在仓库 `reports/desktop/`，可整目录归档或删除。
- 所有测试经 `FH_ARCHIVE_ROOT` 隔离在系统临时目录，回滚无需清理任何用户数据。

## 遗留风险

- `DesktopGuard.guardPath` 的用户个人目录名单（Documents/Downloads/Desktop/Pictures/Music/Videos）为硬编码初始集，后续可经环境变量扩展。
- `resolveArchivePath` 对工作区内绝对路径不重定向（由工具层自行管理），若后续要求「全仓库临时文件一律进归档根」，需在文件工具写入入口统一接入该判断。
- 桌面事件日志与主 EventLog 相互独立（工具层无 EventLog 注入），S8 总验收时可评估是否合并为统一审计流。

## 执行过程备注

本阶段由 fhcode 执行主体完成大部分编码；fhcode 在收尾阶段触发无产物熔断后，由调度侧（WorkBuddy）按质检兜底职责完成：实现与测试的 API 对齐（archive-root 重定向语义、dir-diff 路径入参、desktop-guard 类 API 增补）、未使用导入清理、测试用例顺序与目录创建修正、全链验证与本报告。
