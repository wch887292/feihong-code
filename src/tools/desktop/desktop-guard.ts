/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * C 层 · 停手线（feihong-desktop 内化 · 硬编码安全边界）
 *
 * desktop-touch-mcp 自带 auto-guard（写前必须验证窗口），本模块在其之上再叠一层
 * 「飞虹停手线」——纯函数、可单测、不依赖 MCP 服务器：
 *   1) 目标窗口必填：不允许对「未指定窗口」执行写操作（防误操作/防漂移）
 *   2) 危险窗口黑名单：系统关键窗口/凭据类窗口一律拒绝（管理员也拦）
 *   3) 动作白名单：只允许白名单内的动作类型，其他一律拒绝
 * 策略层（policy.ts）负责"谁能做、要不要审批"；停手线负责"绝对不许做"。
 */
import type { SandboxDecision } from '../sandbox';
import { existsSync, readFileSync, statSync } from 'fs';
import { createHash } from 'crypto';
import { normalizePath } from './archive-root';

/** feihong_desktop_act 支持的动作类型 */
export type DesktopAction =
  | 'type'          // 键盘输入文本（desktop_keyboard）
  | 'click'         // UIA 语义点击元素（desktop_click_element）
  | 'mouse_click'   // 屏幕坐标点击（desktop_mouse_click）
  | 'drag'          // 拖拽（desktop_mouse_drag）
  | 'scroll'        // 滚动（desktop_scroll）
  | 'terminal_send' // 终端发送命令（desktop_terminal）
  | 'launch';       // 启动应用（desktop_workspace_launch）

export const ALLOWED_ACTIONS: DesktopAction[] = [
  'type',
  'click',
  'mouse_click',
  'drag',
  'scroll',
  'terminal_send',
  'launch',
];

/**
 * 危险窗口黑名单（子串匹配，不区分大小写）。
 * 命中即拒绝——这些窗口一旦被 AI 操作，后果不可逆或涉及系统/凭据安全。
 * 用户可通过环境变量 FEIHONG_DESKTOP_BLOCK_WINDOWS（逗号分隔）追加。
 */
export const DEFAULT_BLOCKED_WINDOWS: string[] = [
  '任务管理器',
  'task manager',
  '注册表编辑器',
  'registry editor',
  '用户账户控制',
  'user account control',
  'windows 安全中心',
  'windows security',
  '系统配置',
  'system configuration',
  '设备管理器',
  'device manager',
  '磁盘管理',
  'disk management',
  '本地安全策略',
  '本地组策略',
];

/** 合并默认黑名单 + 用户扩展（FEIHONG_DESKTOP_BLOCK_WINDOWS） */
export function resolveBlockedWindows(extra?: string): string[] {
  const list = [...DEFAULT_BLOCKED_WINDOWS];
  if (extra?.trim()) {
    for (const w of extra.split(',')) {
      const s = w.trim().toLowerCase();
      if (s) list.push(s);
    }
  }
  return list;
}

export interface DesktopActInput {
  windowTitle?: string;
  action?: string;
}

/**
 * 停手线判定：返回 blocked 时，理由写入拒绝信息（模型可见，用于自我纠错）。
 */
export function checkDesktopGuard(
  input: DesktopActInput,
  blockedWindows: string[] = DEFAULT_BLOCKED_WINDOWS,
): SandboxDecision {
  const action = input.action ?? '';
  const title = (input.windowTitle ?? '').trim();

  // 1) 动作白名单
  if (!ALLOWED_ACTIONS.includes(action as DesktopAction)) {
    return {
      blocked: true,
      reason: `停手线：动作 "${action || '(空)'}" 不在白名单（${ALLOWED_ACTIONS.join('/')}）`,
    };
  }

  // 2) 目标窗口必填（launch 无窗口，豁免）
  if (action !== 'launch' && !title) {
    return {
      blocked: true,
      reason: '停手线：写操作必须显式指定 windowTitle（防误操作到无关窗口）',
    };
  }

  // 3) 危险窗口黑名单
  if (title) {
    const t = title.toLowerCase();
    for (const bad of blockedWindows) {
      if (t.includes(bad.toLowerCase())) {
        return { blocked: true, reason: `停手线：目标窗口 "${title}" 命中危险窗口黑名单（${bad}）` };
      }
    }
  }

  return { blocked: false };
}

/* ============================================================
 * P0-2 三段式守卫：前置校验 → 执行 → 复核
 * ============================================================ */

