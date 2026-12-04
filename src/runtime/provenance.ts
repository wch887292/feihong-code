/**
 * 虹启智 Code (对标 Muse Code · 自研内核)
 * 晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹
 *
 * 工件完整性溯源（P1 · 对标 Today CN 的 provenance.json + checksums.json）：
 *  - buildCheckpointManifest：为会话检查点的 touchedFiles 生成 sha256 指纹清单
 *  - save/load：清单落盘为 <runId>.manifest.json，与会话检查点同目录
 *  - verifyCheckpointManifest：重算指纹比对，并自校验清单本身（manifestSha256）
 *
 * 设计约束：
 *  - 只读不写业务数据；文件缺失不算错误，记入 mismatches 由调用方决策
 *  - 清单自校验覆盖 checksums 全文，防止"改文件 + 改清单"同时发生
 *
 * ⚠️ 来源说明：本文件在 2026-12-03 磁盘事故中随未跟踪文件丢失，此处按 audit-pipeline /
 *    cli/cmds/recover / web/server 三处调用面重建，对外契约保持一致。
 */
import { createHash } from 'crypto';
import { readFile, writeFile, mkdir, stat } from 'fs/promises';
import { existsSync } from 'fs';
import { join, resolve, isAbsolute } from 'path';
import type { RunId } from '../shared/types';
import type { SessionCheckpoint } from './session-persist';
import { logger } from '../shared/logger';

/** 单个文件的内容指纹 */
export interface FileFingerprint {
  /** 相对会话 cwd 的路径（统一正斜杠） */
  rel: string;
  /** 内容 sha256（hex）；缺失文件为空串 */
  sha256: string;
  /** 字节数；缺失文件为 0 */
  size: number;
  /** 修改时间（毫秒）；缺失文件为 0 */
  mtimeMs: number;
  /** 文件在解析时是否缺失（true 表示留痕但磁盘上不存在） */
  missing: boolean;
}

/** 会话检查点的完整性清单 */
export interface CheckpointManifest {
  version: 1;
  runId: RunId;
  cwd: string;
  createdAt: string;
  algorithm: 'sha256';
  /** rel -> 指纹 */
  checksums: Record<string, FileFingerprint>;
  /** 溯源元信息（对标 Today CN provenance.json） */
  provenance: {
    /** 关联的会话检查点文件名 */
    checkpointFile: string;
  };
  /** checksums 的规范化 sha256（自校验，防篡改） */
  manifestSha256: string;
}

/** 单条不一致记录 */
export interface ManifestMismatch {
  rel: string;
  reason: string;
  expected?: string;
  actual?: string;
}

/** 校验结果 */
export interface ManifestVerifyResult {
  ok: boolean;
  total: number;
  /** 清单自身被改写 */
  brokenSelf: boolean;
  mismatches: ManifestMismatch[];
  manifestSha256?: string;
  /** 可读的补充说明（如「清单不存在」） */
  detail?: string;
}

/** buildCheckpointManifest 的可选注入：允许测试注入指纹读取函数 */
export interface BuildManifestOptions {
  /** 注入的指纹读取函数；缺省走真实磁盘。返回 null 表示该文件不可读（按缺失处理） */
  readFp?: (absPath: string, rel: string) => Promise<FileFingerprint | null>;
}

