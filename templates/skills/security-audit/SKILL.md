---
name: "安全审计（OWASP）"
description: "对代码进行安全审计：OWASP Top 10、敏感信息、依赖漏洞、注入风险。"
---

# 安全审计（OWASP）

<!-- 模板占位：使用 `fhcode skill-new <name> --template security-audit` 复制并定制 -->

## 触发
当用户说"安全审计/检查安全问题/有没有漏洞"时使用。

## 内置命令（P0-3）
fhcode 已内置静态代码审计器（`src/security/code-audit.ts`），优先直接调用：

```bash
fhcode audit <路径>           # Markdown 报告：目录递归或单文件
fhcode audit <路径> --json    # JSON 报告（含 summary 汇总）
```

- 四类风险：dangerous-function（eval / new Function / child_process / 动态 require）、
  path-traversal（../ 穿越 / path.join 拼接 .. / 绝对路径字面量）、
  privilege-escalation（绕过审批直接写盘）、hardcoded-secret（ak/sk/token/password 硬编码）
- 每条发现输出：文件、行号、等级（P0/P1/P2）、规则ID、证据片段（密钥脱敏）、修复建议
- 存在 P0 发现时命令退出码为 1，可作为质量门禁

## 执行步骤
1. 先运行 `fhcode audit <目标目录>` 获取静态扫描基线结果
2. 在静态结果之上补充人工审计面：
   - 注入：SQL/命令/路径/XSS（拼接用户输入处重点）
   - 敏感信息：密钥/令牌/个人数据是否落库、日志、响应
   - 认证授权：越权访问、弱校验、会话管理
   - 依赖：npm audit / osv-scanner 结果解读
3. 逐项给出：位置、漏洞类型（映射 OWASP Top 10）、风险等级、修复代码
4. 输出修复优先级：P0（立即修）/ P1（近期）/ P2（规划）

## 输出格式
审计报告：发现清单（位置+类型+等级+修复方案）+ 优先级 + 未发现项声明（限定检查范围）。
可直接引用 `fhcode audit` 的 Markdown 输出作为附录。

## 自检与边界
- 只报告已确认的问题，不夸大；每项标注证据位置
- 敏感信息不得在输出中明文展示完整密钥/令牌（脱敏展示）
- 明确声明未检查范围，不声称"全库无漏洞"