/** 需要做校验快照的高危操作类型 */
export type GuardedDesktopAction =
  | 'delete'      // 删除
  | 'overwrite'   // 覆盖
  | 'move'        // 移动
  | 'rename'      // 重命名（等价于移动）
  | 'copy_over';  // 覆盖式复制

/** 校验快照：操作前记录目标的路径、大小、mtime、sha256 */
export interface VerifySnapshot {
  path: string;
  size: number;
  mtimeMs: number;
  sha256: string;
  capturedAt: string;
}

/** 前置校验结果 */
export interface PreCheckResult {
  ok: boolean;
  reason?: string;
  riskPoints: string[];
  snapshot?: VerifySnapshot;
}

/** 复核结果 */
export interface ReCheckResult {
  ok: boolean;
  reason?: string;
  diffs: string[];          // 非预期变更描述
  riskPoints: string[];
}

/** 危险路径黑名单（子串匹配，不区分大小写）——命中即拦截 */
const GUARD_BLOCKED_PATH_PATTERNS = [
  'c:/windows',
  'c:\\windows',
  'c:/users/administrator/.feihong-code',
  'c:\\users\\administrator\\.feihong-code',
  '/etc/',
  '/usr/',
  '/system32',
  '/syswow64',
  'credentials',
  '.ssh',
];

/** 危险路径判断 */
export function isGuardedBlockedPath(targetPath: string): boolean {
  const p = normalizePath(targetPath).toLowerCase();
  return GUARD_BLOCKED_PATH_PATTERNS.some((pat) => p.includes(pat));
}

/** 是否为需要校验快照的高危操作 */
export function isGuardedAction(action: string): action is GuardedDesktopAction {
  return ['delete', 'overwrite', 'move', 'rename', 'copy_over'].includes(action);
}

/**
 * 生成校验快照。
 * 文件不存在时返回 size=0、sha256='missing:<path>' 的占位快照，
 * 用于覆盖类操作（目标可能尚未存在）。
 */
export function captureSnapshot(targetPath: string): VerifySnapshot {
  const norm = normalizePath(targetPath);
  const now = new Date().toISOString();
  if (!existsSync(norm)) {
    return { path: norm, size: 0, mtimeMs: 0, sha256: `missing:${norm}`, capturedAt: now };
  }
  const st = statSync(norm);
  const buf = readFileSync(norm);
  return {
    path: norm,
    size: st.size,
    mtimeMs: st.mtimeMs,
    sha256: createHash('sha256').update(buf).digest('hex'),
    capturedAt: now,
  };
}

/**
 * 前置校验（第一段）：在执行高危操作之前调用。
 *
 * 检查项：
 *  1. 目标路径不在危险路径黑名单
 *  2. 对删除/移动类操作，目标必须存在
 *  3. 生成校验快照（供执行后复核）
 *
 * 返回 PreCheckResult，ok=false 时调用方必须中止操作。
 */
export function preCheckDesktopAction(
  action: string,
  targetPath: string,
  opts: { workspace?: string } = {},
): PreCheckResult {
  const riskPoints: string[] = [];

  // 1) 危险路径拦截
  if (isGuardedBlockedPath(targetPath)) {
    return {
      ok: false,
      reason: `前置校验：目标路径命中危险路径黑名单，拒绝执行`,
      riskPoints: [`目标路径 ${targetPath} 命中危险路径黑名单`],
    };
  }

  // 2) 删除/移动类操作目标必须存在
  if (isGuardedAction(action) && (action === 'delete' || action === 'move' || action === 'rename')) {
    if (!existsSync(normalizePath(targetPath))) {
      return {
        ok: false,
        reason: `前置校验：${action} 类操作的目标文件不存在`,
        riskPoints: [`目标 ${targetPath} 不存在，无法执行 ${action}`],
      };
    }
  }

  // 3) 工作区边界提示（非阻断，仅记录风险点）
  if (opts.workspace) {
    const norm = normalizePath(targetPath);
    const ws = normalizePath(opts.workspace);
    if (norm !== ws && !norm.startsWith(ws + '/')) {
      riskPoints.push(`目标路径不在工作区 ${ws} 内，可能影响外部文件`);
    }
  }

  // 4) 生成校验快照
  const snapshot = captureSnapshot(targetPath);

  return { ok: true, riskPoints, snapshot };
}

/**
 * 复核（第三段）：操作执行后对比快照，检测非预期变更。
 *
 * 检查项：
 *  - 删除类：目标应不存在（若仍存在且哈希相同，说明未真正删除）
 *  - 覆盖/移动类：目标哈希应与快照一致（未被意外改写），或明确变化（符合预期）
 *
 * 返回 ReCheckResult，ok=false 表示存在非预期变更，需告警。
 */
