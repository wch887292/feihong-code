/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * P0-2 目录差异校验模块：目录扫描、文件对比、差异校验。
 *
 * 用途：
 *  - 桌面操作（删除/覆盖/移动）前后做差异摘要，支撑三段式守卫的复核阶段
 *  - 输出新增、删除、修改清单与逐文件 hash 对比，供操作报告引用
 *
 * 设计要点：
 *  - 只比较文件（递归子目录，跳过 defaultIgnorePatterns 命中的目录名）
 *  - 以文件内容 sha256 为准判断「修改」，不受 mtime 干扰
 *  - 输出结构化 DiffResult 与人类可读 summary，便于序列化进报告与 event-log
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { createHash } from 'crypto';
import { join, relative, sep } from 'path';

/** 默认忽略的目录/文件名（子目录整树跳过） */
export const defaultIgnorePatterns: string[] = ['node_modules', '.git', '.svn', 'dist', '.cache'];

/** 单个文件的指纹 */
export interface FileFingerprint {
  /** 绝对路径 */
  path: string;
  /** 相对扫描根目录的路径（正斜杠） */
  relPath: string;
  /** 文件大小（字节） */
  size: number;
  /** 内容 sha256（64 位 hex） */
  hash: string;
}

/** 目录扫描结果 */
export interface DirScan {
  root: string;
  files: FileFingerprint[];
  totalFiles: number;
  scannedAt: string;
}

/** 单条修改差异 */
export interface DiffModifiedItem {
  path: string;
  relPath: string;
  beforeHash: string;
  afterHash: string;
  beforeSize: number;
  afterSize: number;
}

/** 目录差异结果 */
export interface DiffResult {
  /** 两目录是否完全一致 */
  equal: boolean;
  /** after 有而 before 没有的文件 */
  added: FileFingerprint[];
  /** before 有而 after 没有的文件 */
  removed: FileFingerprint[];
  /** 两边都有但内容不同的文件 */
  modified: DiffModifiedItem[];
  /** 人类可读差异摘要（含「新增」「删除」「修改」字样） */
  summary: string;
  beforeRoot: string;
  afterRoot: string;
  scannedAt: string;
}

/** 计算单个文件内容 sha256；文件不存在返回空字符串 */
export function fileHashOf(filePath: string): string {
  if (!existsSync(filePath)) return '';
  try {
    const buf = readFileSync(filePath);
    return createHash('sha256').update(buf).digest('hex');
  } catch {
    return '';
  }
}

/** 路径任意段是否命中忽略规则 */
function isIgnored(relPath: string): boolean {
  const segs = relPath.split('/');
  return segs.some((s) => defaultIgnorePatterns.includes(s));
}

/**
 * 递归扫描目录下所有文件，生成指纹清单。
 * 目录不存在时返回空清单（不抛错，由调用方决定如何处理）。
 */
export function scanDirectory(root: string): DirScan {
  const files: FileFingerprint[] = [];

  const walk = (dir: string): void => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return; // 不可读目录跳过
    }
    for (const entry of entries) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (defaultIgnorePatterns.includes(entry.name)) continue;
        walk(full);
      } else if (entry.isFile()) {
        const rel = relative(root, full).split(sep).join('/');
        if (isIgnored(rel)) continue;
        let size = 0;
        try {
          size = statSync(full).size;
        } catch {
          size = 0;
        }
        files.push({ path: full, relPath: rel, size, hash: fileHashOf(full) });
      }
    }
  };

  if (existsSync(root)) {
    try {
      if (statSync(root).isDirectory()) walk(root);
    } catch {
      // 根目录不可访问时返回空清单
    }
  }

  return {
    root,
    files,
    totalFiles: files.length,
    scannedAt: new Date().toISOString(),
  };
}

/**
 * 对比两个目录，输出差异摘要。
 *
 * 接收两个目录路径，内部各自完成扫描后按相对路径对比：
 *  - 仅在 after 出现 → added
 *  - 仅在 before 出现 → removed
 *  - 同时出现但 hash 不同 → modified
 */
export function diffDirectories(beforePath: string, afterPath: string): DiffResult {
  const before = scanDirectory(beforePath);
  const after = scanDirectory(afterPath);
  const beforeMap = new Map(before.files.map((f) => [f.relPath, f]));
  const afterMap = new Map(after.files.map((f) => [f.relPath, f]));

  const added: FileFingerprint[] = [];
  const removed: FileFingerprint[] = [];
  const modified: DiffModifiedItem[] = [];

  const allKeys = new Set<string>([...beforeMap.keys(), ...afterMap.keys()]);
  for (const key of allKeys) {
    const b = beforeMap.get(key);
    const a = afterMap.get(key);
    if (b && !a) {
      removed.push(b);
    } else if (!b && a) {
      added.push(a);
    } else if (b && a) {
      if (b.hash !== a.hash) {
        modified.push({
          path: a.path,
          relPath: key,
          beforeHash: b.hash,
          afterHash: a.hash,
          beforeSize: b.size,
          afterSize: a.size,
        });
      }
    }
  }

  const byRel = (x: { relPath: string }, y: { relPath: string }): number =>
    x.relPath.localeCompare(y.relPath);
  added.sort(byRel);
  removed.sort(byRel);
  modified.sort(byRel);

  const equal = added.length === 0 && removed.length === 0 && modified.length === 0;
  const summary =
    `目录差异摘要：新增 ${added.length} 个，删除 ${removed.length} 个，修改 ${modified.length} 个` +
    (equal ? '（两目录一致）' : '');

  return {
    equal,
    added,
    removed,
    modified,
    summary,
    beforeRoot: before.root,
    afterRoot: after.root,
    scannedAt: new Date().toISOString(),
  };
}

/**
 * 便捷方法：对两个目录路径做差异对比（diffDirectories 的别名，供复核阶段使用）。
 */
export function diffPath(beforePath: string, afterPath: string): DiffResult {
  return diffDirectories(beforePath, afterPath);
}

/**
 * 校验差异结果：确认没有非预期的删除或修改（供守卫复核使用）。
 * 返回校验结论与风险点列表。
 */
export function validateDiff(
  result: DiffResult,
  opts: { allowRemoved?: boolean; allowModified?: boolean } = {},
): { ok: boolean; riskPoints: string[] } {
  const riskPoints: string[] = [];
  if (result.removed.length > 0 && !opts.allowRemoved) {
    riskPoints.push(`存在 ${result.removed.length} 个被删除文件，可能非预期`);
  }
  if (result.modified.length > 0 && !opts.allowModified) {
    riskPoints.push(`存在 ${result.modified.length} 个被修改文件，需人工复核内容`);
  }
  return { ok: riskPoints.length === 0, riskPoints };
}
