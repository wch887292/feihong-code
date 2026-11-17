/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * S1 强隔离双层架构：标准化执行指令接口。
 * 决策层（agent/*）只能经此接口下发任务，禁止直接调用执行层实现。
 */
export interface StandardTaskCommand {
  /** 任务唯一标识 */
  taskId: string;
  /** 目标技能/指令标识 */
  skillId: string;
  /** 任务输入参数 */
  inputs: Record<string, unknown>;
  /** 权限声明（shellAllowlist / 网络规则等） */
  permissions: string[];
  /** 任务截止时间（ISO 8601），可选 */
  deadline?: string;
  /** 审计级别：'minimal' | 'standard' | 'full' */
  auditLevel: 'minimal' | 'standard' | 'full';
}