export function reCheckDesktopAction(
  action: string,
  targetPath: string,
  snapshot: VerifySnapshot,
): ReCheckResult {
  const diffs: string[] = [];
  const riskPoints: string[] = [];
  const norm = normalizePath(targetPath);
  const now = captureSnapshot(norm);

  if (action === 'delete' || action === 'move' || action === 'rename') {
    // 删除/移动后目标应不存在
    if (existsSync(norm)) {
      if (now.sha256 === snapshot.sha256 && snapshot.sha256 !== `missing:${snapshot.path}`) {
        diffs.push(`目标 ${norm} 在 ${action} 操作后仍存在且内容未变，操作可能未生效`);
      } else {
        diffs.push(`目标 ${norm} 在 ${action} 操作后仍存在，内容已变化，需人工复核`);
      }
      riskPoints.push(`${action} 操作后目标未消失`);
    }
  } else {
    // 覆盖/copy_over：目标若存在，哈希应与快照一致（未被意外改写）
    if (snapshot.sha256 !== `missing:${snapshot.path}` && now.sha256 !== snapshot.sha256) {
      diffs.push(`目标 ${norm} 内容与操作前快照不一致，hash 从 ${snapshot.sha256.slice(0, 12)} 变为 ${now.sha256.slice(0, 12)}`);
      riskPoints.push(`覆盖操作导致目标内容非预期变化`);
    }
  }

  return { ok: diffs.length === 0, diffs, riskPoints };
}

/** 三段式守卫的完整执行记录 */
export interface GuardExecutionRecord {
  action: string;
  targetPath: string;
  preCheck: PreCheckResult;
  reCheck?: ReCheckResult;
  executed: boolean;
  blockedReason?: string;
}

/**
 * 三段式守卫入口：先前置校验，通过后执行操作，执行后复核。
 *
 * 操作函数 `execute` 仅在前置校验通过时被调用。
 * 复核失败不会回滚操作（由操作报告记录风险点，交由人工判断），
 * 但会返回 ok=false 与风险点，供上层告警。
 */
export function runGuardedDesktopAction<T>(
  action: string,
  targetPath: string,
  execute: () => T,
  opts: { workspace?: string } = {},
): { ok: boolean; record: GuardExecutionRecord; result?: T } {
  // 第一段：前置校验
  const preCheck = preCheckDesktopAction(action, targetPath, opts);
  const record: GuardExecutionRecord = {
    action,
    targetPath: normalizePath(targetPath),
    preCheck,
    executed: false,
  };

  if (!preCheck.ok || !preCheck.snapshot) {
    record.blockedReason = preCheck.reason;
    return { ok: false, record };
  }

  // 第二段：执行
  let result: T | undefined;
  try {
    result = execute();
    record.executed = true;
  } catch (e) {
    record.blockedReason = `执行阶段异常：${(e as Error).message}`;
    return { ok: false, record };
  }

  // 第三段：复核
  const reCheck = reCheckDesktopAction(action, targetPath, preCheck.snapshot);
  record.reCheck = reCheck;

  return { ok: reCheck.ok, record, result };
}

/* ============================================================
 * P0-2 类风格守卫 API（DesktopGuard）：面向桌面工具与单测的封装
 * 复用上方纯函数能力，字段命名以 mtime 为准（区别于 VerifySnapshot.mtimeMs）
 * ============================================================ */

/** 类风格校验快照：操作前记录目标的路径、大小、mtime、sha256 */
export interface GuardSnapshot {
  path: string;
  size: number;
  mtime: number;
  sha256: string;
}

/** guardPath 判定结果 */
export interface GuardPathDecision {
  blocked: boolean;
  reason: string;
  /** 放行时回传原始目标路径 */
  resolved?: string;
}

/** preCheck 输入 */
export interface GuardPreCheckInput {
  operation: string;
  target: string;
  destination?: string;
}

/** preCheck 输出 */
export interface GuardPreCheckResult {
  ok: boolean;
  reason?: string;
  /** delete/overwrite 类操作的目标快照 */
  snapshot?: GuardSnapshot;
  /** move/rename 类操作的源快照 */
  sourceSnapshot?: GuardSnapshot;
  /** move/rename 类操作的目标快照 */
  targetSnapshot?: GuardSnapshot;
}

/** verify/postCheck 结果 */
export interface GuardVerifyResult {
  matched: boolean;
  ok?: boolean;
  reason: string;
}

