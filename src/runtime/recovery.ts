/**
 * 虹启智 Code (对标 Muse Code · 自研内核)
 * 晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹
 *
 * 崩溃恢复扫描（P1 · 对标 Today CN 的 DesktopStartupRecovery）：
 *  - 从会话检查点里筛出"未正常收尾"的会话（status = running / crashed）
 *  - 逐个做可选的内容指纹预检（verifyOne），未通过则标记不可续跑并给出原因
 *  - 纯读取，不改任何状态；真正续跑仍走既有 `fhcode resume <runId>`
 *
 * ⚠️ 来源说明：本文件在 2026-12-03 磁盘事故中随未跟踪文件丢失，此处按 cli/cmds/recover 与
 *    web/server 两处调用面重建，对外契约保持一致。
 */
import type { RunId } from '../shared/types';
import type { SessionCheckpoint } from './session-persist';

/** 一条可恢复会话的摘要（供 CLI 表格与 Web JSON 复用） */
export interface RecoverableSession {
  runId: RunId;
  goal: string;
  cwd: string;
  /** 中断时的状态：running（进程被杀）/ crashed（异常退出） */
  status: 'running' | 'crashed';
  iterations: number;
  costUsd: number;
  /** 改动文件数量（不是列表，便于 CLI 单行展示） */
  touchedFiles: number;
  updatedAt: string;
  /** 是否可安全续跑 */
  resumable: boolean;
  /** 不可续跑的原因 */
  reason?: string;
}

export interface RecoverOptions {
  /** 单个会话的完整性预检；返回 false 表示不可续跑。抛错按"可续跑"处理（不阻断恢复） */
  verifyOne?: (cp: SessionCheckpoint) => Promise<boolean>;
  /** 指定状态过滤（缺省 = running + crashed 全量） */
  statuses?: Array<'running' | 'crashed'>;
}

/** 是否为中断态（需要恢复） */
export function isInterrupted(cp: SessionCheckpoint | null | undefined): boolean {
  return !!cp && (cp.status === 'running' || cp.status === 'crashed');
}

/**
 * 扫描检查点，返回中断会话清单（按 updatedAt 倒序）。
 */
export async function findRecoverable(
  cps: SessionCheckpoint[],
  opts: RecoverOptions = {},
): Promise<RecoverableSession[]> {
  // 状态过滤：缺省 = running + crashed；显式 statuses 时只取交集
  const wanted: Array<'running' | 'crashed'> = opts.statuses ?? ['running', 'crashed'];
  const interrupted = (cps || []).filter((cp) => isInterrupted(cp) && wanted.includes(cp.status as 'running' | 'crashed'));
  const out: RecoverableSession[] = [];

  for (const cp of interrupted) {
    let resumable = true;
    let reason: string | undefined;

    // 无消息历史不可续跑（断点没有可回放的内容）
    const hasMessages = Array.isArray(cp.messages) && cp.messages.length > 0;
    if (!hasMessages) {
      resumable = false;
      reason = '无消息历史，不可续跑';
    }

    // 完整性预检（若提供）：失败 → 不可续跑
    if (resumable && opts.verifyOne) {
      try {
        const pass = await opts.verifyOne(cp);
        if (!pass) {
          resumable = false;
          reason = '完整性预检未通过（内容指纹与清单不一致，疑被篡改）';
        }
      } catch {
        // 预检自身异常不应阻断恢复能力
        resumable = true;
      }
    }

    out.push({
      runId: cp.runId,
      goal: cp.goal || '',
      cwd: cp.cwd || '',
      status: cp.status as 'running' | 'crashed',
      iterations: typeof cp.iterations === 'number' ? cp.iterations : 0,
      costUsd: typeof cp.costUsd === 'number' ? cp.costUsd : 0,
      touchedFiles: Array.isArray(cp.touchedFiles) ? cp.touchedFiles.length : 0,
      updatedAt: cp.updatedAt || cp.createdAt || '',
      resumable,
      reason,
    });
  }

  return out.sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}
