/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * P0-2 归档约束模块：全仓库临时文件与中间产物强制写入 ARCHIVE_ROOT。
 *
 * 设计要点：
 *  - ARCHIVE_ROOT 是唯一出口常量，任何临时写入都必须经 resolveArchivePath 解析
 *  - 相对路径视为临时文件/中间产物，一律重定向到归档根，并记录重定向事件
 *  - 测试可通过环境变量 FH_ARCHIVE_ROOT 把归档根指向临时沙箱
 *  - 桌面事件日志独立于主 EventLog（工具层无 EventLog 注入），用 append-only JSONL 落盘，
 *    语义与 src/runtime/event-log.ts 对齐（ts/runId/type/payload）
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'fs';
import { dirname, isAbsolute, join, normalize } from 'path';
import { homedir } from 'os';
import { createHash } from 'crypto';

/** 归档根目录：所有临时文件与中间产物的强制落点（PLAN.md S2 硬约束） */
export const ARCHIVE_ROOT = 'C:/Users/Administrator/Doubao';

/** 归档子目录分类 */
export type ArchiveCategory = 'tmp' | 'intermediate' | 'report' | 'forensics';

/** 桌面事件日志类型 */
export type DesktopEventType =
  | 'archive.redirect'
  | 'archive.write'
  | 'desktop.operation'
  | 'desktop.guard.snapshot'
  | 'desktop.guard.recheck'
  | 'desktop.diff';

export interface DesktopEvent {
  ts: string;
  runId: string;
  type: DesktopEventType;
  [key: string]: unknown;
}

/** 默认桌面事件日志目录：FH_DESKTOP_EVENT_LOG 覆盖，缺省 FH_HOME/event-log/desktop.jsonl */
function defaultEventLogPath(): string {
  const base =
    process.env.FH_DESKTOP_EVENT_LOG || join(homedir(), '.feihong-code', 'event-log');
  mkdirSync(base, { recursive: true });
  return join(base, 'desktop.jsonl');
}

/**
 * 桌面事件日志（append-only JSONL）。
 * 工具层无主 EventLog 注入，桌面操作独立留痕，语义与 EventLog 对齐。
 */
export class DesktopEventLog {
  private readonly file: string;
  private readonly runId: string;

  constructor(runId: string, filePath?: string) {
    this.runId = runId;
    this.file = filePath ?? defaultEventLogPath();
  }

  append(type: DesktopEventType, payload: Record<string, unknown>): void {
    const ev: DesktopEvent = { ts: new Date().toISOString(), runId: this.runId, type, ...payload };
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      appendFileSync(this.file, JSON.stringify(ev) + '\n', 'utf8');
    } catch {
      // 事件日志写入失败不阻断主流程（留痕失败仅影响审计，不阻断操作）
    }
  }

  get filePath(): string {
    return this.file;
  }
}

/**
 * 规范化路径：统一正斜杠、去冗余分隔符，便于比较与展示。
 */
export function normalizePath(p: string): string {
  return normalize(p).replace(/\\/g, '/');
}

/** 当前生效的归档根（环境变量 FH_ARCHIVE_ROOT 可覆盖，主要用于测试隔离） */
export function getArchiveRoot(): string {
  return process.env.FH_ARCHIVE_ROOT?.trim() || ARCHIVE_ROOT;
}

/**
 * 判断路径是否在归档根之下。
 */
export function isUnderArchiveRoot(p: string): boolean {
  const norm = normalizePath(p);
  const root = normalizePath(getArchiveRoot());
  return norm === root || norm.startsWith(root + '/');
}

/**
 * 路径是否在指定工作区根目录之下（用于判断写入是否越界）。
 */
export function isUnderWorkspace(p: string, workspace: string): boolean {
  const normP = normalizePath(p);
  const normWs = normalizePath(workspace);
  return normP === normWs || normP.startsWith(normWs + '/');
}

/** 归档路径解析结果 */
export interface ArchiveResolution {
  /** 最终落点绝对路径（已 normalize） */
  absolute: string;
  /** 是否发生了归档重定向 */
  redirected: boolean;
  /** 重定向原因（human-readable） */
  reason: string;
}

/** 内存中的重定向事件记录（供测试/审计读取） */
const redirectionLog: string[] = [];

/** 读取重定向事件记录（副本） */
export function listArchiveRedirections(): string[] {
  return [...redirectionLog];
}

/**
 * 判断输入路径是否需要归档重定向：相对路径一律视为临时文件需要重定向。
 */
export function shouldArchiveRedirect(inputPath: string): boolean {
  const raw = inputPath.trim();
  if (!raw) return false;
  // 根路径（'/' 或 '\\'）解析到归档根，属于重定向
  if (raw === '/' || raw === '\\') return true;
  // 绝对路径不重定向（工作区文件由工具层自己管）
  if (isAbsolute(raw)) return false;
  return true;
}

/**
 * 解析归档路径：把任意输入路径解析为最终落点。
 *
 * 规则：
 *  - 空路径 → 抛错「归档路径不能为空」
 *  - 含 '..' 逃逸段 → 抛错「归档路径不允许逃逸」
 *  - '/' 或 '\\' → 解析到归档根本身，redirected=true
 *  - 绝对路径 → 不重定向，原样返回
 *  - 相对路径 → 重定向到归档根下（保留相对子路径），redirected=true
 *
 * 每次重定向都会记录到内存重定向日志（listArchiveRedirections 可读取）。
 */
export function resolveArchivePath(
  inputPath: string,
  _opts: {
    workspace?: string;
    eventLog?: DesktopEventLog;
    category?: ArchiveCategory;
  } = {},
): ArchiveResolution {
  const raw = inputPath.trim();
  if (!raw) {
    throw new Error('归档路径不能为空');
  }

  // .. 逃逸检测：任何路径段为 '..' 一律拒绝
  const segs = raw.split(/[/\\]/).filter(Boolean);
  if (segs.includes('..')) {
    throw new Error(`归档路径不允许逃逸: ${raw}`);
  }

  const root = getArchiveRoot();

  // 根路径：解析到归档根本身
  if (raw === '/' || raw === '\\') {
    const absolute = normalize(root);
    const reason = '根目录相对路径重定向到归档根';
    redirectionLog.push(`${new Date().toISOString()} ${raw} -> ${absolute} (${reason})`);
    return { absolute, redirected: true, reason };
  }

  // 绝对路径：不重定向
  if (isAbsolute(raw)) {
    return { absolute: normalize(raw), redirected: false, reason: '绝对路径不重定向' };
  }

  // 相对路径：重定向到归档根下，保留相对子路径
  const absolute = normalize(join(root, raw));
  const reason = '相对路径视为临时文件，重定向到归档根';
  redirectionLog.push(`${new Date().toISOString()} ${raw} -> ${absolute} (${reason})`);
  return { absolute, redirected: true, reason };
}

/**
 * 计算文件内容 sha256（hex）。文件不存在时返回 'missing:<path>'。
 */
export function fileContentSha256(filePath: string): string {
  if (!existsSync(filePath)) {
    return `missing:${filePath}`;
  }
  const buf = readFileSync(filePath);
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * 便捷导出：解析路径并确保目录存在。
 */
export function ensureArchiveDir(dirPath: string): string {
  const p = resolveArchivePath(dirPath).absolute;
  mkdirSync(p, { recursive: true });
  return p;
}