/** 规范化 JSON 序列化：object key 递归排序，剔除 undefined，用于自校验口径 */
export function canonicalStringify(value: unknown): string {
  if (value === undefined || value === null || typeof value === 'string') {
    // 字符串原样返回（保留 JSON 引号语义交给下方对象分支处理）
    if (value === null) return 'null';
    if (typeof value === 'string') return JSON.stringify(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (Array.isArray(value)) {
    return '[' + value.map((v) => (v === undefined ? 'null' : canonicalStringify(v))).join(',') + ']';
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    const parts = keys.map((k) => JSON.stringify(k) + ':' + canonicalStringify(obj[k]));
    return '{' + parts.join(',') + '}';
  }
  return String(value);
}

/** 清单文件路径（会话检查点同目录） */
export function manifestPath(logDir: string, runId: RunId): string {
  return join(logDir, `${runId}.manifest.json`);
}

/** rel 规范化：统一正斜杠，去掉前导 ./ */
function normalizeRel(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

/**
 * 清单自校验口径：把 checksums 规范化序列化后取 sha256。
 * 入参是「剔除 manifestSha256 后的清单其余字段」，保证自洽可重算。
 */
export function computeManifestSha256(manifest: Record<string, unknown>): string {
  return createHash('sha256').update(canonicalStringify(manifest), 'utf8').digest('hex');
}

/** 对单个文件取指纹；不存在或不可读返回带 missing 标记的条目（不抛错） */
async function fingerprint(
  absPath: string,
  rel: string,
): Promise<FileFingerprint> {
  try {
    const st = await stat(absPath);
    if (!st.isFile()) {
      return { rel, sha256: '', size: 0, mtimeMs: 0, missing: true };
    }
    const buf = await readFile(absPath);
    return {
      rel,
      sha256: createHash('sha256').update(buf).digest('hex'),
      size: st.size,
      mtimeMs: st.mtimeMs,
      missing: false,
    };
  } catch {
    return { rel, sha256: '', size: 0, mtimeMs: 0, missing: true };
  }
}

/** 把 rel 解析为绝对路径 */
function toAbs(base: string, rel: string): string {
  return isAbsolute(rel) ? rel : resolve(base, rel);
}

/**
 * 为会话检查点的 touchedFiles 生成指纹清单（纯内存，不落盘）。
 * AuditPipeline 只取 checksums 作为留痕；需要落盘由调用方 save。
 */
export async function buildCheckpointManifest(
  cp: SessionCheckpoint,
  opts: BuildManifestOptions = {},
): Promise<CheckpointManifest> {
  const base = cp.cwd || process.cwd();
  const checksums: Record<string, FileFingerprint> = {};
  const seen = new Set<string>();

  for (const raw of cp.touchedFiles || []) {
    if (!raw) continue;
    const rel = normalizeRel(raw);
    if (seen.has(rel)) continue;
    seen.add(rel);
    const fp = opts.readFp
      ? await opts.readFp(toAbs(base, raw), rel)
      : await fingerprint(toAbs(base, raw), rel);
    // 缺失文件也写入条目（missing 标记），保证留痕覆盖全部 touchedFiles
    checksums[rel] = fp ?? { rel, sha256: '', size: 0, mtimeMs: 0, missing: true };
  }

  const body: Record<string, unknown> = {
    version: 1,
    runId: cp.runId,
    cwd: base,
    createdAt: new Date().toISOString(),
    algorithm: 'sha256',
    checksums,
    provenance: { checkpointFile: `${cp.runId}.session.json` },
  };

  return {
    ...(body as unknown as CheckpointManifest),
    manifestSha256: computeManifestSha256(body),
  };
}

/** 生成指纹清单并落盘（writeCheckpointManifest 别名，见下方） */
export async function saveCheckpointManifest(logDir: string, manifest: CheckpointManifest): Promise<void> {
  await mkdir(logDir, { recursive: true });
  await writeFile(manifestPath(logDir, manifest.runId), JSON.stringify(manifest, null, 2), 'utf8');
}

/** 生成会话检查点的指纹清单并落盘到 <logDir>/<runId>.manifest.json */
export async function writeCheckpointManifest(logDir: string, cp: SessionCheckpoint): Promise<CheckpointManifest> {
  const manifest = await buildCheckpointManifest(cp);
  await saveCheckpointManifest(logDir, manifest);
  return manifest;
}

/** 读取清单；不存在或损坏返回 null */
export async function loadCheckpointManifest(
  logDir: string,
  runId: RunId,
): Promise<CheckpointManifest | null> {
  const file = manifestPath(logDir, runId);
  if (!existsSync(file)) return null;
  try {
    const m = JSON.parse(await readFile(file, 'utf8')) as CheckpointManifest;
    if (!m || !m.checksums) return null;
    return m;
  } catch {
    return null;
  }
}

/**
 * 校验会话检查点的指纹清单。
 *  - 无清单（旧会话）→ { ok: true, total: 0 }，由调用方按"可续跑"处理
 *  - 清单自身被改写 → brokenSelf=true，ok=false
 *  - 逐文件重算 sha256，缺失/变更记入 mismatches
 */
export async function verifyCheckpointManifest(
  home: string,
  runId: RunId,
  cwd?: string,
): Promise<ManifestVerifyResult> {
  const manifest = await loadCheckpointManifest(home, runId);
  if (!manifest) {
    return { ok: false, total: 0, brokenSelf: false, mismatches: [], detail: '清单不存在' };
  }

  const base = cwd || manifest.cwd || process.cwd();
  const entries = Object.entries(manifest.checksums || {});
  const mismatches: ManifestMismatch[] = [];

  // 自校验：剔除 manifestSha256 后重算须一致
  const { manifestSha256, ...rest } = manifest;
  const brokenSelf = computeManifestSha256(rest as Record<string, unknown>) !== manifestSha256;

  for (const [rel, expected] of entries) {
    // 清单里标记为缺失的文件，不视为内容变更（留痕口径）
    if (expected.missing) continue;
    const actual = await fingerprint(toAbs(base, rel), rel);
    if (actual.missing) {
      mismatches.push({ rel, reason: '文件缺失', expected: expected.sha256 });
      continue;
    }
    if (actual.sha256 !== expected.sha256) {
      mismatches.push({
        rel,
        reason: '内容被篡改',
        expected: expected.sha256,
        actual: actual.sha256,
      });
    }
  }

  if (brokenSelf) {
    logger.warn('provenance: manifest self-check failed', { runId, home });
  }

  return {
    ok: !brokenSelf && mismatches.length === 0,
    total: entries.length,
    brokenSelf,
    mismatches,
    manifestSha256,
  };
}
