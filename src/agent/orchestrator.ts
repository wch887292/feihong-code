/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * 编排器：ReAct 循环（模型 → 工具调用 → 结果回填 → 完成）。
 * 依赖注入 ModelRouter / ToolRegistry / EventLog / SessionStore，便于测试与替换。
 *
 * M3 增强：
 *  - run(goal, resume?) 支持从检查点续跑（中断任务恢复）
 *  - 每轮迭代后通过 persist 回调落盘检查点（含完整对话、迭代数、成本、被改文件）
 *
 * M6 增强：
 *  - 自我修复循环：错误自动识别 + 反思重试（最多 FH_MAX_RETRY_ERRORS 次）
 *  - 上下文压缩：长时任务自动压缩早期消息（每 FH_CONTEXT_COMPACT_EVERY 次迭代）
 *  - 经验学习：会话完成后提取经验并保存
 *  - 模型性能追踪：自动记录各 provider 成功率，影响后续路由选择
 */
import type { ModelRouter } from '../models/model-router';
import type { ToolRegistry } from '../tools/tool.registry';
import type { ChatMessage, ChatResponse } from '../models/model.interface';
import type { CapabilityTag } from '../shared/types';
import type { EventLog } from '../runtime/event-log';
import type { ToolGuard } from '../tools/tool.interface';
import type { SessionStore } from '../runtime/session-store';
import type { SessionCheckpoint, SessionStatus } from '../runtime/session-persist';
// S1 步骤2b：跨层共享中性类型迁移至 core/orchestrator-port，此处 re-export 保持向后兼容
import type {
  OrchestratorSecurity,
  OrchestratorEvent,
  ResumeContext,
  OrchestratorPort,
} from '../core/orchestrator-port';
export type { OrchestratorSecurity, OrchestratorEvent, ResumeContext } from '../core/orchestrator-port';
import { buildSystemPrompt } from './self-awareness';
import { planTask } from './planner';
import { buildRepoInstructionsPrompt, buildSpecContextPrompt, scopedInstructionsFor } from './repo-context';
import { discoverSkills, buildSkillIndexPrompt } from '../skills/skill-loader';
import { logger } from '../shared/logger';
import { loadSyncConfig } from '../features/sync-client/config';
import { pushSnapshot } from '../features/sync-client/pusher';
import type { CodeGraph } from './symbol-index';
import { buildCodeGraph, loadCachedCodeGraph, cacheCodeGraph, incrementalUpdate } from './symbol-index';
import { buildRagContext } from './code-rag';
import type { LayeredMemory } from './layered-memory';
import { readFileSync, statSync } from 'fs';
import { join } from 'path';
import { withSpan } from '../runtime/otel';
import {
  classifyError,
  injectReflection,
  countConsecutiveErrors,
  logRecoveryAttempt,
  type ErrorAnalysis,
} from './self-heal';
// P2 框架遗留修复③：任务收尾强制验证——复用现成基建，不新写验证器
import { readRepository, type RepoSnapshot } from './repo-reader';
import { verifyBuild, verifyTests, type VerifyResult, type VerifyStep, type VerifyStatus } from './swe-verifier';
import { verifyArtifacts } from './artifact-verifier';
import { buildContextBrief } from './context-brief';

/**
 * 判别性目标签名（context-brief 接线，收紧首轮 systemPrompt）：
 * 用轻量仓库快照（maxFiles 400，不含预览）+ 纯函数 buildContextBrief 抽一段紧凑 markdown，
 * 前置进首轮 systemPrompt，替代「整段全仓 RAG + 全量记忆」的膨胀。任何异常都静默返回空串，
 * 绝不因 brief 构建失败影响首轮启动。
 */
export function buildOrchestratorBrief(goal: string, cwd: string): string {
  try {
    const snapshot = readRepository(cwd, { includePreviews: false, maxFiles: 400 });
    const brief = buildContextBrief(goal, snapshot);
    return brief.briefText;
  } catch {
    return '';
  }
}

/** 全局空转熔断阈值（2026-10-05 第三次事故修复）：
 *  跨工具累计「重复调用强制失败」达 WARN 次注入强指令，达 ABORT 次硬终止。
 *  覆盖「read_file 循环 → 换 list_dir 继续循环」这类绕过单 cacheKey 检测的打转。 */
const NO_PROGRESS_WARN = 5;
const NO_PROGRESS_ABORT = 8;
/** 模型空输出熔断阈值（2026-10-22 事故修复）：
 *  模型连续 N 轮「无工具调用 且 content 为空/仅空白」→ 判定大会话退化窗口，
 *  异常终止并给出诊断（查模型/key、拆窄 goal），不再静默 ok:true 收尾、0 产出。
 *  区别于 NO_PROGRESS（数重复工具调用）与 text-only-nudge（数计划性文字）。 */
const EMPTY_CONTENT_ABORT = 3;
import {
  advanceStallStreak,
  buildStallAbortMessage,
  buildStallWarnMessage,
  fileContentDigest,
  isProgressiveShellCommand,
  stallVerdict,
} from './stall-detector';
import { compactContext, shouldCompact, getCompactionThreshold, shouldCompactByTokens, compactContextByTokens } from './context-compactor';
import {
  extractExperience,
  upsertExperience,
  retrieveRelevantExperiences,
  generateExperiencePrompt,
  updateExperienceUsage,
  extractFixPattern,
  type Experience,
} from './experience';
import { loadMemExpConfig } from '../memory/mem-exp-config';

/**
 * 完成协议（2026-10-05「叙述即完成」缺陷修复）：
 * 免费小模型首轮常输出计划性文字（如「我将创建项目…」）而不调工具，
 * 旧逻辑直接把纯文本当最终答案结束任务，实际未做任何工作。
 */

/**
 * token 预算默认值（按 token 预算裁剪兜底值）：当 deps.contextMaxTokens 与
 * 环境变量 FH_CONTEXT_MAX_TOKENS 均未提供时，用此值作为上下文 token 上限，
 * 避免 token 预算判断因 undefined 被短路。
 */
export const DEFAULT_TOKEN_BUDGET = 48000;

/**
 * 解析 token 压缩预算（纯函数，供主循环与单测复用）：
 * - FH_TOKEN_COMPACT=0 → 返回 0，表示关闭 token 预算压缩（回退到仅按条数压缩，行为与改造前一致）；
 * - 否则读 FH_CONTEXT_MAX_TOKENS，若为 ≥1000 的有限数字则原样返回；
 * - 兜底返回 DEFAULT_TOKEN_BUDGET（48000）。
 * 用 try 包住 Number 转换，任何异常都不抛。
 */
export function resolveTokenBudget(): number {
  if (process.env.FH_TOKEN_COMPACT === '0') return 0;
  try {
    const raw = process.env.FH_CONTEXT_MAX_TOKENS;
    if (raw) {
      const n = Number(raw);
      if (Number.isFinite(n) && n >= 1000) return n;
    }
  } catch {
    // Number 转换异常静默，走默认兜底
  }
  return DEFAULT_TOKEN_BUDGET;
}

/**
 * 工具输出长度上限（纯函数，避免单条超长输出灌入 messages 导致 token 累积）：
 * - FH_TOOL_OUTPUT_FULL=1 → 原样返回，不截断（回退开关）；
 * - text 长度 ≤ cap → 原样返回；
 * - 否则保留头部 8000 字符 + 尾部 3000 字符，中间插入「… 已截断 N 字符 超长工具输出 …」。
 */
export function capToolOutput(text: string, cap: number = 12000): string {
  if (process.env.FH_TOOL_OUTPUT_FULL === '1') return text;
  if (text.length <= cap) return text;
  const head = 8000;
  const tail = 3000;
  const omitted = text.length - head - tail;
  return text.slice(0, head) + `\n… 已截断 ${omitted} 字符 超长工具输出 …\n` + text.slice(text.length - tail);
}

/** 剥离思考模型的 think 标签与 FINAL: 前缀，得到干净最终答案 */
export function extractFinalAnswer(raw: string): string {
  let text = (raw || '').trim();
  // 思考模型兼容：移除成对 think 标签（多段全剥）
  text = text.replace(/<think[\s\S]*?<\/think\s*>/gi, '').trim();
  // 某些模型输出被截断只留未闭合的开头标签
  text = text.replace(/^<think[^>]*>/i, '').trim();
  // 完成协议：剥离 FINAL: 前缀（大小写不敏感）
  text = text.replace(/^final\s*:\s*\n?/i, '').trim();
  return text;
}

export type NoToolCallDecision =
  | { action: 'finish'; finalAnswer: string }
  | { action: 'nudge' };

/**
 * 2026-11-09 修复：识别「模型把整段代码当纯文本吐出来」的退化。
 * 旧完成协议只看「是否碰过文件 / FINAL: 前缀 / 连续几轮纯文本」，只要任务早期
 * 写过任意文件，后续整段代码直接吐正文也会被判定完成。这里做保守启发式：
 * 必须「足够长 + 明确代码特征」才拦截，普通 FINAL: 总结与简短示例不受影响。
 */
