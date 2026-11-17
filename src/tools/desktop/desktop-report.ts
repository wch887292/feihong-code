/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * P0-2 桌面操作报告模块：每次桌面操作自动产出结构化操作报告。
 *
 * 报告字段：操作类型、目标路径、前置校验结果、风险点、回滚方案。
 * 报告落盘 reports/desktop/ 目录，并通过 DesktopEventLog 记录事件。
 */
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import {
  type DesktopEventLog,
  type DesktopEventType,
  normalizePath,
} from './archive-root';

/** 操作报告对象 */
export interface OperationReport {
  ts: string;
  runId: string;
  operationType: string;        // 操作类型（桌面动作名 / 文件操作名）
  targetPath: string;           // 目标路径（窗口标题 / 命令 / 文件路径）
  preCheckResult: {
    ok: boolean;
    reason?: string;
    riskPoints: string[];
  };
  riskPoints: string[];         // 综合风险点（前置校验风险点 + 执行后复核风险点）
  rollbackPlan: string;         // 回滚方案
  executed: boolean;
  outcome?: string;             // 执行结果摘要
}

/** 报告默认落盘目录：仓库根 reports/desktop/ */
export function defaultReportDir(): string {
  // src/tools/desktop/ → 仓库根/reports/desktop
  return resolve(__dirname, '../../../reports/desktop');
}

/**
 * 根据操作类型给出回滚方案。
 * 桌面 UI 操作多无法自动回滚，给出人工回滚指引；
 * 文件高危操作（delete/overwrite/move/rename）给出基于快照的恢复方案。
 */
export function rollbackPlanFor(operationType: string, preCheckSnapshot?: unknown): string {
  const guardedFileOps = ['delete', 'overwrite', 'move', 'rename', 'copy_over'];
  if (guardedFileOps.includes(operationType)) {
    if (preCheckSnapshot) {
      return `文件高危操作，回滚需从校验快照恢复：快照含原路径/大小/mtime/sha256，可用备份文件或内容哈希比对后还原`;
    }
    return `文件高危操作（${operationType}），回滚需基于操作前校验快照恢复原始文件内容与位置`;
  }
  const plans: Record<string, string> = {
    type: '撤销输入：在目标窗口按 Ctrl+Z 撤销刚输入的文本，若已提交则手动删除',
    click: 'UIA 点击不可自动回滚，需人工复核点击后的界面状态并手动恢复',
    mouse_click: '坐标点击不可自动回滚，需人工复核点击位置的影响并手动恢复',
    drag: '拖拽不可自动回滚，需人工将元素拖回原位或重新排列',
    scroll: '滚动仅改变视图位置，回滚：重新滚动回原位置即可',
    terminal_send: '终端命令回滚：重新执行逆向命令（如删除已创建文件、回退已修改配置）',
    launch: '回滚：关闭已启动的应用进程（任务管理器结束进程），清理其产生的临时文件',
  };
  return plans[operationType] ?? '该操作无标准回滚方案，需人工复核现场状态后手动恢复';
}

/**
 * 组装操作报告对象。
 */
export function buildOperationReport(
  operationType: string,
  targetPath: string,
  opts: {
    runId: string;
    preCheckOk: boolean;
    preCheckReason?: string;
    preCheckRiskPoints?: string[];
    executed: boolean;
    outcome?: string;
    preCheckSnapshot?: unknown;
  },
): OperationReport {
  const preCheckRiskPoints = opts.preCheckRiskPoints ?? [];
  return {
    ts: new Date().toISOString(),
    runId: opts.runId,
    operationType,
    targetPath: normalizePath(targetPath),
    preCheckResult: {
      ok: opts.preCheckOk,
      reason: opts.preCheckReason,
      riskPoints: preCheckRiskPoints,
    },
    riskPoints: [...preCheckRiskPoints],
    rollbackPlan: rollbackPlanFor(operationType, opts.preCheckSnapshot),
    executed: opts.executed,
    outcome: opts.outcome,
  };
}

/**
 * 把操作报告落盘到 reports/desktop/，文件名含时间戳与操作类型。
 * 返回落盘路径。落盘失败不抛错（仅返回空字符串，由调用方降级处理）。
 */
export function writeOperationReport(
  report: OperationReport,
  reportDir?: string,
): string {
  const dir = reportDir ?? defaultReportDir();
  try {
    mkdirSync(dir, { recursive: true });
    const safeType = report.operationType.replace(/[^a-z0-9_-]/gi, '_');
    const tsTag = report.ts.replace(/[:.]/g, '-').slice(0, 19);
    const file = join(dir, `${tsTag}-${safeType}.json`);
    writeFileSync(file, JSON.stringify(report, null, 2), 'utf8');
    return normalizePath(file);
  } catch {
    return '';
  }
}

/**
 * 把报告事件写入桌面事件日志（desktop.operation）。
 */
export function logOperationReport(
  eventLog: DesktopEventLog,
  report: OperationReport,
  extra?: Record<string, unknown>,
): void {
  eventLog.append('desktop.operation', {
    operationType: report.operationType,
    targetPath: report.targetPath,
    preCheckOk: report.preCheckResult.ok,
    executed: report.executed,
    riskPoints: report.riskPoints,
    ...extra,
  });
}

/** 判断报告目录是否存在（供测试/校验用） */
export function ensureReportDir(reportDir?: string): string {
  const dir = reportDir ?? defaultReportDir();
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** 列出报告目录内已有报告（供测试/审计用） */
export function listReports(reportDir?: string): string[] {
  const dir = reportDir ?? defaultReportDir();
  if (!existsSync(dir)) return [];
  try {
    const { readdirSync } = require('fs') as typeof import('fs');
    return readdirSync(dir)
      .filter((f: string) => f.endsWith('.json'))
      .map((f: string) => normalizePath(join(dir, f)));
  } catch {
    return [];
  }
}

/** 追加一行文本到报告目录的审计流水（append-only） */
export function appendAuditLine(reportDir: string, line: string): void {
  try {
    mkdirSync(reportDir, { recursive: true });
    appendFileSync(join(reportDir, 'audit.log'), line + '\n', 'utf8');
  } catch {
    // 审计流水写入失败不阻断主流程
  }
}

export type { DesktopEventLog, DesktopEventType };
