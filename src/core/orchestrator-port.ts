/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * S1 强隔离双层架构：执行层只依赖此最小接口，禁止反向 import 决策层模块。
 * 方法签名参照 src/agent/orchestrator.ts 的 run 方法。
 */
import type { StandardTaskCommand } from './standard-command';

export interface OrchestratorPort {
  /** 执行一个标准化任务命令，返回执行结果 */
  run(command: StandardTaskCommand): Promise<{ ok: boolean; finalAnswer: string; iterations: number; costUsd: number }>;
}