export function looksLikeUnfiledCode(text: string): boolean {
  const t = (text || '').trim();
  if (!t) return false;
  if (t.includes('【输出被截断】')) return true;
  if (/<dots_function_call>[\s\S]*<invoke\s+name=/i.test(t) && !/<\/dots_function_call>/i.test(t)) return true;
  for (const m of t.matchAll(/```(?:[a-zA-Z0-9_+.-]+)?\s*\n([\s\S]*?)```/g)) {
    const code = m[1] ?? '';
    if (code.length >= 400 && /\b(function|const|let|var|import|class|def)\b|<html|<script|=>|\{/.test(code)) return true;
  }
  return t.length >= 1200 && /<!doctype html|<html[\s>]|<script\b|```(?:html|js|javascript|ts|typescript)/i.test(t);
}

/** 与 looksLikeUnfiledCode 配套的 nudge 文案（供主循环与单测复用） */
export function buildUnfiledCodeNudgeMessage(): string {
  return '⚠️ 检测到你在正文里直接输出了一整段代码，但这些内容**没有落盘**，任务产物并不存在。\n\n'
    + '请立即用 write_file 把代码写入目标文件；大文件必须用 append:true 分段写，每段不超过 200 行。\n'
    + '写完可用 read_file 回读确认闭合标签与语法，再以 FINAL: 开头输出简短总结。禁止把代码贴在回复里当作完成。';
}

/** 墙钟熔断参数（纯函数，便于单测与现场调参）：
 *  FH_TASK_DEADLINE_MINUTES 任务总时长上限（默认 20 分钟，0=禁用）
 *  FH_NO_OUTPUT_TIMEOUT_MINUTES 连续无新增产物的容忍窗口（默认 8 分钟，0=禁用）
 * 旧熔断只数「重复缓存命中」且被任意新成功调用清零，换工具打转 21 分钟都触发不了。 */
export function resolveWallClockLimits(): { deadlineMs: number; noOutputMs: number } {
  const read = (key: string, fallback: number): number => {
    try {
      const raw = process.env[key];
      if (raw === undefined || raw === '') return fallback;
      const n = Number(raw);
      return Number.isFinite(n) && n >= 0 ? n * 60000 : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    deadlineMs: read('FH_TASK_DEADLINE_MINUTES', 20 * 60000),
    noOutputMs: read('FH_NO_OUTPUT_TIMEOUT_MINUTES', 8 * 60000),
  };
}

/**
 * 无工具调用轮次的完成协议判定（纯函数，供主循环与单测复用）：
 * - 已有文件改动（touchedCount > 0）→ 维持原「视为完成」语义
 * - 文本以 FINAL: 开头 → 显式最终答案
 * - 纯文本连击达到 maxNudges → 防死循环兜底，接受为最终答案
 * - 否则 → 注入 nudge 引导模型实际调用工具
 */
export function resolveNoToolCall(
  text: string,
  touchedCount: number,
  textOnlyStreak: number,
  maxNudges = 3
): NoToolCallDecision {
  const t = (text || '').trim();
  const isFinal = /^final\s*:/i.test(t);
  const isDeadLoop = textOnlyStreak >= maxNudges;
  // 2026-11-09 修复：正文含整段未落盘代码时，无论是否写过文件、是否 FINAL: 都先 nudge；
  // 仅在连续 nudge 达上限时放行，避免把「吐代码」退化变成永久死循环。
  if (!isDeadLoop && looksLikeUnfiledCode(t)) {
    return { action: 'nudge' };
  }
  if (touchedCount > 0 || isFinal || isDeadLoop) {
    return { action: 'finish', finalAnswer: extractFinalAnswer(t) };
  }
  return { action: 'nudge' };
}

/** nudge 引导消息文案（完成协议说明，主循环注入与单测断言共用） */
export function buildTextOnlyNudgeMessage(text: string): string {
  return `⚠️ 你只输出了文字说明（"${text.slice(0, 200)}"），但**没有调用任何工具**，任务目标尚未开始执行。\n\n`
    + `请立即调用 write_file、run_shell、read_file 等工具实际推进任务，**不要只输出计划性文字**。\n`
    + `执行期间**每轮都必须调用工具**，禁止只输出文字；只有全部完成后，最后一条回复才允许不调用工具，且必须以 FINAL: 开头输出总结。`;
}

/** 系统提示中的完成协议段落 */
export const COMPLETION_PROTOCOL_PROMPT = `\n\n## 任务完成协议（必须遵守）\n`
  + `- 执行期间每一轮都必须调用工具推进任务（write_file / run_shell / read_file 等），禁止只输出计划性或说明性文字。\n`
  + `- 全部完成后，最后一条回复**不要调用任何工具**，且必须以「FINAL:」开头输出成果总结；此后任务即结束。`;

export interface OrchestratorDeps {
  router: ModelRouter;
  tools: ToolRegistry;
  eventLog: EventLog;
  session: SessionStore;
  cwd: string;
  security: OrchestratorSecurity;
  approve?: (action: string) => Promise<boolean>;
  maxIterations?: number;
  /** M3：每轮迭代后落盘检查点（resume/diff/rollback 依赖） */
  persist?: (cp: SessionCheckpoint) => Promise<void>;
  /** M4：企业守卫（RBAC 策略 + 审批 + 审计），未注入时行为同 M3 */
  guard?: ToolGuard;
  /** M4：单任务成本上限（USD），超出即中止，0/undefined 表示不限 */
  maxCostUsd?: number;
  /** M6：错误自动重试上限（默认 3） */
  maxRetryErrors?: number;
  /** M6：上下文压缩触发阈值（默认 30 条消息） */
  contextCompactEvery?: number;
  /** 上下文 token 预算上限（默认 200000；环境变量 FH_CONTEXT_MAX_TOKENS 可覆盖） */
  contextMaxTokens?: number;
  /** M6：经验目录 */
  experienceDir?: string;
  /** P0-1：流式事件回调（实时输出进度，可选） */
  onEvent?: (ev: OrchestratorEvent) => void;
  /** P1-1：模型能力标签路由（缺省 ['code-gen']；子任务可传 ['code-gen','cheap'] 让低成本模型分担） */
  tags?: CapabilityTag[];
  /** P3-3：插件技能目录（合并进技能发现） */
  pluginSkillDirs?: string[];
  /** P9：外部中断信号（任务停止按钮），触发后中断编排循环与进行中的模型请求 */
  signal?: AbortSignal;
  /** P9：模型调用失败重试上限（默认 3 次，指数退避应对 429 限流） */
  maxModelRetries?: number;
  /** P0-2：RAG 代码检索增强（默认开启），生成前自动加载相关文件上下文 */
  ragEnabled?: boolean;
  /** P0-2：预构建的代码图谱（不传则自动构建/加载缓存） */
  codeGraph?: CodeGraph;
  /** P1-2：分层记忆管理器（不传则不启用，启用后自动压缩+项目记忆召回） */
  layeredMemory?: LayeredMemory;
  /** P3-1：文件写入暂存回调（注入 change-manager.stageChange），AI 生成的修改自动记录到变更面板 */
  stageChange?: (path: string, content: string) => void;
  /** P2-1：SessionStart hooks 注入的额外系统提示（如 pua-ext 行为协议），在 systemPrompt 构建完成后追加 */
  extraSystemPrompt?: string;
  /** M9：steer 事件源（人工指挥/中途改向，由 agent-session 注入） */
  steerSource?: import('./steer').SteerSource;
  /** P2 框架遗留修复③：任务收尾强制验证（默认 true）。
   *  仅当「本次改动了文件 且 仓库有 build/test 命令」时触发，复用 swe-verifier 校验改动产物；
   *  改 0 文件的纯问答/诊断任务不触发，避免空跑。设为 false 可完全关闭（向后兼容）。 */
  enableCloseoutVerify?: boolean;
  /** P2 框架遗留修复③：收尾验证器注入缝（测试可 mock；缺省用 swe-verifier 的 verifyBuild/verifyTests + readRepository） */
  closeoutVerifier?: {
    verify: (snapshot: RepoSnapshot, cwd: string, touchedFiles: string[]) => Promise<VerifyResult>;
  };
}

export interface RunResult {
  ok: boolean;
  finalAnswer: string;
  iterations: number;
  costUsd: number;
  logFile: string;
  runId: string;
  /** M6: 是否触发自愈循环 */
  selfHealed?: boolean;
  /** M6: 经验提取数量 */
  experiencesExtracted?: number;
  /** P2 框架遗留修复③：任务收尾强制验证结果（改动文件 + 有 build/test 命令时生成；验证失败时 ok 应为 false） */
  closeoutVerification?: {
    overall: 'pass' | 'fail' | 'skipped';
    /** 每步命令摘要（name / status / exit） */
    steps: string[];
    /** 验证失败摘要（pass 时为「全部通过」或「未检测到命令，跳过」） */
    summary: string;
  };
}

export class Orchestrator implements OrchestratorPort {
  constructor(private readonly deps: OrchestratorDeps) {}

  /** 成功工具调用结果缓存：key = toolName + JSON.stringify(args)，防止模型重复调用相同工具 */
  private toolResultCache = new Map<string, { ok: boolean; output: string; error?: string }>();
  /** 相同工具+相同参数命中缓存的次数：用于把"重复成功调用"升级为强制失败，交回大模型重新决策 */
  private repeatCallHits = new Map<string, number>();
  /** 全局空转熔断计数（2026-10-05 第三次事故修复）：跨工具累计的「重复调用强制失败」次数，
   *  有新的成功工具执行时清零。单 cacheKey 检测可被「换一个工具继续循环」绕过，
   *  此计数覆盖 read_file 循环 → list_dir 循环这类跨工具打转。 */
  private noProgressStreak = 0;
  /** 全局空转警告是否已注入（每次 run 只注入一次，避免刷屏） */
  private noProgressWarned = false;
  /** 退化轮换：本轮已确认退化（连续空输出 / text-only 死循环）的 provider，
   *  由编排器注入到 router.chat 的 exclude，优先换健康模型继续任务；
   *  仅在一次 run 内有效，run 开始即清空，避免跨任务误伤。 */
  private excludedProviders = new Set<string>();
  /** 文件操作（edit_file / write_file / read_file）针对同一路径的失败计数（2026-10-25 修复）。
   *  旧「重复调用检测」只缓存【成功】结果、失败不入 toolResultCache，且模型常改参数使 cacheKey 每次不同，
   *  于是「edit_file 反复操作不存在的文件」这类【失败循环】完全失守——每次新 cacheKey、每次失败都不计入
   *  noProgressStreak，自愈额度用尽后只注入软提示，模型继续空转。这里按 path 单独兜底拦截。 */
  private fileFailHits = new Map<string, number>();
  /** 语义级碎步空转计数（P0 缺陷一）：探测类调用不清零，实质进展才清零 */
  private stallStreak = 0;
  private stallWarned = false;
  /** 本次 run 是否曾取得过实质进展（2026-11-14 收尾自检误熔断修复）。
   *  为 true 后纯只读收尾自检不再累积 stallStreak；每次 run 重置。 */
  private everAdvanced = false;
  /** 文件内容哈希采样窗口：path -> 上次 digest，用于识别反复读写但内容无净变化 */
  private fileDigestWindow = new Map<string, string>();
  /** 单文件累计触达次数（2026-11-14 空转盲区修复）：用于识别「反复改写同一文件」的打转。
   *  超过 CHURN_CAP 后该文件的改写不再算作进展，避免 stall 连击被反复清零、真正的交付物却一直没写完。 */
  private fileTouchCount = new Map<string, number>();

  async run(goal: string, resume?: ResumeContext): Promise<RunResult> {
    // OTLP 根 span：任务边界。已启用则创建 span 并上报；未启用则透传，零开销
    return await withSpan('fh.task', () => this.runInner(goal, resume));
  }

  private async runInner(goal: string, resume?: ResumeContext): Promise<RunResult> {
    const {
      router, tools, eventLog, session, cwd, security, approve, persist, guard,
      maxRetryErrors = 3,
      contextCompactEvery,
      experienceDir,
    } = this.deps;
    const maxIter = this.deps.maxIterations ?? 50;
    const maxCost = this.deps.maxCostUsd ?? 0;
    // 2026-11-09 修复：任务级墙钟熔断（不再只依赖「重复缓存命中」计数）
    const wallLimits = resolveWallClockLimits();
    const taskStartAt = Date.now();
    let lastOutputAt = taskStartAt;
    let noOutputWarned = false;
    // 经验学习三开关配置（默认全关=老行为，文件缺失/损坏回退默认，绝不抛错）
    const memExpCfg = loadMemExpConfig(cwd);
    // 上下文长度控制：消息条数阈值（默认 30）+ token 预算（默认 200000，可经 FH_CONTEXT_MAX_TOKENS 调大）
    const compactThreshold = getCompactionThreshold({ compactEvery: contextCompactEvery });
    // token 预算：deps 显式值最高优先级，次之环境变量/默认兜底（FH_TOKEN_COMPACT=0 时 tokenBudget=0 关闭 token 压缩）
    const tokenBudget = resolveTokenBudget();
    const contextMaxTokens = this.deps.contextMaxTokens ?? (tokenBudget > 0 ? tokenBudget : undefined);
    // 每次 run 重置工具结果缓存与重复调用计数
    this.toolResultCache.clear();
    this.repeatCallHits.clear();
    this.noProgressStreak = 0;
    this.noProgressWarned = false;
    this.stallStreak = 0;
    this.stallWarned = false;
    this.everAdvanced = false;
    this.excludedProviders.clear();
    this.fileFailHits.clear();
    this.fileDigestWindow.clear();
    this.fileTouchCount.clear();

    let messages: ChatMessage[];
    let loadedExperiences: Experience[] = [];
    let baselineIterations = 0;
    let carryCost = 0;
    const touchedFiles: string[] = resume ? [...resume.touchedFiles] : [];
    let selfHealed = false;
    const errorHistory: ErrorAnalysis[] = [];

    if (resume && resume.messages.length > 0) {
      messages = resume.messages;
      baselineIterations = resume.iterations;
      carryCost = resume.costUsd;
      await eventLog.append('session.resume', { fromIterations: baselineIterations });
    } else {
      // M6: 加权检索相关历史经验（强化学习召回）
      // 经验学习三开关门控：autoExperienceRetrieve 为 false 时跳过检索（默认关=老行为）
      loadedExperiences = (experienceDir && memExpCfg.autoExperienceRetrieve)
        ? await retrieveRelevantExperiences(experienceDir, goal)
        : [];
      const experiencePrompt = generateExperiencePrompt(loadedExperiences);
      // P0-4: 仓库级 AGENTS.md 指令自动注入（存在时）
      const repoPrompt = buildRepoInstructionsPrompt(cwd);
      // SPEC 意图图谱（对标 ThinkRail）：仓库内存在 SPEC.md 时注入持久意图，缓解大会话吐空
      const specPrompt = buildSpecContextPrompt(cwd);
      // P1-2: 技能索引渐进式披露（name+description 常驻，正文由 load_skill 按需加载）
      const skillIndex = buildSkillIndexPrompt(discoverSkills(cwd, this.deps.pluginSkillDirs ?? []));
      // v8.6.0 P1: 自我认知注入（tool-schema 自省；加载失败自动回退基础 prompt）
      const introspection = buildSystemPrompt();
      let systemPrompt = experiencePrompt
        ? `${introspection.prompt}\n\n${experiencePrompt}`
        : introspection.prompt;
      // P-fix（2026-10-05 复盘）：注入运行环境上下文（cwd/平台/shell），根治 agent 幻觉出
      // 不存在的路径（如 Windows 上使用 /root/fhcode）导致命令 exit 1 反复空转
      {
        const isWin = process.platform === 'win32';
        const shellHint = isWin
          ? (process.env.COMSPEC || 'cmd.exe')
          : (process.env.SHELL || '/bin/bash');
        systemPrompt += `\n\n## 运行环境（必须遵守）\n`
          + `- 当前工作目录（cwd）：${cwd}\n`
          + `- 操作系统/平台：${process.platform}${isWin ? '（Windows）' : ''}\n`
          + `- 默认 shell：${shellHint}\n`
          + `所有 run_shell / read_file / write_file 操作默认相对当前 cwd 执行；除非用户明确给出其他绝对路径，禁止 cd 切换或假设其他目录。`;
        if (isWin) {
          // P-fix-2（2026-10-21 复盘）：2026-10-20 空转事故根因——系统提示只禁了 POSIX 路径
          // （/root、/home），却未告知 cmd 语法，agent 生成 bash 风格命令（ls -la /H/ 2>/dev/null
          // || echo ...），靠 PATH 里的 MSYS 工具半能跑，且 || 兜底让命令 exit 0「假成功」，
          // agent 误判「文件不存在/H 盘不可访问」持续重试直至熔断。此处给出 cmd 语法速查，
          // 与 run-shell.tool.ts 的 bash-ism 执行期纠正提示构成双保险。
          systemPrompt += `\n\n## Windows shell 语法速查（当前平台为 Windows，shell 是 cmd.exe，不是 bash）\n`
            + `你生成的每一条 shell 命令都必须是合法的 cmd.exe 语法。常见错误写法与正确替代：\n`
            + `- 列目录：用 dir /b 或 dir，禁止 ls、ls -la、ls -l（PATH 里可能有 MSYS 版 ls，但它的路径风格和 cmd 不兼容，用了必然出错）\n`
            + `- 看文件内容：用 type 文件名，禁止 cat\n`
            + `- 文件内搜索：用 findstr，禁止 grep\n`
            + `- 重定向：> 和 >> 可用；禁止 2>/dev/null、/dev/null、>/dev/null 这类写法，cmd 没有 /dev/null，要用 2>nul\n`
            + `- 命令链：&& 和 || 可用，语义与 bash 相同\n`
            + `- 盘符路径：H:/feihong-code 或 H:\\feihong-code 都可以；禁止 /h/、/H/、/c/、/C/ 这类 MSYS 风格路径（cmd.exe 不识别，会报「系统找不到指定的路径」）\n`
            + `- 禁止使用 /root、/home、/usr、/tmp、/etc 等 POSIX 系统路径，Windows 上不存在\n`
            + `- 诊断提示：如果命令报「系统找不到指定的路径」，首先怀疑你的命令语法是 bash 风格而不是文件真的不存在，请立即改用 cmd 语法重写，不要原样重试\n`
            + `- 切换盘符目录必须写全：cd /d H:/feihong-code，只写 cd H:/feihong-code 不会切换盘符`;
        }
      }
      // 完成协议（2026-10-05「叙述即完成」缺陷修复）：执行期必须调工具，收尾用 FINAL:
      systemPrompt += COMPLETION_PROTOCOL_PROMPT;
      if (repoPrompt) systemPrompt += repoPrompt;
      if (specPrompt) systemPrompt += specPrompt;
      if (skillIndex) systemPrompt += skillIndex;

      // context-brief 总开关：FH_CONTEXT_BRIEF=0 时跳过「目标签名 + 记忆截断 + RAG 收紧」三处新逻辑，
      // 且 RAG 用原值（5/8/6000），一键回退到旧行为。
      const contextBriefOn = process.env.FH_CONTEXT_BRIEF !== '0';
      const ragFull = process.env.FH_RAG_FULL === '1';

      // P1-2: 分层记忆——从项目记忆中召回相关历史任务，注入 system prompt
      if (this.deps.layeredMemory) {
        try {
          const { systemPrompt: memoryPrompt } = this.deps.layeredMemory.buildContext(goal);
          if (memoryPrompt) {
            // 记忆长度上限：超过 3000 字符截取并加省略号，防止历史任务记忆无限膨胀（仅新逻辑生效时截断）
            const cappedMemory = contextBriefOn && memoryPrompt.length > 3000
              ? memoryPrompt.slice(0, 3000) + '…'
              : memoryPrompt;
            systemPrompt += '\n\n' + cappedMemory;
          }
        } catch (e) {
          logger.warn('layered memory recall failed', { error: e instanceof Error ? (e.stack || e.message) : String(e) });
        }
      }

      // 判别性目标签名（context-brief 接线）：在 RAG 注入之前前置一段紧凑的目标+仓库 brief，
      // 让模型第一轮就拿到判别性上下文，减少全仓 RAG 与探测类空转。
      if (contextBriefOn) {
        const briefText = buildOrchestratorBrief(goal, cwd);
        if (briefText) {
          systemPrompt += '\n\n📌 目标签名（判别性上下文，非全仓）\n' + briefText;
        }
      }

      // P0-2: RAG 代码检索增强——基于任务描述自动加载相关文件上下文
      const ragEnabled = this.deps.ragEnabled !== false;
      if (ragEnabled) {
        try {
          let graph = this.deps.codeGraph;
          if (!graph) {
            // 优先加载缓存，缓存不存在或根路径不匹配则全量构建并缓存
            graph = loadCachedCodeGraph(cwd) ?? buildCodeGraph(cwd, { maxFiles: 3000 });
            cacheCodeGraph(graph);
          } else {
            // 传入了预构建图谱，做一次增量更新
            graph = incrementalUpdate(graph, cwd, { maxFiles: 3000 });
          }
          // 收紧 RAG 上限：新逻辑默认 3/4/2000；FH_RAG_FULL=1 回退原值 5/8/6000；FH_CONTEXT_BRIEF=0 也回退原值
          const ragOpts = (contextBriefOn && !ragFull)
            ? { maxCoreFiles: 3, maxRelatedFiles: 4, maxFileChars: 2000 }
            : { maxCoreFiles: 5, maxRelatedFiles: 8, maxFileChars: 6000 };
          const ragContext = await buildRagContext(graph, goal, ragOpts);
          if (ragContext) {
            systemPrompt += '\n\n' + ragContext;
            await eventLog.append('rag.context', { keywords: goal.slice(0, 100), tokens: ragContext.length });
          }
        } catch (e) {
          logger.warn('RAG context build failed', { error: e instanceof Error ? (e.stack || e.message) : String(e) });
        }
      }

      // P2-1：SessionStart hooks 注入的额外系统提示（如 pua-ext 行为协议）
      if (this.deps.extraSystemPrompt) {
        systemPrompt += '\n\n' + this.deps.extraSystemPrompt;
      }

      const { messages: initMessages, plan } = planTask(goal);
      messages = [{ role: 'system', content: systemPrompt }, ...initMessages];
      session.append(messages[0]);
      session.append(messages[1]);
      await eventLog.append('plan', { steps: plan.steps });
      // P10：把执行计划同步到 Web 控制台思维链路（onEvent 通道），让对话流展示「📋 执行计划」
      this.deps.onEvent?.({ type: 'plan', steps: plan.steps });
      await eventLog.append('session.start', { goal, cwd });
    }

    let finalAnswer = '';
    let cost = carryCost;
    let calls = 0;
    let consecutiveErrors = 0;
    // 异常中止标记：成本熔断/原地打转/自愈失败/迭代上限结束时，checkpoint 不标 done，
    // 否则 resume 会因 status==='done' 直接返回"已完成"，续跑承诺落空（2026-10-01 实测踩坑）
    let abnormalEnd = false;
    // 原地打转检测：模型连续输出相同文案且仍调用工具 → 强制注入卡死提示交回大模型重新规划
    let lastAssistantText = '';
    let sameTextStreak = 0;
    let loopBreaks = 0;
    let textOnlyStreak = 0;
    // 模型空输出连击计数（大会话退化窗口熔断）：连续无工具调用且 content 空/仅空白，达到 EMPTY_CONTENT_ABORT 硬终止
    let emptyContentStreak = 0;
    // 检查点落盘（闭包引用最新 calls/cost/touchedFiles）
    const emitCheckpoint = async (status: SessionStatus): Promise<void> => {
      if (!persist) return;
      const snap = session.snapshot();
      await persist({
        runId: snap.runId,
        goal,
        cwd,
        createdAt: snap.createdAt,
        updatedAt: new Date().toISOString(),
        status,
        iterations: baselineIterations + calls,
        costUsd: cost,
        messages: snap.messages,
        touchedFiles,
      });
      // 跨端同步：把检查点以快照形式推送到 sync-server（fire-and-forget，失败静默，绝不影响主流程）
      try {
        const syncCfg = loadSyncConfig();
        if (syncCfg.enabled && syncCfg.url && syncCfg.token) {
          const statusMap: Record<string, 'queued' | 'running' | 'paused' | 'done' | 'failed'> = {
            running: 'running', done: 'done', crashed: 'failed', paused: 'paused',
          };
          const syncStatus = statusMap[String(status)] ?? 'running';
          const syncMessages = (snap.messages || []).slice(-50).map((m) => ({
            role: m.role === 'assistant' || m.role === 'user' || m.role === 'tool' ? m.role : 'assistant',
            content: typeof m.content === 'string' ? m.content.slice(0, 4000) : '',
          }));
          // 最终状态（done/failed）绕过节流，确保手机端立刻看到结果
          void pushSnapshot(syncCfg.url, syncCfg.token, {
            runId: snap.runId, goal, status: syncStatus, messages: syncMessages,
          }, { force: syncStatus !== 'running' });
        }
      } catch { /* 同步推送永不影响主流程 */ }
    };

    if (!resume) await emitCheckpoint('running');

    for (; calls < maxIter; calls++) {
      // 2026-11-09 修复：任务级墙钟 + 连续无产物熔断，治「换工具/换参数打转 21 分钟」
      const wallNow = Date.now();
      const elapsedMin = (wallNow - taskStartAt) / 60000;
      if (wallLimits.deadlineMs > 0 && wallNow - taskStartAt > wallLimits.deadlineMs) {
        finalAnswer = `任务已运行 ${elapsedMin.toFixed(1)} 分钟，超过任务级时长上限 ${(wallLimits.deadlineMs / 60000).toFixed(0)} 分钟，已自动终止。请拆窄 goal 或调高 FH_TASK_DEADLINE_MINUTES 后续跑。`;
        abnormalEnd = true;
        await eventLog.append('error', { reason: 'wall-clock-deadline', elapsedMin });
        calls++;
        break;
      }
      const hasTools = (tools.definitions?.()?.length ?? 0) > 0;
      if (hasTools && wallLimits.noOutputMs > 0 && wallNow - lastOutputAt > wallLimits.noOutputMs) {
        const idleMin = (wallNow - lastOutputAt) / 60000;
        if (!noOutputWarned) {
          noOutputWarned = true;
          lastOutputAt = wallNow;
          const stallMsg: ChatMessage = {
            role: 'user',
            content: `【墙钟空转警告】已连续 ${idleMin.toFixed(1)} 分钟没有新增产物文件。立即停止一切探测、说明、重试与参数微调，直接推进核心产物（调用 write_file 写目标文件 / 执行真正需要的命令）；若目标文件较大，用 append:true 分段写。再空转一个窗口任务将被强制终止。`,
          };
          messages.push(stallMsg);
          session.append(stallMsg);
          await eventLog.append('self-heal', { category: 'wall-clock-stall', iteration: calls, strategy: 'no-progress-warn' });
          this.deps.onEvent?.({ type: 'self-heal', category: 'wall-clock-stall', iteration: calls, strategy: 'no-progress-warn' });
          continue;
        }
        finalAnswer = `检测到连续 ${idleMin.toFixed(1)} 分钟无新增产物（跨工具换参数打转），已自动终止。已采集信息保留在会话中，请拆窄 goal 或调高 FH_NO_OUTPUT_TIMEOUT_MINUTES 后续跑。`;
        abnormalEnd = true;
        await eventLog.append('error', { reason: 'wall-clock-no-output-abort', idleMin });
        this.deps.onEvent?.({ type: 'self-heal', category: 'wall-clock-stall', iteration: calls, strategy: 'no-progress-abort' });
        calls++;
        break;
      }
      const touchedBeforeRound = touchedFiles.length;
      // P9：任务停止——检查外部中断信号，触发即终止编排循环
      if (this.deps.signal?.aborted) {
        await emitCheckpoint('crashed');
        return {
          ok: false,
          finalAnswer: '任务已被用户中断',
          iterations: baselineIterations + calls,
          costUsd: cost,
          logFile: '',
          runId: session.snapshot().runId,
          selfHealed,
        };
      }
      // M9：steer 人工指挥——每轮循环顶部 drain 待注入消息，作为 user 消息注入本轮
      if (this.deps.steerSource) {
        const pending = this.deps.steerSource.drain();
        for (const m of pending) {
          messages.push({ role: 'user', content: '[用户中途指令] ' + m.message });
          this.deps.onEvent?.({ type: 'steer', message: m.message });
        }
      }
      const startTime = Date.now();
      // P9：模型调用失败轮询重试（应对 429 限流 / 瞬时网络抖动），最多 maxModelRetries 次，指数退避
      let resp: ChatResponse | undefined;
      let lastChatErr: unknown;
      const maxModelRetries = this.deps.maxModelRetries ?? 3;
      for (let attempt = 0; attempt <= maxModelRetries; attempt++) {
        // 重试前再次检查中断信号
        if (this.deps.signal?.aborted) {
          await emitCheckpoint('crashed');
          return {
            ok: false,
            finalAnswer: '任务已被用户中断',
            iterations: baselineIterations + calls,
            costUsd: cost,
            logFile: '',
            runId: session.snapshot().runId,
            selfHealed,
          };
        }
        try {
          resp = await router.chat(
            { messages, tools: tools.definitions(), temperature: 0, timeoutMs: 180000, signal: this.deps.signal },
            this.deps.tags ?? ['code-gen'],
            this.excludedProviders,
          );
          break; // 成功，跳出重试
        } catch (e) {
          lastChatErr = e;
          logger.warn('model call failed, will retry', {
            attempt: attempt + 1,
            maxRetries: maxModelRetries,
            error: e instanceof Error ? e.message : String(e),
          });
          if (attempt < maxModelRetries) {
            // 指数退避：1s, 2s, 4s...
            await new Promise((r) => setTimeout(r, 1000 * Math.pow(2, attempt)));
          }
        }
      }
      if (!resp) {
        throw lastChatErr instanceof Error ? lastChatErr : new Error('模型调用失败');
      }
      const latency = Date.now() - startTime;
      cost += resp.costUsd;
      const msg = resp.message;
      // 记录本轮实际使用的 provider（用于退化轮换：连续空输出/text-only 时把该 provider 加入排除集）
      const lastProviderId = resp.providerId;
      messages.push(msg);
      session.append(msg);

      this.recordTouchedFiles(msg, touchedFiles);

      await eventLog.append('model.response', {
        provider: resp.providerId,
        model: resp.model,
        content: (msg.content || '').slice(0, 2000),
        // 工具参数截断存轨迹（防 write_file 全文把 jsonl 撑爆）；fork 重建时用
        // tool.call 事件的完整 args 补齐（两者按 toolCallId 关联）
        toolCalls: (msg.toolCalls ?? []).map((t) => {
          let args: unknown = t.arguments;
          try {
            const s = JSON.stringify(t.arguments ?? {});
            if (s.length > 2000) args = { _truncated: true, _preview: s.slice(0, 2000) };
          } catch { /* 保留原值 */ }
          return { id: t.id, name: t.name, arguments: args };
        }),
        usage: resp.usage,
        latencyMs: latency,
      });
      this.deps.onEvent?.({
        type: 'model.response',
        provider: resp.providerId,
        model: resp.model,
        content: msg.content || '',
        toolCalls: (msg.toolCalls ?? []).map((t) => t.name),
      });
      await emitCheckpoint('running');

      // 无工具调用 → 完成协议判定（resolveNoToolCall 纯函数）：
      // 已有文件改动 / FINAL: 前缀 / 连续 3 轮纯文本 → 接受为最终答案；
      // 否则注入 nudge 引导消息，强制模型实际调用工具推进任务
      if (!msg.toolCalls || msg.toolCalls.length === 0) {
        const rawText = (msg.content || '').trim();
        // 模型空输出熔断（大会话退化窗口）：连续 N 轮「无工具调用 且 content 空/仅空白」
        // → 判定 unisound 等模型大会话吐空，异常终止并给出诊断，不再静默 ok:true 收尾、0 产出。
        if (rawText === '') {
          emptyContentStreak++;
          // 退化轮换（新增 2026-10-25）：连续 2 轮空输出 → 当前 provider 大概率进入大会话退化窗口，
          // 把它加入排除集，下一轮 router.chat 自动换下一个可用模型，而非对同一坏模型反复 nudge 直至硬熔断。
          if (emptyContentStreak >= 2 && lastProviderId) {
            this.excludedProviders.add(lastProviderId);
            await eventLog.append('self-heal', { category: 'model-rotated-degraded', iteration: calls, provider: lastProviderId, reason: 'empty-content' });
            this.deps.onEvent?.({ type: 'self-heal', category: 'model-rotated-degraded', iteration: calls, strategy: 'model-rotated' });
            logger.warn('orchestrator: empty-output streak, rotating model', { runId: session.runId, emptyContentStreak, exclude: lastProviderId });
          }
          if (emptyContentStreak >= EMPTY_CONTENT_ABORT) {
            finalAnswer = `检测到模型连续 ${emptyContentStreak} 轮空输出（无工具调用且正文为空），判定进入大会话退化窗口，已自动终止。`
              + `本任务 0 实质产出。请：① 检查当前模型（unisound/u2-flash 大会话易吐空）与 API key 是否失效；`
              + `② 把大 goal 拆成「写文件 / 编译 / 验证」更窄的单一阶段重发；③ 换用更小的模型或清空会话历史重试。`;
            abnormalEnd = true;
            await eventLog.append('error', { reason: 'empty-content-abort', emptyContentStreak });
            logger.warn('orchestrator empty-content abort', { runId: session.runId, emptyContentStreak });
            calls++;
            break;
          }
        }
        const decision = resolveNoToolCall(msg.content || '', touchedFiles.length, textOnlyStreak);
        if (decision.action === 'finish') {
          // 观测（2026-10-22 事故修复·续）：isDeadLoop 兜底放行纯文本答案时，若全程 0 文件改动
          // 且非显式 FINAL:，记录 no-progress-no-output 审计信号——可能是「反复吐计划空话 /
          // 工具调用中途被截断」的 unisound 大会话退化。
          // 2026-10-25 加固：当智能体【持有可用工具】（agentic 场景）却全程 0 文件改动、且是被 nudge
          // 到上限（maxNudges）被迫"完成"时，判定为退化失败 → 标记异常终止（abnormalEnd），
          // 不得伪装 ok:true（杜绝"任务半途结束不落盘却报成功"）。纯问答场景无工具则不触发，保留原有合法完成语义。
          const isExplicitFinal = /^final\s*:/i.test(rawText);
          if (touchedFiles.length === 0 && !isExplicitFinal) {
            await eventLog.append('error', { reason: 'no-progress-no-output', textOnlyStreak, observed: true });
            logger.warn('orchestrator no-progress observed (pure-text finish, 0 file changes)', { runId: session.runId, textOnlyStreak });
            if ((this.deps.tools?.definitions?.()?.length ?? 0) > 0) {
              abnormalEnd = true;
            }
          }
          finalAnswer = decision.finalAnswer;
          break;
        }
        // 仅对「非空计划性文字」累计 nudge 连击；空输出走上方熔断计数，避免两套计数打架
        if (rawText !== '') {
          textOnlyStreak++;
          // 退化轮换（新增 2026-10-25）：连续 2 轮纯文本不调工具 → 当前模型陷入 text-only 退化，
          // 换一个健康模型继续任务，而非对同一个退化模型反复 nudge。
          if (textOnlyStreak >= 2 && lastProviderId) {
            this.excludedProviders.add(lastProviderId);
            await eventLog.append('self-heal', { category: 'model-rotated-degraded', iteration: calls, provider: lastProviderId, reason: 'text-only' });
            this.deps.onEvent?.({ type: 'self-heal', category: 'model-rotated-degraded', iteration: calls, strategy: 'model-rotated' });
            logger.warn('orchestrator: text-only streak, rotating model', { runId: session.runId, textOnlyStreak, exclude: lastProviderId });
          }
          const nudgeMsg: ChatMessage = {
            role: 'user',
            content: looksLikeUnfiledCode(rawText) ? buildUnfiledCodeNudgeMessage() : buildTextOnlyNudgeMessage(rawText),
          };
          messages.push(nudgeMsg);
          session.append(nudgeMsg);
          await eventLog.append('self-heal', { category: 'text-only-nudge', iteration: calls, streak: textOnlyStreak });
          this.deps.onEvent?.({ type: 'self-heal', category: 'text-only-nudge', iteration: calls, strategy: 'text-only-nudge' });
          logger.info('orchestrator: injected text-only nudge', { runId: session.runId, streak: textOnlyStreak, iteration: calls });
        } else {
          // 空输出连击未达熔断阈值：注入一次恢复 nudge，引导模型回到工具调用
          const nudgeMsg: ChatMessage = { role: 'user', content: buildTextOnlyNudgeMessage('') };
          messages.push(nudgeMsg);
          session.append(nudgeMsg);
          await eventLog.append('self-heal', { category: 'text-only-nudge', iteration: calls, streak: emptyContentStreak, empty: true });
          this.deps.onEvent?.({ type: 'self-heal', category: 'text-only-nudge', iteration: calls, strategy: 'text-only-nudge' });
          logger.info('orchestrator: model empty output, nudged', { runId: session.runId, emptyContentStreak, iteration: calls });
        }
        continue;
      }

      // 有工具调用 → 重置纯文本连击与空输出连击计数
      textOnlyStreak = 0;
      emptyContentStreak = 0;

      // M4：单任务成本熔断（超预算立即停手，避免失控烧钱）
      if (maxCost > 0 && cost >= maxCost) {
        finalAnswer = `已达单任务成本上限 $${maxCost}（当前 $${cost.toFixed(6)}），任务中止。可调高角色策略 maxCostUsd 后用 resume 续跑。`;
        abnormalEnd = true;
        await eventLog.append('error', { reason: 'cost-limit-reached', costUsd: cost, maxCost });
        logger.warn('orchestrator hit cost limit', { runId: session.runId, cost, maxCost });
        calls++;
        break;
      }

      // 原地打转检测：模型连续 N 轮输出完全相同的文案且仍在调用工具 → 任务无进展，
      // 强制注入卡死提示并交回大模型重新规划，避免空转刷屏直至迭代上限。
      const textNow = (msg.content || '').trim();
      if (textNow.length > 0) {
        if (textNow === lastAssistantText) sameTextStreak++;
        else { sameTextStreak = 0; lastAssistantText = textNow; }
      } else {
        sameTextStreak = 0;
        lastAssistantText = '';
      }
      if (sameTextStreak >= 3) {
        // P1 修复（2026-10-05 第二次事故回归）：强化同文循环 prompt。
        // 原提示模型会忽略并继续重复；现在列出最近连续成功执行的工具 + 强令换工具或直接结束。
        const recentTools = (messages.slice(-6).filter((m) => m.role === 'tool' && !m.content.startsWith('错误:')) as { content: string }[])
          .map((m) => m.content.split('\n')[0].slice(0, 60))
          .filter(Boolean);
        const toolHint = recentTools.length > 0
          ? `\n\n你最近已经成功执行过的工具（不要再重复调用相同的工具/相同参数）：\n${recentTools.map((t, i) => `  ${i + 1}. ${t}`).join('\n')}`
          : '';
        const loopPrompt = `⚠️ **检测到你连续 ${sameTextStreak + 1} 轮输出了完全相同的内容「${textNow.slice(0, 120)}」，而任务目标尚未完成——这说明你在原地打转、没有任何进展。**
${toolHint}

🚨 **现在你必须从下面两个选项中严格二选一，不要再继续原地打转**：

**选项 A（推荐）**：如果你认为目标已达成（例如文件已写入），请用一段简短文字总结成果并结束任务（**不要调用任何工具**，只输出 assistant content）。

**选项 B**：如果目标确实未达成，请**换一个完全不同的工具**重试。比如：
  - 反复 write_file 失败 → 改用 run_shell 或其他方式；
  - 反复 read_file 同一个文件 → 改用 run_shell 或 grep 查找差异；
  - 不要用相同参数再调任何工具。

**绝对不要**：再用相同的工具+相同的参数调用第二次；不要继续输出与刚才完全相同的文本思考。`;
        const loopMsg: ChatMessage = { role: 'user', content: loopPrompt };
        messages.push(loopMsg);
        session.append(loopMsg);
        loopBreaks++;
        sameTextStreak = 0;
        lastAssistantText = '';
        await eventLog.append('self-heal', { category: 'loop-detected', iteration: calls, totalHeals: loopBreaks, strategy: 'loop-break-fortified' });
        this.deps.onEvent?.({ type: 'self-heal', category: 'loop-detected', iteration: calls, strategy: 'loop-break-fortified' });
        logger.warn('orchestrator detected same-text loop, injected fortified break prompt', { runId: session.runId, streak: sameTextStreak + 1, loopBreaks });
        if (loopBreaks >= 3) {
          finalAnswer = `检测到任务连续在原地打转（已注入强化卡死提示 ${loopBreaks} 次仍无进展），已自动终止，避免无限空转。请重新描述目标、换一种思路，或在对话区细化指令后重新发起任务。`;
          abnormalEnd = true;
          await eventLog.append('error', { reason: 'loop-abort', loopBreaks });
          break;
        }
        continue; // 跳过本轮工具执行，让模型基于卡死提示重新决策
      }

      const roundErrors = await this.executeToolRound(msg, { tools, eventLog, session, cwd, security, approve, guard }, messages);
      // P0 语义级碎步空转：探测类换参数打转不会被旧 noProgressStreak 捕获
      const roundCalls = (msg as any).toolCalls ?? (msg as any).tool_calls ?? [];
      const primary = Array.isArray(roundCalls) && roundCalls.length > 0 ? roundCalls[0] : null;
      const primaryName = String(primary?.name ?? primary?.function?.name ?? '');
      // 提前取出本轮主调用的命令文本，供「探测类 run_shell」判定归并到 isProbe
      const primaryCmd = primaryName === 'run_shell'
        ? String(primary?.arguments?.command ?? primary?.function?.arguments?.command ?? '')
        : '';
      // 2026-11-14 修复：run_shell 跑 git status / log / remote、type、dir 等只读自检，
      // 语义上等同于探测类调用。旧逻辑只按工具名判 isProbe，导致收尾自检被当成「非探测但未进展」
      // 一路累积到 14 轮误熔断。归并后收尾阶段才能被 everAdvanced 正确识别。
      const isProbe = /^(read_file|list_dir|grep|search|glob|find|tree)$/.test(primaryName)
        || (primaryName === 'run_shell' && !isProgressiveShellCommand(primaryCmd));
      // 2026-11-14 修复空转盲区：反复改「同一个已完成的文件」（如本次 battle 任务里模型反复
      // edit match.html）每次都产生新 digest，旧逻辑把它当「实质进展」从而把 stall 连击清零，
      // 导致真正的交付物始终没写完却永不熔断。这里对同一文件累计触达次数，超过阈值(CHURN_CAP)
      // 后的反复改写不再算作进展，让 stall 连击能正常累积到熔断。
      let advanced = false;
      const CHURN_CAP = 5;
      if (touchedFiles.length > touchedBeforeRound) {
        for (const fp of touchedFiles.slice(touchedBeforeRound)) {
          const digest = fileContentDigest(join(cwd, fp));
          const prev = this.fileDigestWindow.get(fp);
          const touches = (this.fileTouchCount.get(fp) ?? 0) + 1;
          this.fileTouchCount.set(fp, touches);
          if (prev !== digest) {
            this.fileDigestWindow.set(fp, digest);
            // 仅前 CHURN_CAP 次触达算「进展」，之后视为原地打转
            if (touches <= CHURN_CAP) advanced = true;
          }
        }
      }
      if (!advanced && primaryName === 'run_shell') {
        advanced = isProgressiveShellCommand(primaryCmd) && roundErrors === 0;
      }
      if (!advanced && (!Array.isArray(roundCalls) || roundCalls.length === 0)) advanced = true;
      // 一旦任务取得过实质进展，后续纯只读收尾自检不再累积 stallStreak（详见 stall-detector.ts）
      if (advanced) this.everAdvanced = true;
      this.stallStreak = advanceStallStreak(this.stallStreak, { toolName: primaryName, isProbe, advanced }, this.everAdvanced);
      if (advanced) this.stallWarned = false;
      const verdict = stallVerdict(this.stallStreak);
      if (verdict === 'abort') {
        finalAnswer = buildStallAbortMessage(this.stallStreak);
        abnormalEnd = true;
        await eventLog.append('error', { reason: 'no-progress-stall-abort', streak: this.stallStreak });
        this.deps.onEvent?.({ type: 'self-heal', category: 'loop-detected', iteration: calls, strategy: 'stall-abort' });
        calls++;
        break;
      }
      if (verdict === 'warn' && !this.stallWarned) {
        this.stallWarned = true;
        const stallMsg: ChatMessage = { role: 'user', content: buildStallWarnMessage(this.stallStreak) };
        messages.push(stallMsg);
        session.append(stallMsg);
        await eventLog.append('self-heal', { category: 'loop-detected', iteration: calls, strategy: 'stall-warn' });
        this.deps.onEvent?.({ type: 'self-heal', category: 'loop-detected', iteration: calls, strategy: 'stall-warn' });
      }
      // 真正出现新的文件产出才刷新「有进展」时间戳（探测/说明/失败重试不算进展）
      if (touchedFiles.length > touchedBeforeRound) {
        lastOutputAt = Date.now();
        noOutputWarned = false;
      }

      // 全局空转熔断（2026-10-05 第三次事故修复）：单 cacheKey 重复检测可被
      // 「换一个工具继续循环」绕过（read_file 循环 → list_dir 循环 → ...），
      // 跨工具累计空转达阈值时：先注入强指令给模型最后机会，仍空转则硬终止。
      if (this.noProgressStreak >= NO_PROGRESS_ABORT) {
        finalAnswer = `检测到跨工具连续空转（探测类动作反复执行 ${this.noProgressStreak} 次无实质进展），已自动终止以避免无限循环。已采集的信息保留在会话中，请细化指令、缩小任务范围或换一种思路后重新发起任务。`;
        abnormalEnd = true;
        await eventLog.append('error', { reason: 'no-progress-abort', streak: this.noProgressStreak });
        this.deps.onEvent?.({ type: 'self-heal', category: 'loop-detected', iteration: calls, strategy: 'no-progress-abort' });
        logger.warn('orchestrator no-progress abort', { runId: session.runId, streak: this.noProgressStreak });
        calls++;
        break;
      }
      if (this.noProgressStreak >= NO_PROGRESS_WARN && !this.noProgressWarned) {
        this.noProgressWarned = true;
        const stallMsg: ChatMessage = {
          role: 'user',
          content: `【全局空转警告】你已跨多个工具连续 ${this.noProgressStreak} 次重复执行之前成功过的调用（如 read_file 循环后又 list_dir 循环）——这是跨工具打转，任务没有任何进展。\n\n立即停止一切探测类调用（read_file / list_dir / search 等），改为：\n1) 复盘会话中已收集到的全部信息；\n2) 基于已有信息直接推进核心产出（写目标文件 / 执行真正需要的命令 / 输出最终答案）。\n\n若再空转，任务将被强制终止。`,
        };
        messages.push(stallMsg);
        session.append(stallMsg);
        await eventLog.append('self-heal', { category: 'loop-detected', iteration: calls, totalHeals: loopBreaks, strategy: 'no-progress-warn' });
        this.deps.onEvent?.({ type: 'self-heal', category: 'loop-detected', iteration: calls, strategy: 'no-progress-warn' });
        logger.warn('orchestrator no-progress warning injected', { runId: session.runId, streak: this.noProgressStreak });
        continue; // 跳过本轮自愈/压缩，让模型基于强指令重新决策
      }

      // M6: 错误检测与自愈循环
      if (roundErrors > 0) {
        const rec = await this.handleRecovery(msg, {
          iteration: calls,
          consecutiveErrors,
          maxRetryErrors,
          eventLog,
          goal,
          errorHistory,
          messages,
          sessionRunId: session.runId,
          touchedFiles,
        });
        if (rec.signal === 'break') {
          finalAnswer = rec.finalAnswer;
          abnormalEnd = true;
          calls++;
          break;
        }
        if (rec.signal === 'continue') {
          messages = rec.messages;
          consecutiveErrors = rec.consecutiveErrors;
          selfHealed = rec.selfHealed;
          continue; // 跳过本轮计数，直接进入下一轮
        }
      } else {
        // 本轮无错误，重置连续错误计数
        consecutiveErrors = 0;
      }

      await emitCheckpoint('running');

      // M6: 上下文压缩（消息条数阈值 或 token 预算超限 均触发）
      const tokenCompactOn = tokenBudget > 0;
      if (shouldCompact(messages, compactThreshold) ||
          (tokenCompactOn && shouldCompactByTokens(messages, contextMaxTokens))) {
        // P1-2: 如果启用了分层记忆，先同步消息并尝试智能压缩
        if (this.deps.layeredMemory) {
          this.deps.layeredMemory.appendAll(messages);
          if (this.deps.layeredMemory.compressIfNeeded()) {
            const { messages: layeredMessages } = this.deps.layeredMemory.buildContext();
            if (layeredMessages.length > 0 && layeredMessages.length < messages.length) {
              messages = layeredMessages;
              await eventLog.append('context.compact', { originalLength: messages.length, compressedLength: layeredMessages.length, layered: true });
            }
          }
        }
        // token 感知压缩优先路径：token 预算已超限时，用 compactContextByTokens 按预算裁剪（相关性路由 + 退化压缩），
        // 避免「按条数保留 20 条」把 token 仍压不住；压完用标记跳过下方按条数分支，防止同轮压两次。
        let tokenCompacted = false;
        if (tokenCompactOn && contextMaxTokens && shouldCompactByTokens(messages, contextMaxTokens)) {
          const tokenResult = compactContextByTokens(messages, goal, { maxTokens: contextMaxTokens });
          const tokenOriginalLength = messages.length;
          messages = tokenResult.messages;
          tokenCompacted = true;
          await eventLog.append('context.compact', {
            routed: tokenResult.routed,
            compacted: tokenResult.compacted,
            tokens: tokenResult.tokens,
            originalLength: tokenOriginalLength,
            compressedLength: tokenResult.messages.length,
            tokenAware: true,
          } as Record<string, unknown>);
          this.deps.onEvent?.({
            type: 'context.compact',
            originalLength: tokenOriginalLength,
            compressedLength: tokenResult.messages.length,
          });
          logger.info('context compaction applied (token-aware)', {
            originalLength: tokenOriginalLength,
            compressedLength: tokenResult.messages.length,
            tokens: tokenResult.tokens,
            routed: tokenResult.routed,
            compacted: tokenResult.compacted,
          });
        }
        // 回退到普通压缩（token 未超预算但按条数达到阈值，或分层记忆未启用/未压缩）
        if (!tokenCompacted && (!this.deps.layeredMemory || shouldCompact(messages, compactThreshold))) {
          const { messages: compacted, stats } = compactContext(messages, 10);
          messages = compacted;
          await eventLog.append('context.compact', { ...stats } as Record<string, unknown>);
          this.deps.onEvent?.({
            type: 'context.compact',
            originalLength: stats.originalLength,
            compressedLength: stats.compressedLength,
          });
          logger.info('context compaction applied', {
            originalLength: stats.originalLength,
            compressedLength: stats.compressedLength,
          });
        }
      }
    }

    if (baselineIterations + calls >= maxIter && !finalAnswer) {
      const hint = touchedFiles.length > 0
        ? `可在对话区继续发送"继续"二字，让任务以 resume 方式接着跑（已生成/修改的文件位于工作区）。`
        : `可点击「继续」按钮让任务接着执行，或在对话区细化任务目标重新提交。`;
      finalAnswer = `已达到最大迭代次数 ${maxIter} 轮，任务可能未完全完成。${hint}`;
      abnormalEnd = true;
      await eventLog.append('error', { reason: 'max-iterations-reached', maxIter, touchedFiles });
      logger.warn('orchestrator reached max iterations', { runId: session.runId, maxIter });
    }

    // M6: 提取经验并以 upsert 强化写入（同一模式多次验证会累积权重，而非无限追加）
    // 经验学习三开关门控：enableExperienceCollect 为 false 时跳过经验提取与保存（默认关=老行为）
    let experiencesExtracted = 0;
    if (experienceDir && finalAnswer && memExpCfg.enableExperienceCollect) {
      const experiences = extractExperience(messages, session.runId);
      for (const exp of experiences) {
        await upsertExperience(experienceDir, exp);
      }
      // 自愈成功：额外固化一条「修复经验」，强化后续同类错误的闭环
      if (selfHealed) {
        const fixExp = extractFixPattern(messages);
        if (fixExp) {
          await upsertExperience(experienceDir, fixExp);
          experiences.push(fixExp);
        }
      }
      // 更新「被加载并用于本次任务」的经验的统计（强化其权重）
      for (const exp of loadedExperiences) {
        await updateExperienceUsage(experienceDir, exp.id);
      }
      experiencesExtracted = experiences.length;
      await eventLog.append('experience.extracted', { count: experiencesExtracted, selfHealed });
    }

    // P1-2: 分层记忆——任务完成时持久化到项目记忆（供后续任务召回）
    if (this.deps.layeredMemory && finalAnswer) {
      try {
        this.deps.layeredMemory.appendAll(messages);
        this.deps.layeredMemory.persistToProjectMemory(goal, []);
      } catch (e) {
        logger.warn('layered memory persist failed', { error: e instanceof Error ? (e.stack || e.message) : String(e) });
      }
    }

    // 异常中止（成本熔断/打转/自愈失败/迭代上限）标 crashed 以允许 resume 续跑；
    // 正常完成才标 done
    await emitCheckpoint(abnormalEnd ? 'crashed' : 'done');
    await eventLog.append('session.end', {
      iterations: baselineIterations + calls,
      costUsd: cost,
      selfHealed,
      experiencesExtracted,
    });
    this.deps.onEvent?.({
      type: 'session.end',
      iterations: baselineIterations + calls,
      costUsd: cost,
      // abnormalEnd（空输出熔断/成本上限/打转/迭代上限等）视为未完成，ok 必须为 false，
      // 即便 finalAnswer 带有诊断文本也不得伪装成功（2026-10-22 事故：空输出却报 ok:true）。
      ok: !abnormalEnd && finalAnswer.length > 0,
    });

    // P2 框架遗留修复③：任务收尾强制验证（默认开，可经 enableCloseoutVerify=false 关闭）
    // 触发条件：本次改动了文件（touchedFiles>0）且非异常终止——纯问答/诊断/空输出任务不空跑。
    // 复用 swe-verifier（verifyBuild/verifyTests）按仓库命令校验改动产物；验证失败则 ok 置 false。
    let closeoutVerification: RunResult['closeoutVerification'];
    let closeoutFailed = false;
    const closeoutEnabled = this.deps.enableCloseoutVerify !== false;
    if (closeoutEnabled && !abnormalEnd && finalAnswer.length > 0 && touchedFiles.length > 0) {
      try {
        // 仅当仓库探测到 build/test 命令才实际跑（snapshot 无命令 → skipped，不空跑）
        const snapshot = readRepository(cwd, { includePreviews: false, maxFiles: 2000 });
        const verifier = this.deps.closeoutVerifier
          ?? {
            verify: async (snap: RepoSnapshot, dir: string, files: string[]): Promise<VerifyResult> => {
              // ① 2026-11-09 修复：产物静态校验，无论仓库有无 package.json 都跑。
              // 独立 HTML/JS 网页（无 package.json）不再直接 skipped，残缺文件与语法错误会被挡下。
              const art = verifyArtifacts(dir, files);
              if (art.overall === 'fail') return art;
              // ② 复用现成 swe-verifier：有 build 先验 build，有 test 再验 test
              if (snap.buildCommand || snap.hasPackageJson) {
                const b = await verifyBuild(snap, dir);
                if (b.overall === 'fail') return { ...b, steps: [...art.steps, ...b.steps] };
                if (snap.testCommand) {
                  const t = await verifyTests(snap, dir);
                  if (t.overall === 'fail') return { ...t, steps: [...art.steps, ...b.steps, ...t.steps] };
                  // build pass + test pass/skipped：合并为 pass
                  return { overall: 'pass', steps: [...art.steps, ...b.steps, ...t.steps], errorSummary: '（全部通过）', durationMs: b.durationMs + t.durationMs, log: `${art.log}\n${b.log}\n${t.log}` };
                }
                return { ...b, steps: [...art.steps, ...b.steps] };
              }
              // 无 build/test 命令：以产物静态校验结论为准（pass 或 skipped，不再无条件 skipped）
              return art;
            },
          };
        const vr = await verifier.verify(snapshot, cwd, touchedFiles);
        closeoutFailed = vr.overall === 'fail';
        const stepLines = vr.steps.map((s: VerifyStep) => `  - ${s.name}: ${s.status} (exit ${s.exitCode})`).join('\n');
        closeoutVerification = {
          overall: vr.overall as VerifyStatus,
          steps: stepLines ? stepLines.split('\n') : [],
          summary: vr.overall === 'pass' ? '收尾验证全部通过' : vr.overall === 'skipped' ? vr.errorSummary : `收尾验证失败：\n${vr.errorSummary}`,
        };
        // 验证结果写回 finalAnswer 末尾「收尾验证」小节，并落审计日志
        const closeoutSection = `\n\n## 收尾验证（P2 closeout）\n改动文件 ${touchedFiles.length} 个：\n${touchedFiles.map((f) => `- ${f}`).join('\n')}\n${closeoutVerification.summary}\n${stepLines ? `\n${stepLines}` : ''}`;
        finalAnswer += closeoutSection;
        await eventLog.append('closeout.verify', {
          overall: vr.overall,
          touchedFiles,
          summary: closeoutVerification.summary,
        });
        if (closeoutFailed) {
          logger.warn('closeout verification failed, marking ok=false', { runId: session.runId, touched: touchedFiles.length });
        }
      } catch (e) {
        // 收尾验证本身异常（如仓库探测/命令执行失败）→ 不阻断主任务，仅记录，不让 ok 因验证器 bug 误判
        logger.warn('closeout verification error (non-blocking)', { runId: session.runId, error: e instanceof Error ? e.message : String(e) });
        closeoutVerification = { overall: 'skipped', steps: [], summary: `收尾验证执行异常已跳过（${e instanceof Error ? e.message : String(e)}）` };
      }
    }

    return {
      ok: !abnormalEnd && finalAnswer.length > 0 && !closeoutFailed,
      finalAnswer,
      iterations: baselineIterations + calls,
      costUsd: cost,
      logFile: eventLog.filePath,
      runId: session.runId,
      selfHealed,
      experiencesExtracted,
      closeoutVerification,
    };
  }

  /** 记录被 write/edit 类工具改动的文件路径（用于检查点与 diff） */
  private recordTouchedFiles(msg: ChatMessage, touchedFiles: string[]): void {
    for (const tc of msg.toolCalls ?? []) {
      const p = (tc.arguments as { path?: unknown } | undefined)?.path;
      if (
        (tc.name === 'write_file' || tc.name === 'edit_file') &&
        typeof p === 'string' &&
        !touchedFiles.includes(p)
      ) {
        touchedFiles.push(p);
      }
    }
  }

  /** 执行本轮所有工具调用，将结果以 tool 消息回填，返回本轮失败次数 */
  private async executeToolRound(
    msg: ChatMessage,
    ctx: {
      tools: ToolRegistry;
      eventLog: EventLog;
      session: SessionStore;
      cwd: string;
      security: OrchestratorSecurity;
      approve?: (action: string) => Promise<boolean>;
      guard?: ToolGuard;
    },
    messages: ChatMessage[],
  ): Promise<number> {
    let roundErrors = 0;
    for (const tc of msg.toolCalls ?? []) {
      // P2-3：JIT 注入路径级规则——工具操作涉及的文件命中 AGENTS.md 的
      // paths frontmatter 时，把对应规则作为 system 消息注入（按文件去重）
      const fileArg = (tc.arguments as { path?: unknown } | undefined)?.path;
      if (typeof fileArg === 'string') {
        const scoped = scopedInstructionsFor(ctx.cwd, fileArg);
        if (scoped && !messages.some((m) => m.role === 'system' && m.content.includes(`匹配 ${fileArg}`))) {
          const ruleMsg: ChatMessage = { role: 'system', content: scoped };
          messages.push(ruleMsg);
          ctx.session.append(ruleMsg);
        }
      }
      await ctx.eventLog.append('tool.call', { name: tc.name, args: tc.arguments, id: tc.id });
      this.deps.onEvent?.({ type: 'tool.call', name: tc.name, args: tc.arguments });

      // 去重检测：相同工具+相同参数如果之前已成功，返回缓存并警告；若多次重复仍不推进，
      // 则升级为「强制失败」，把问题交回大模型重新决策，避免模型在成功动作上原地空转刷屏。
      let cacheKey = tc.name + '::' + JSON.stringify(tc.arguments ?? {});
      // 2026-11-10 修复（fhcode「read_file 大文件截断诱发死锁」3-2）：read_file 的缓存 key 追加文件
      // mtimeMs+size。文件被改写后 mtime/size 变化 → 缓存 key 变化 → 回读拿到【最新内容】，既不会被
      // 旧缓存返回过期内容，也不会因「相同参数重复调用」被强制失败。未变化的文件仍命中缓存，避免反复
      // 把大文件整篇塞回上下文。仅 read_file 生效，其余工具维持原 cacheKey 行为。
      if (tc.name === 'read_file') {
        const rp = (tc.arguments as Record<string, unknown> | undefined)?.path;
        if (typeof rp === 'string' && rp) {
          try {
            const st = statSync(join(ctx.cwd, rp));
            cacheKey += `::${st.mtimeMs}:${st.size}`;
          } catch {
            /* 文件不存在/无权限：不加后缀，维持原行为（失败不入缓存，可重试） */
          }
        }
      }
      // 豁免：run_shell 的状态/幂等敏感命令（stop/status/restart/kill/taskkill/reset/clean/start/mano-cua/docker 等）
      // 不进入结果缓存，避免 stop 这类命令在第二次以相同参数调用时被旧缓存吞掉、不再真正执行。
      const isShellStateCmd =
        tc.name === 'run_shell' &&
        /(\bstop\b|\bstatus\b|\brestart\b|\bkill\b|\btaskkill\b|\breset\b|\bclean\b|\bstart\b|\bmano-cua\b|\bdocker\b)/i.test(
          String((tc.arguments as Record<string, unknown> | undefined)?.command ?? ''),
        );
      const cached = isShellStateCmd ? undefined : this.toolResultCache.get(cacheKey);
      let result: { ok: boolean; output: string; error?: string };
      if (cached && cached.ok) {
        const hits = (this.repeatCallHits.get(cacheKey) ?? 0) + 1;
        this.repeatCallHits.set(cacheKey, hits);
        if (hits >= 2) {
          // 第 3 次及以上相同调用：不再缓存放行，强制失败并交回大模型（计入 roundErrors → 触发反思）
          const forceError = `工具 ${tc.name} 用相同参数已被重复调用 ${hits + 1} 次，任务没有任何进展。请立即停止重复操作，重新规划策略：先 read_file 读回实际文件内容确认现状，再决定下一步；换用其他工具、其他参数或完全不同的实现方式推进任务。`;
          result = { ok: false, output: '', error: forceError };
          this.noProgressStreak++;
          await ctx.eventLog.append('tool.result', { name: tc.name, ok: false, output: forceError.slice(0, 500), id: tc.id });
          this.deps.onEvent?.({ type: 'tool.result', name: tc.name, ok: false, output: forceError.slice(0, 500) });
        } else {
          const warning = `[重复调用警告] 工具 ${tc.name} 用相同参数之前已成功执行过，以下是缓存的结果。请不要重复调用相同工具，直接利用已有信息推进任务。\n`;
          result = { ok: true, output: warning + cached.output };
          await ctx.eventLog.append('tool.result', { name: tc.name, ok: true, output: result.output.slice(0, 500), id: tc.id });
          this.deps.onEvent?.({ type: 'tool.result', name: tc.name, ok: true, output: result.output.slice(0, 500) });
        }
      } else {
        result = await ctx.tools.execute(tc.name, tc.arguments, {
          runId: ctx.session.runId,
          cwd: ctx.cwd,
          security: ctx.security,
          approve: ctx.approve,
          guard: ctx.guard,
        });
        // 成功结果写入缓存（失败的不缓存，允许模型重试修复）；状态/幂等敏感命令豁免缓存
        if (result.ok) {
          if (!isShellStateCmd) {
            this.toolResultCache.set(cacheKey, { ok: result.ok, output: result.output, error: result.error });
          }
          // 有新的成功执行（非缓存命中）→ 视为有进展，清零全局空转计数
          this.noProgressStreak = 0;
          // P3-1: write_file/edit_file 工具执行成功后自动暂存到变更面板
          if (this.deps.stageChange && (tc.name === 'write_file' || tc.name === 'edit_file')) {
            try {
              const args = tc.arguments as Record<string, unknown>;
              const filePath = typeof args?.path === 'string' ? args.path : '';
              if (filePath) {
                const absPath = join(ctx.cwd, filePath);
                // write_file 从参数取 content；edit_file 读取磁盘最新内容
                let content = '';
                if (tc.name === 'write_file' && typeof args?.content === 'string') {
                  content = args.content;
                } else {
                  content = readFileSync(absPath, 'utf8');
                }
                this.deps.stageChange(absPath, content);
              }
            } catch (e) {
              logger.warn('stageChange failed', { error: e instanceof Error ? (e.stack || e.message) : String(e) });
            }
          }
        }
        await ctx.eventLog.append('tool.result', {
          name: tc.name,
          ok: result.ok,
          output: result.output.slice(0, 500),
          id: tc.id,
        });
        this.deps.onEvent?.({ type: 'tool.result', name: tc.name, ok: result.ok, output: result.output.slice(0, 500) });
      }
      // 文件操作失败循环兜底（2026-10-25 修复 fhcode「edit_file 反复 file-not-found 空转」）：
      // 旧「重复调用检测」只缓存【成功】结果、失败不入 toolResultCache，且模型常改 oldText/path 使 cacheKey 每次不同，
      // 于是「edit_file 反复操作不存在的文件」这类【失败循环】完全失守——每次新 cacheKey、每次失败都不计入
      // noProgressStreak，自愈额度(2)用尽后只注入软提示，模型继续空转直至 9m30s 才勉强收尾（第三阶段实测）。
      // 这里按 path 单独兜底：① edit_file 命中 ENOENT（文件根本不存在，永远无法替换）→ 第 2 次即强制改用 write_file；
      // ② 任意文件操作同路径连败 ≥4 次 → 强制换思路/换工具，并计入 noProgressStreak 让其被全局空转硬终止（阈值 8）兜底。
      if (!result.ok) {
        const fileOpNames = new Set(['edit_file', 'write_file', 'read_file']);
        if (fileOpNames.has(tc.name)) {
          const fileArg = (tc.arguments as Record<string, unknown> | undefined)?.path;
          if (typeof fileArg === 'string' && fileArg) {
            const failKey = tc.name + '::' + fileArg;
            const failHits = (this.fileFailHits.get(failKey) ?? 0) + 1;
            this.fileFailHits.set(failKey, failHits);
            // ENOENT / no such file：文件根本不存在（edit_file 需先有内容才能替换，重试注定失败）
            const isMissing = /enoent|no such file|文件不存在|not exist|路径中找不到/i.test(result.error ?? '');
            if (isMissing && tc.name === 'edit_file' && failHits >= 2) {
              result = {
                ok: false,
                output: '',
                error: `【循环拦截】文件 "${fileArg}" 不存在，edit_file 需要先有文件内容才能做替换，对它重试注定失败。请立即改用 write_file 直接创建该文件（传入完整内容）；若怀疑路径拼写，先用 list_dir 确认正确路径。不要再对不存在的文件调用 edit_file。`,
              };
              this.noProgressStreak++;
            } else if (failHits >= 4) {
              // 注意：此处【不】累加 noProgressStreak —— 已重复的【成功】文件调用会走上方缓存命中强制失败路径
              // （line 889 已累加），若这里再累加会双计、提前触发全局空转终止，反而抢过「同文打转」拦截
              // （orchestrator.test.ts「同文原地打转」回归）。本分支只负责给一个强指令逼模型换思路/换工具，
              // 失败不入 toolResultCache，故不会与缓存路径重复计数；若模型仍无视，则由 maxIterations 与指令兜底。
              result = {
                ok: false,
                output: '',
                error: `【循环拦截】工具 ${tc.name} 对路径 "${fileArg}" 已连续失败 ${failHits} 次仍无实质进展。请立即停止用相同方式重试，换一个完全不同的做法（如 edit_file 老失败就改用 write_file 整体重写；或先用 read_file 确认真实内容）。不要原地空转。`,
              };
            }
          }
        }
      }
      // P-fix：失败时附带输出尾部（stdout/stderr 中通常含真实报错如 [超时]/编译错误行），
      // 否则 agent 只看到 "exit code 1" 无法自诊断，会反复盲试直至自愈上限（2026-10-05 复盘实测）
      // 2026-11-10 修复（3-2）：read_file 的结果即文件权威内容，中间截断会毁掉可用性（agent 看不到被砍掉的部分，
      // 只能写 seg.js 歪招分段读，进而诱发死锁）。故 read_file 豁免 capToolOutput 中间截断，返回完整/区间内容；
      // 其余工具（run_shell 等）仍按原 cap 截断超长输出以保护上下文。大文件可用 offset/limit 区间读取以控上下文。
      const content = result.ok
        ? tc.name === 'read_file'
          ? result.output
          : capToolOutput(result.output)
        : `错误: ${result.error ?? 'unknown'}${
            result.output ? `\n[输出尾部] ${result.output.slice(-1500)}` : '[无输出]'
          }`;
      const toolMsg: ChatMessage = { role: 'tool', content, toolCallId: tc.id };
      messages.push(toolMsg);
      ctx.session.append(toolMsg);
      if (!result.ok) roundErrors++;
    }
    return roundErrors;
  }

  /** 错误检测与自愈：返回 'break'（保留的硬终止通道，正常不会触发）/ 'continue'（已注入反思或换路线）/ 'none'（未触发）
   *  吴总规则（2026-10-21 明确）：自愈只保留一次循环。
   *  计数时序：第 N 次失败时 errorHistory 先 push 再与上限比较，故 MAX_TOTAL_SELF_HEALS = 2 的语义为——
   *  第 1 次失败注入反思提示重试（一次自愈循环）；第 2 次失败即用尽额度，
   *  不再终止任务，而是注入「换路线」强指令逼模型放弃当前路径、换思路换方向继续推进；
   *  遗留问题全量写入审计日志，由每日 12:00 统一自愈修复批次处理。 */
  private static readonly MAX_TOTAL_SELF_HEALS = 2;

  private async handleRecovery(
    _msg: ChatMessage,
    input: {
      iteration: number;
      consecutiveErrors: number;
      maxRetryErrors: number;
      eventLog: EventLog;
      goal: string;
      errorHistory: ErrorAnalysis[];
      messages: ChatMessage[];
      sessionRunId: string;
      /** 已落盘进度：本次任务中已被 write_file/edit_file 改动的文件路径列表（2026-10-28） */
      touchedFiles: string[];
    },
  ): Promise<{ signal: 'break' | 'continue' | 'none'; messages: ChatMessage[]; consecutiveErrors: number; selfHealed: boolean; finalAnswer: string }> {
    const { messages } = input;
    const { failed, errors } = countConsecutiveErrors(messages, input.maxRetryErrors);
    if (errors <= input.consecutiveErrors) {
      return { signal: 'none', messages, consecutiveErrors: input.consecutiveErrors, selfHealed: false, finalAnswer: '' };
    }

    // 收集所有连续错误消息并分类（修复 errorHistory 计数不一致问题）
    const consecutiveErrorMsgs: ChatMessage[] = [];
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === 'tool' && m.content.startsWith('错误:')) {
        consecutiveErrorMsgs.unshift(m);
      } else if (m.role === 'tool') {
        break;
      }
    }

    // 对新增的错误进行分类并记录
    // P1 修复（2026-10-05）：审计日志全量留痕，但 errorHistory 只计入上限内——
    // 防止单轮大批量错误一次性击穿 MAX_TOTAL_SELF_HEALS，导致计数虚高（实测曾一轮推到 19 > 10）。
    const newErrors = consecutiveErrorMsgs.slice(input.consecutiveErrors);
    let truncated = 0;
    for (const errMsg of newErrors) {
      const analysis = classifyError(errMsg.content || '', '');
      await logRecoveryAttempt(input.eventLog, input.iteration, analysis, false);
      if (input.errorHistory.length >= Orchestrator.MAX_TOTAL_SELF_HEALS) {
        truncated++;
        continue;
      }
      input.errorHistory.push(analysis);
    }

    // 累计自愈上限：errorHistory.length 即为累计错误/自愈次数（每次自愈 push 一条，上限内）
    // 吴总规则：自愈额度用尽（MAX_TOTAL_SELF_HEALS = 1）后不终止任务，强制换路线继续推进，
    // 遗留问题写入审计日志，交由每日 12:00 统一自愈修复批次处理。
    const totalHeals = input.errorHistory.length;
    if (totalHeals >= Orchestrator.MAX_TOTAL_SELF_HEALS) {
      const errorTypes = input.errorHistory.map((e) => e.category).join(', ');
      const lastError = input.errorHistory[input.errorHistory.length - 1];
      const capCategory = lastError?.category ?? 'unknown';
      const truncNote = truncated > 0 ? `\n**补充**: 本轮另有 ${truncated} 条错误因达到记录上限未计入统计（已全量写入审计日志）。` : '';
      const progressLine = input.touchedFiles.length > 0
        ? input.touchedFiles.join('\n  - ')
        : '（尚未改动任何文件）';
      const bypassOnCapPrompt = `⚠️ 自愈一次仍未解决（累计失败 ${totalHeals} 次），在当前路径上继续修复已无意义，本任务不再重试自愈。

**错误类型**: ${errorTypes}${truncNote}
**最后错误**: ${lastError?.message || '未知'}

**已落盘进度**（以下文件已被改动，是你的已完成成果）：
  - ${progressLine}

**【续跑纪律】** 基于以上已改动文件继续推进，不要推翻已完成的改动、不要从头重做。动手前必须先用 read_file 读取这些文件的当前真实内容，确认现状后再决定下一步。

🚨 **现在必须彻底换路线继续完成任务，而不是停下或重复原路径**：

1. **绕开问题**：放弃当前失败的操作/代码/工具，用完全不同的方式实现同一个目标
2. **先勘察再行动**：用 list_dir / read_file 确认当前环境、目录结构、有哪些文件可用，找到替代路径
3. **分步推进**：把大目标拆成小步骤，先完成不受错误影响的步骤，把能跑的基础版本做出来
4. **绝对不要**：用相同参数重复调用同一个已失败的工具；不要死磕同一个思路
5. **最终兜底**：如果确实绕不开，也要先交付一个可用的中间结果（能运行的简化版、报告/说明文档、列出已完成进展和剩余阻碍），而不是空手停止
6. 遗留问题已记录到审计日志，将由每日 12:00 统一自愈修复批次处理，当前任务先向前交付

请重新规划执行路径，换一种方式继续推进任务。`;
      const reflectMsg: ChatMessage = { role: 'user', content: bypassOnCapPrompt };
      const newMessages = [...messages, reflectMsg];
      await input.eventLog.append('self-heal', { category: capCategory, iteration: input.iteration, totalHeals, strategy: 'bypass-and-continue', touchedFiles: input.touchedFiles });
      this.deps.onEvent?.({ type: 'self-heal', category: capCategory, iteration: input.iteration, strategy: 'bypass-and-continue' });
      logger.warn('orchestrator self-heal cap reached, switching route instead of aborting', { runId: input.sessionRunId, totalHeals, max: Orchestrator.MAX_TOTAL_SELF_HEALS });
      return { signal: 'continue', messages: newMessages, consecutiveErrors: errors, selfHealed: true, finalAnswer: '' };
    }

    // 用最后一个错误生成反思提示词
    const lastToolMsg = messages[messages.length - 1];
    const errorAnalysis = input.errorHistory[input.errorHistory.length - 1] || classifyError(lastToolMsg.content || '', '');

    // 从消息历史中提取最后一次工具调用（工具名+参数），用于生成更精准的反思提示
    let lastToolCall: { name: string; args: Record<string, unknown> } | undefined;
    for (let i = messages.length - 2; i >= 0; i--) {
      const m = messages[i];
      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length > 0) {
        const tc = m.toolCalls[m.toolCalls.length - 1];
        lastToolCall = { name: tc.name, args: tc.arguments ?? {} };
        break;
      }
    }

    const consecutiveErrors = errors;
    if (failed) {
      // 连续 maxRetryErrors 次错误仍未修复：不再终止任务，而是注入「换路线」强指令，
      // 引导模型放弃当前失败路径，从其他方式继续执行任务（绕开问题，而不是停下）
      const errorTypes = input.errorHistory.map((e) => e.category).join(', ');
      const lastError = input.errorHistory[input.errorHistory.length - 1];
      const fixHint = lastError?.fixHint || '请检查工作区和日志，定位具体错误原因后修复。';
      const bypassPrompt = `⚠️ 任务已连续失败 ${input.maxRetryErrors} 次（累计自愈 ${totalHeals} 次），继续在当前路径上修复已经没有意义。
      
**错误类型**: ${errorTypes}
**最后错误**: ${lastError?.message || '未知'}
**已尝试的修复**: ${fixHint}

🚨 **现在必须彻底换路线继续完成任务，而不是停下或再次重试**：

1. **绕开问题**：放弃当前失败的操作/代码/工具，用完全不同的方式实现同一个目标。例如：
   - 代码写不进去 → 先勘察目录，改用其他工具或简化代码
   - 某个命令失败 → 换一个命令、换一种写法、或换一个实现方案
   - 某个功能实现不了 → 先跳过它，把能跑的基础版本做出来，再回头处理
2. **先勘察再行动**：用 list_dir / read_file 确认当前环境、目录结构、有哪些文件可用，找到替代路径
3. **分步推进**：把大目标拆成小步骤，先完成不受错误影响的那些步骤，最后再尝试攻克难点
4. **绝对不要**：用相同参数重复调用同一个已失败 N 次的工具；不要死磕同一个思路
5. **最终兜底**：如果确实绕不开，也要先交付一个可用的中间结果（如：能运行的简化版、报告/说明文档、列出已完成的进展和剩余阻碍），而不是空手停止

请重新规划执行路径，换一种方式继续推进任务。`;
      const reflectMsg: ChatMessage = { role: 'user', content: bypassPrompt };
      const newMessages = [...messages, reflectMsg];
      await input.eventLog.append('self-heal', { category: errorAnalysis.category, iteration: input.iteration, totalHeals, strategy: 'bypass-and-continue' });
      this.deps.onEvent?.({ type: 'self-heal', category: errorAnalysis.category, iteration: input.iteration, strategy: 'bypass-and-continue' });
      logger.warn('orchestrator bypassing repeated errors, continue with new strategy', { runId: input.sessionRunId, errors: input.errorHistory, totalHeals });
      return { signal: 'continue', messages: newMessages, consecutiveErrors, selfHealed: true, finalAnswer: '' };
    }
    const selfHealed = true;
    // 传入累计修复次数 totalHeals，让提示词根据次数动态调整策略（次数越多越强调换思路）
    const newMessages = injectReflection(messages, errorAnalysis, input.goal, lastToolCall, totalHeals);
    await input.eventLog.append('self-heal', { category: errorAnalysis.category, iteration: input.iteration, totalHeals, strategy: 'reflect-retry' });
    this.deps.onEvent?.({ type: 'self-heal', category: errorAnalysis.category, iteration: input.iteration, strategy: 'reflect-retry' });
    logger.info('self-heal: injected reflection', { iteration: input.iteration, category: errorAnalysis.category, totalHeals });
    return { signal: 'continue', messages: newMessages, consecutiveErrors, selfHealed, finalAnswer: '' };
  }
}