/** 用户主目录下的个人目录名单（这些目录默认禁止 AI 直接操作） */
const USER_PROTECTED_DIRS = ['documents', 'downloads', 'desktop', 'pictures', 'music', 'videos'];

/**
 * 桌面守卫（类风格）：前置校验 → 执行 → 复核 三段式的面向对象封装。
 * 危险路径拦截、快照生成、变更复核均基于本类方法，可独立单测。
 */
export class DesktopGuard {
  /**
   * 危险路径判定：系统目录 / 用户个人目录 / .. 逃逸 一律拦截。
   * 临时目录与归档根目录（Doubao）放行。
   */
  guardPath(targetPath: string): GuardPathDecision {
    // 1) .. 逃逸：对原始输入检测（normalize 会消除 ..，必须在归一化前判断）
    if (targetPath.split(/[\\/]/).some((s) => s === '..')) {
      return { blocked: true, reason: `路径含 .. 逃逸段，拒绝操作: ${targetPath}` };
    }

    const p = normalizePath(targetPath);
    const lower = p.toLowerCase();

    // 2) Windows / Unix 系统目录
    if (
      lower.startsWith('c:/windows') ||
      lower.startsWith('c:/program files') ||
      lower.startsWith('/etc') ||
      lower.startsWith('/usr') ||
      lower.startsWith('/bin') ||
      lower.startsWith('/sbin')
    ) {
      return { blocked: true, reason: `系统目录受保护，禁止操作: ${p}` };
    }

    // 3) 用户主目录下的个人目录（Documents/Downloads/Desktop 等）与用户根目录本身
    const m = lower.match(/^c:\/users\/([^/]+)(\/.*)?$/);
    if (m) {
      const rest = (m[2] ?? '').replace(/^\/+/, '');
      const firstSeg = rest.split('/')[0] ?? '';
      if (!rest || USER_PROTECTED_DIRS.includes(firstSeg)) {
        return { blocked: true, reason: `用户主目录受保护，禁止操作: ${p}` };
      }
      // 其余子路径（AppData 临时目录、归档根 Doubao 等）放行
    }

    return { blocked: false, reason: '放行', resolved: targetPath };
  }

  /**
   * 生成校验快照。文件不存在时 size=0、mtime=0、sha256=''。
   */
  createSnapshot(filePath: string): GuardSnapshot {
    if (!existsSync(filePath)) {
      return { path: filePath, size: 0, mtime: 0, sha256: '' };
    }
    const st = statSync(filePath);
    const buf = readFileSync(filePath);
    return {
      path: filePath,
      size: st.size,
      mtime: st.mtimeMs,
      sha256: createHash('sha256').update(buf).digest('hex'),
    };
  }

  /**
   * 复核比对：两份快照 sha256 一致即认为内容未被意外改写。
   */
  verify(before: GuardSnapshot, after: GuardSnapshot): GuardVerifyResult {
    if (before.sha256 === after.sha256) {
      return { matched: true, reason: 'sha256 一致，内容未被改写' };
    }
    return {
      matched: false,
      reason: `sha256 不一致：${before.sha256.slice(0, 12)} -> ${after.sha256.slice(0, 12)}`,
    };
  }

  /**
   * 前置校验（第一段）：危险路径拦截 + 生成校验快照。
   * delete/overwrite 生成 snapshot；move/rename 生成 sourceSnapshot + targetSnapshot。
   */
  preCheck(input: GuardPreCheckInput): GuardPreCheckResult {
    const { operation, target, destination } = input;

    const guard = this.guardPath(target);
    if (guard.blocked) {
      return { ok: false, reason: `前置校验拦截：${guard.reason}` };
    }
    if (destination) {
      const dGuard = this.guardPath(destination);
      if (dGuard.blocked) {
        return { ok: false, reason: `前置校验拦截：${dGuard.reason}` };
      }
    }

    if (operation === 'move' || operation === 'rename') {
      return {
        ok: true,
        sourceSnapshot: this.createSnapshot(target),
        targetSnapshot: this.createSnapshot(destination ?? ''),
      };
    }
    return { ok: true, snapshot: this.createSnapshot(target) };
  }

  /**
   * 复核（第三段）：执行后快照与前置快照比对，一致则通过。
   */
  postCheck(check: GuardPreCheckResult, after: GuardSnapshot): GuardVerifyResult {
    const base = check.snapshot ?? check.sourceSnapshot;
    if (!base) {
      return { matched: false, ok: false, reason: '无前置快照可比对' };
    }
    const verdict = this.verify(base, after);
    return { matched: verdict.matched, ok: verdict.matched, reason: verdict.reason };
  }
}
