/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * 统一留痕管道（S1 双层架构·执行层审计闭环）：
 *  把「任务开始 / 任务结束」的留痕动作收敛到单一管道，统一对接：
 *   - EventLog：append-only JSONL，写入 task.audit.start / task.audit.finish 事件
 *   - Provenance：为 touchedFiles 生成内容指纹清单（sha256，对标 Today CN checksums.json）
 *   - Trajectory：finish 事件落盘后即构成轨迹的一条记录（EventLog JSONL 即轨迹数据源）
 *
 * 设计约束：
 *  - 纯留痕，不参与决策；所有方法内部失败只记录警告，绝不抛出中断主流程。
 *  - EventLog 实例由调用方注入，便于复用既有 runId 与日志目录。
 *  - baseDir 可选：作为 touchedFiles 相对路径的解析基准，缺省取 process.cwd()。
 */
import type { RunId } from '../shared/types';
import { logger } from '../shared/logger';
import { EventLog } from './event-log';
import { buildCheckpointManifest, type FileFingerprint } from './provenance';
import type { SessionCheckpoint } from './session-persist';

/** 任务留痕上下文 */
export interface AuditContext {
  /** 会话 / 运行唯一标识 */
  runId: RunId;
  /** 任务唯一标识 */
  taskId: string;
  /** 任务目标（用于留痕可读性） */
  goal: string;
}

/**
 * 统一留痕管道。
 * 调用方在任务开始时调用 start，任务结束时调用 finish，即可获得完整的审计留痕。
 */
export class AuditPipeline {
  private readonly eventLog: EventLog;
  private readonly baseDir: string;

  constructor(eventLog: EventLog, baseDir?: string) {
    this.eventLog = eventLog;
    this.baseDir = baseDir ?? process.cwd();
  }

  /**
   * 任务开始留痕：向 EventLog 写入一条 task.audit.start 事件。
   * 失败仅记录警告，不抛出。
   */
  async start(ctx: AuditContext): Promise<void> {
    try {
      await this.eventLog.append('task.audit.start', {
        taskId: ctx.taskId,
        goal: ctx.goal,
        baseDir: this.baseDir,
      });
    } catch (e) {
      logger.warn('audit-pipeline start failed', {
        taskId: ctx.taskId,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  /**
   * 任务结束留痕：
   *   1. 调用 provenance 为 touchedFiles 生成内容指纹清单（sha256）
   *   2. 向 EventLog 写入一条 task.audit.finish 事件（含指纹清单）
   *   3. 该事件落盘后即构成 trajectory 的一条轨迹记录（EventLog JSONL 即轨迹数据源）
   * 失败仅记录警告，不抛出。
   */
  async finish(ctx: AuditContext, touchedFiles: string[]): Promise<void> {
    try {
      const fingerprints = await this.buildFingerprints(ctx, touchedFiles);
      await this.eventLog.append('task.audit.finish', {
        taskId: ctx.taskId,
        goal: ctx.goal,
        baseDir: this.baseDir,
        touchedFileCount: fingerprints.length,
        touchedFiles: fingerprints,
      });
    } catch (e) {
      logger.warn('audit-pipeline finish failed', {
        taskId: ctx.taskId,
        error: e instanceof Error ? e.message : String(e),
      });
    }
  }

  /**
   * 复用 provenance 的 buildCheckpointManifest 为 touchedFiles 生成指纹清单。
   * 构造最小 SessionCheckpoint（留痕不关心对话内容，只关心被改动文件），
   * 取其 checksums 作为 touchedFiles 指纹清单。
   */
  private async buildFingerprints(
    ctx: AuditContext,
    touchedFiles: string[],
  ): Promise<FileFingerprint[]> {
    const now = new Date().toISOString();
    const checkpoint: SessionCheckpoint = {
      runId: ctx.runId,
      goal: ctx.goal,
      cwd: this.baseDir,
      createdAt: now,
      updatedAt: now,
      status: 'done',
      iterations: 0,
      costUsd: 0,
      messages: [],
      touchedFiles,
    };
    const manifest = await buildCheckpointManifest(checkpoint);
    return Object.values(manifest.checksums);
  }
}
