/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * P0-3 代码安全审计命令：fhcode audit <路径> [--json]
 * 带路径时走静态代码审计（runCodeAudit），输出 JSON/Markdown 报告；
 * 不带路径时由 index.ts 回落到 M4 审计记录查询（runAudit）。
 */
import { resolve } from 'path';
import { runCodeAudit, generateAuditReport, type AuditFinding } from '../../security/code-audit';

/** fhcode audit <路径> [--json]：静态代码安全审计（P0-3），支持单文件与目录递归 */
export function runCodeAuditCmd(target: string, json: boolean): void {
  const abs = resolve(target);
  const findings: AuditFinding[] = runCodeAudit(abs);
  const report = generateAuditReport(findings, json ? 'json' : 'markdown');
  console.log(report);

  if (!json) {
    const p0 = findings.filter((f) => f.severity === 'P0').length;
    const p1 = findings.filter((f) => f.severity === 'P1').length;
    console.log(`\n汇总: 共 ${findings.length} 项发现（P0: ${p0} / P1: ${p1}）`);
    if (p0 > 0) {
      console.log('⚠️ 存在 P0 级风险，建议立即修复');
      process.exitCode = 1;
    }
  }
}
