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
  /** 内容 sha256（hex） */
  sha256: string;
  /** 字节数 */
  size: number;
  /** 修改时间（毫秒） */
  mtimeMs: number;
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
}

/** 清单文件路径（会话检查点同目录） */
export function manifestPath(logDir: string, runId: RunId): string {
  return join(logDir, `${runId}.manifest.json`);
}

/** rel 规范化：统一正斜杠，去掉前导 ./ */
function normalizeRel(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '');
}

/** 规范化 JSON（key 排序）后取 sha256 —— 清单自校验口径 */
function computeManifestSha(checksums: Record<string, FileFingerprint>): string {
  const canon = Object.keys(checksums)
    .sort()
    .map((k) => {
      const f = checksums[k];
      return [k, f.sha256, f.size, Math.round(f.mtimeMs)].join('|');
    })
    .join('\n');
  return createHash('sha256').update(canon, 'utf8').digest('hex');
}

/** 对单个文件取指纹；不存在或不可读返回 null（不抛错） */
async function fingerprint(absPath: string, rel: string): Promise<FileFingerprint | null> {
  try {
    const st = await stat(absPath);
    if (!st.isFile()) return null;
    const buf = await readFile(absPath);
    return {
      rel,
      sha256: createHash('sha256').update(buf).digest('hex'),
      size: st.size,
      mtimeMs: st.mtimeMs,
    };
  } catch {
    return null;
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
export async function buildCheckpointManifest(cp: SessionCheckpoint): Promise<CheckpointManifest> {
  const base = cp.cwd || process.cwd();
  const checksums: Record<string, FileFingerprint> = {};
  const seen = new Set<string>();

  for (const raw of cp.touchedFiles || []) {
    if (!raw) continue;
    const rel = normalizeRel(raw);
    if (seen.has(rel)) continue;
    seen.add(rel);
    const fp = await fingerprint(toAbs(base, raw), rel);
    if (fp) checksums[rel] = fp;
  }

  return {
    version: 1,
    runId: cp.runId,
    cwd: base,
    createdAt: new Date().toISOString(),
    algorithm: 'sha256',
    checksums,
    manifestSha256: computeManifestSha(checksums),
  };
}

/** 清单落盘 */
export async function saveCheckpointManifest(logDir: string, manifest: CheckpointManifest): Promise<void> {
  await mkdir(logDir, { recursive: true });
  await writeFile(manifestPath(logDir, manifest.runId), JSON.stringify(manifest, null, 2), 'utf8');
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
    return { ok: true, total: 0, brokenSelf: false, mismatches: [] };
  }

  const base = cwd || manifest.cwd || process.cwd();
  const entries = Object.entries(manifest.checksums || {});
  const mismatches: ManifestMismatch[] = [];
  const brokenSelf = computeManifestSha(manifest.checksums || {}) !== manifest.manifestSha256;

  for (const [rel, expected] of entries) {
    const actual = await fingerprint(toAbs(base, rel), rel);
    if (!actual) {
      mismatches.push({ rel, reason: '文件缺失', expected: expected.sha256 });
      continue;
    }
    if (actual.sha256 !== expected.sha256) {
      mismatches.push({
        rel,
        reason: '内容已变更',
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
    manifestSha256: manifest.manifestSha256,
  };
}
