/**
 * 虹启智 Code (对标 Muse Code · 自研内核)
 * 晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹
 *
 * S1 强隔离双层架构：执行层只依赖此最小接口，禁止反向 import 决策层模块。
 * 通过工厂注册模式解耦：执行层（core/harness）经 resolveOrchestratorPortFactory
 * 获取 OrchestratorPort 实例，决策层（agent/*、cli/*）保持直接 import 不变。
 *
 * 本模块同时承载编排器跨层共享的中性类型定义（OrchestratorSecurity /
 * OrchestratorEvent / ResumeContext），决策层 agent/orchestrator 从此处 re-export
 * 保持向后兼容，执行层不再需要 import 决策层模块即可拿到这些类型。
 */

import type { SandboxMode, SandboxRules } from '../tools/sandbox';
import type { HookConfig } from '../runtime/hooks';
import type { ChatMessage } from '../models/model.interface';

/** 编排器安全配置（跨层共享中性类型） */
export interface OrchestratorSecurity {
  shellAllowlist: string[];
  /** P0-C：shell 前缀黑名单（FH_SHELL_DENY，优先级高于白名单） */
  shellDenylist?: string[];
  requireApproval: boolean;
  /** P0-2：沙箱模式（缺省 workspace-write） */
  sandboxMode?: SandboxMode;
  /** P0-2：网络域名规则 */
  networkRules?: SandboxRules;
  /** P2-1：hooks 确定性控制 */
  hooks?: HookConfig[];
}

/**
 * P0-1 流式事件：编排器关键节点的实时事件流，CLI 可据此增量打印到 stdout。
 * 不引入任何渲染逻辑，事件与展示解耦（后续 TUI 可复用同一事件流）。
 */
export type OrchestratorEvent =
  | { type: 'model.response'; provider: string; model: string; content: string; toolCalls: string[] }
  | { type: 'tool.call'; name: string; args: Record<string, unknown> }
  | { type: 'tool.result'; name: string; ok: boolean; output: string }
  | { type: 'self-heal'; category: string; iteration: number; strategy?: 'bypass-and-continue' | 'reflect-retry' | 'loop-break' | 'loop-break-fortified' | 'text-only-nudge' | 'no-progress-warn' | 'no-progress-abort' | 'model-rotated' | 'stall-warn' | 'stall-abort' }
  | { type: 'context.compact'; originalLength: number; compressedLength: number }
  | { type: 'steer'; message: string }
  | { type: 'plan'; steps: string[] }
  | { type: 'session.end'; iterations: number; costUsd: number; ok: boolean };

/** M3 resume 上下文：携带已完成的对话与计数，避免重复执行 */
export interface ResumeContext {
  messages: ChatMessage[];
  iterations: number;
  costUsd: number;
  touchedFiles: string[];
}

/** OrchestratorPort 的执行结果结构 */
export interface OrchestratorPortResult {
  ok: boolean;
  finalAnswer: string;
  iterations: number;
  costUsd: number;
  logFile?: string;
  runId?: string;
}

export interface OrchestratorPort {
  /**
   * 执行一个目标，返回执行结果。
   * @param goal 目标描述字符串
   * @param resume 可选的续接上下文
   */
  run(goal: string, resume?: ResumeContext): Promise<OrchestratorPortResult>;
}

/**
 * 工厂函数类型：接收依赖参数，返回 OrchestratorPort 实例。
 * deps 由调用方（启动入口或任务装配层）提供，包含构造 Orchestrator 所需的
 * ModelRouter / ToolRegistry / EventLog / SessionStore 等依赖。
 */
export type OrchestratorPortFactory = (deps: unknown) => OrchestratorPort;

let registeredFactory: OrchestratorPortFactory | null = null;

/**
 * 注册 OrchestratorPort 工厂。启动入口最早处调用，
 * 后续所有执行层模块经 resolve 获取实例。
 */
export function registerOrchestratorPortFactory(factory: OrchestratorPortFactory): void {
  registeredFactory = factory;
}

/**
 * 清空已注册的工厂（仅供测试隔离使用）。
 * 测试进程经 --import 预加载会在全局注册一个工厂，而 orchestrator-port 自身的
 * 单元测试需要验证「未注册时应抛错」的初始状态，故提供此重置入口。
 * 生产代码不应调用。
 */
export function resetOrchestratorPortFactory(): void {
  registeredFactory = null;
}

/**
 * 解析已注册的工厂并调用其创建 OrchestratorPort 实例。
 * 未注册时抛出明确错误，提示先在启动入口调用 registerOrchestratorPortFactory。
 */
export function resolveOrchestratorPortFactory(deps: unknown): OrchestratorPort {
  if (!registeredFactory) {
    throw new Error(
      'OrchestratorPortFactory 未注册：请在启动入口（src/cli/index.ts main 函数最早处）调用 registerOrchestratorPortFactory 后再使用执行层 Orchestrator。',
    );
  }
  return registeredFactory(deps);
}
