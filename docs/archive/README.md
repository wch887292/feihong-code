# 历史文档归档区

> 晋江市虹启智信息咨询工作室 / 飞扬研发中心 / 负责人 吴赐虹

本目录存放**旧版本说明书、历史复盘/审计报告、一次性跑分报告**。内容为决策留痕，全部保留、未删除。归档日期：2026-12-08。

## ⚠️ 重要提醒：`全面复盘_50轮深度审计_v7.2.0.md` 已过期

该文档列出的「12 个死代码模块约 4,000 行」结论基于 v7.2.0。经 2026-12-08 在 v8.13.8 实测核查，**其中 7 个模块已被 `src/web/extra-apis.ts` 与 `src/web/server.ts` 真实接线**：

- `voice/voice-programming.ts`、`knowledge/library.ts`
- `integrations/figma.ts`、`integrations/sso.ts`、`integrations/collaboration.ts`
- `plugins/manager.ts`、`self-evolve/hook.ts`（hook 被 self-heal-scheduler 每天 00:00 调用）

**请勿依据该旧清单删除模块。** 当前真实零引用清单见项目根目录 `fhcode冷门可减项探查清单_20261208.md`。

## 归档清单

- 版本升级说明：UPGRADE-v7.9.0 / v8.0.0 / 7.2.0 / GUIDE_7_5 / 7_6
- 旧说明书：产品说明书-v8.6.0、使用说明书-v8.0.0 / v8.0.1
- 历史复盘：全面复盘_50轮深度审计 / 6项重点核查 / 运行时实测版（均 v7.2.0）
- 评测报告：SWE-bench 系列 ×3、横向测评_TodayCN
- 其他：P1.1-P3-P5 工程实施总结、合规认证准备清单_v7.2.0、安全白皮书_v7.2.0

当前有效文档（使用说明书.md / 技术说明书.md / 部署说明书.md 等无版本后缀者）仍留在 `docs/` 原位。
