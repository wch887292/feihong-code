/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * P0-3 安全审计模块：静态代码扫描器
 *
 * 检测四类风险（category）：
 *   1. dangerous-function     危险函数：eval、new Function、child_process 任意命令执行、动态 require
 *   2. path-traversal         路径遍历：../ 穿越目录、path.join 拼接 ..、绝对路径字面量
 *   3. privilege-escalation   权限越权：绕过 approval-inbox 的直接写盘（绝对路径/未校验变量）
 *   4. hardcoded-secret       硬编码密钥：常见 ak、sk、token、password 赋值正则
 *
 * 每条发现输出结构化对象：文件、行号、等级(P0/P1/P2)、规则ID、证据片段、修复建议。
 * 提供 generateAuditReport 函数，输出 JSON 与 Markdown 双格式标准化审计报告。
 *
 * 匹配策略：逐行扫描、first-match-wins（一行命中一条规则即停），
 * 保证 writeFile('/abs') 归入权限越权而非路径遍历、path.join(..) 归入 JOIN 而非 DOTDOT。
 */

import { readFileSync, readdirSync, statSync } from 'fs';
import { dirname, join, resolve } from 'path';

// ──────────────────────────────────────────────────────────────────
// 类型定义
// ──────────────────────────────────────────────────────────────────

export type AuditSeverity = 'P0' | 'P1' | 'P2';

export type AuditCategory =
  | 'dangerous-function'
  | 'path-traversal'
  | 'privilege-escalation'
  | 'hardcoded-secret';

export type AuditRuleId =
  | 'DANGEROUS_EVAL'
  | 'DANGEROUS_FUNCTION'
  | 'DANGEROUS_CHILD_PROCESS'
  | 'DANGEROUS_DYNAMIC_REQUIRE'
  | 'ESCALATION_ABSOLUTE_WRITE'
  | 'ESCALATION_UNCHECKED_WRITE'
  | 'PATH_TRAVERSAL_JOIN'
  | 'PATH_TRAVERSAL_DOTDOT'
  | 'PATH_TRAVERSAL_ABSOLUTE'
  | 'SECRET_HARDCODED';

export interface AuditFinding {
  /** 规则 ID，如 DANGEROUS_EVAL */
  ruleId: AuditRuleId;
  /** 风险等级：P0 阻断 / P1 高危 / P2 中危 */
  severity: AuditSeverity;
  /** 风险分类 */
  category: AuditCategory;
  /** 源文件相对路径 */
  file: string;
  /** 命中行号（1 基） */
  line: number;
  /** 证据片段（截取命中行的关键部分，不含密钥明文） */
  evidence: string;
  /** 修复建议 */
  suggestion: string;
}

// ──────────────────────────────────────────────────────────────────
// 规则定义（顺序即优先级：first-match-wins）
// ──────────────────────────────────────────────────────────────────

interface RuleDef {
  ruleId: AuditRuleId;
  severity: AuditSeverity;
  category: AuditCategory;
  /** 正则匹配（针对单行文本） */
  pattern: RegExp;
  /** 修复建议 */
  suggestion: string;
}

const RULES: RuleDef[] = [
  {
    ruleId: 'DANGEROUS_EVAL',
    severity: 'P0',
    category: 'dangerous-function',
    pattern: /\beval\s*\(/,
    suggestion: '禁止使用 eval，改用 JSON.parse 或安全的表达式解析库；eval 可执行任意代码，是 RCE 高危入口。',
  },
  {
    ruleId: 'DANGEROUS_FUNCTION',
    severity: 'P0',
    category: 'dangerous-function',
    pattern: /new\s+Function\s*\(/,
    suggestion: '禁止使用 new Function 动态构造函数，等同于 eval；改用安全的回调或映射表。',
  },
  {
    ruleId: 'DANGEROUS_CHILD_PROCESS',
    severity: 'P0',
    category: 'dangerous-function',
    pattern: /(?:require\s*\(\s*['"][^'"]*child_process|from\s+['"][^'"]*child_process|child_process\s*\.\s*(?:exec|spawn|execFile)|\b(?:execSync|execFileSync|spawnSync)\s*\()/i,
    suggestion: '禁止直接调用 child_process 执行任意命令；必须经过审批收件箱（approval-inbox）校验后再执行。',
  },
  {
    ruleId: 'DANGEROUS_DYNAMIC_REQUIRE',
    severity: 'P1',
    category: 'dangerous-function',
    pattern: /require\s*\(\s*[a-zA-Z_$][a-zA-Z0-9_$.]*\s*\)/,
    suggestion: '禁止动态 require（传入变量而非字符串字面量），可能导致加载任意模块；改用静态导入或白名单校验。',
  },
  {
    ruleId: 'ESCALATION_ABSOLUTE_WRITE',
    severity: 'P0',
    category: 'privilege-escalation',
    pattern: /\b(?:write|append)(?:File|FileSync)\s*\(\s*['"](?:[A-Za-z]:[\\/]|\/)/i,
    suggestion: '检测到向绝对路径直接写盘，必须经过审批收件箱（approval-inbox）校验后再写入，禁止绕过审批落盘。',
  },
  {
    ruleId: 'ESCALATION_UNCHECKED_WRITE',
    severity: 'P0',
    category: 'privilege-escalation',
    pattern: /\b(?:write|append)(?:File|FileSync)\s*\(\s*[a-zA-Z_$]/,
    suggestion: '检测到向未校验变量路径直接写盘，必须先 path.resolve 规范化并校验在工作区内，且经过审批收件箱。',
  },
  {
    ruleId: 'PATH_TRAVERSAL_JOIN',
    severity: 'P1',
    category: 'path-traversal',
    pattern: /path\.join\s*\([^)]*\.\.[\\/]/,
    suggestion: 'path.join 拼接了 .. 路径段，必须用 path.resolve 规范化后校验结果是否越出工作区根目录。',
  },
  {
    ruleId: 'PATH_TRAVERSAL_DOTDOT',
    severity: 'P1',
    category: 'path-traversal',
    pattern: /['"][^'"]*\.\.[\\/][^'"]*['"]/,
    suggestion: '检测到 ../ 或 ..\\ 路径穿越，必须用 path.resolve 规范化后校验是否越出工作区根目录。',
  },
  {
    ruleId: 'PATH_TRAVERSAL_ABSOLUTE',
    severity: 'P2',
    category: 'path-traversal',
    pattern: /['"](?:[A-Za-z]:[\\/]|\/)[^'"]*['"]/,
    suggestion: '检测到绝对路径字面量，跨环境不可移植且有越权访问风险；改用相对路径或从受控配置解析。',
  },
  {
    ruleId: 'SECRET_HARDCODED',
    severity: 'P1',
    category: 'hardcoded-secret',
    pattern: /(?:^|[^a-zA-Z0-9_$])(?:AK|SK|apiKey|api[_-]?key|secretKey|secret[_-]?key|accessKey|access[_-]?key|apiToken|authToken|auth[_-]?token|token|password|passwd|pwd|secret)\s*[:=]\s*['"][^'"\s]{3,}['"]/i,
    suggestion: '检测到硬编码密钥/凭证，必须改用环境变量引用（如 ${FHC_XXX}），禁止将明文密钥写入源码。',
  },
];

// ──────────────────────────────────────────────────────────────────
// 扫描引擎
// ──────────────────────────────────────────────────────────────────

/** 需要跳过的目录（非源码或包含海量第三方代码） */
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'coverage',
  '.tmp-upstream',
  'android',
  'app-mobile',
]);

/** 可扫描的源码扩展名 */
const SOURCE_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.py', '.go', '.java', '.rs', '.vue', '.svelte',
]);

function isSourceFile(file: string): boolean {
  const dot = file.lastIndexOf('.');
  if (dot < 0) return false;
  return SOURCE_EXTS.has(file.toLowerCase().slice(dot));
}

function* walkFiles(rootDir: string): Generator<string> {
  let entries;
  try {
    entries = readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return; // 无权限或已消失的目录直接跳过
  }
  for (const entry of entries) {
    const fullPath = join(rootDir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      yield* walkFiles(fullPath);
    } else if (entry.isFile() && isSourceFile(entry.name)) {
      yield fullPath;
    }
  }
}

/** 从文本中提取证据片段，截断过长内容 */
function extractEvidence(line: string, maxLen = 120): string {
  const trimmed = line.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) + '…' : trimmed;
}

/** 对密钥证据做脱敏：保留引号内前 4 后 2 字符，中间以 **** 隐藏 */
function redactSecret(text: string): string {
  return text.replace(
    /(['"])([^'"]{4})[^'"]*([^'"]{2})\1/g,
    (_m, q: string, head: string, tail: string) => `${q}${head}****${tail}${q}`,
  );
}

/** 扫描单个文件，返回命中的发现列表（first-match-wins：每行最多一条） */
function scanFile(file: string, rootDir: string): AuditFinding[] {
  const findings: AuditFinding[] = [];
  let content: string;
  try {
    content = readFileSync(file, 'utf-8');
  } catch {
    return findings; // 无法读取的文件跳过
  }

  const lines = content.split(/\r?\n/);
  const relFile = file.startsWith(rootDir)
    ? file.slice(rootDir.length).replace(/^[\\/]/, '').replace(/\\/g, '/')
    : file;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // 纯注释行跳过非密钥规则（减少误报）；密钥可能泄在注释里，SECRET 规则仍检测
    const trimmed = line.trim();
    const isComment = trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*') || trimmed.startsWith('#');
    for (const rule of RULES) {
      if (isComment && rule.ruleId !== 'SECRET_HARDCODED') continue;
      if (rule.pattern.test(line)) {
        let evidence = extractEvidence(line);
        if (rule.ruleId === 'SECRET_HARDCODED') {
          evidence = redactSecret(evidence);
        }
        findings.push({
          ruleId: rule.ruleId,
          severity: rule.severity,
          category: rule.category,
          file: relFile,
          line: i + 1,
          evidence,
          suggestion: rule.suggestion,
        });
        break; // first-match-wins：一行只报一条，避免同线跨类重复
      }
    }
  }

  return findings;
}

/**
 * 执行安全审计扫描（P0-3 对外入口）。
 * @param targetPath 要扫描的目录（递归）或单文件路径
 * @returns 发现列表（按文件+行号排序）；路径不存在/不可读时返回空数组
 */
export function runCodeAudit(targetPath: string): AuditFinding[] {
  let abs: string;
  try {
    abs = resolve(targetPath);
  } catch {
    return [];
  }

  let stat;
  try {
    stat = statSync(abs);
  } catch {
    return []; // 路径不存在：返回空结果，不抛异常
  }

  let files: string[] = [];
  let rootDir = abs;
  if (stat.isDirectory()) {
    files = [...walkFiles(abs)];
  } else if (stat.isFile()) {
    files = [abs];
    rootDir = dirname(abs);
  } else {
    return [];
  }

  const allFindings: AuditFinding[] = [];
  for (const file of files) {
    allFindings.push(...scanFile(file, rootDir));
  }

  // 按文件+行号排序，让报告更易读
  allFindings.sort((a, b) => {
    if (a.file !== b.file) return a.file.localeCompare(b.file);
    return a.line - b.line;
  });

  return allFindings;
}

// ──────────────────────────────────────────────────────────────────
// 报告生成
// ──────────────────────────────────────────────────────────────────

const CATEGORY_LABELS: Record<AuditCategory, string> = {
  'dangerous-function': '危险函数',
  'path-traversal': '路径遍历',
  'privilege-escalation': '权限越权',
  'hardcoded-secret': '硬编码密钥',
};

function summarize(findings: AuditFinding[]): { totalFindings: number; P0: number; P1: number; P2: number } {
  return {
    totalFindings: findings.length,
    P0: findings.filter((f) => f.severity === 'P0').length,
    P1: findings.filter((f) => f.severity === 'P1').length,
    P2: findings.filter((f) => f.severity === 'P2').length,
  };
}

/** 生成 JSON 格式审计报告（含 generator 元信息与 summary 汇总） */
export function generateAuditReportJSON(findings: AuditFinding[]): string {
  return JSON.stringify(
    {
      generator: 'fhcode-code-audit',
      generatedAt: new Date().toISOString(),
      summary: summarize(findings),
      findings,
    },
    null,
    2,
  );
}

/** 生成 Markdown 格式审计报告（按分类分组，规则 ID 反引号标注） */
export function generateAuditReportMarkdown(findings: AuditFinding[]): string {
  const s = summarize(findings);
  const lines: string[] = [];
  lines.push('# 代码安全审计报告');
  lines.push('');
  lines.push(`**发现总数**：${s.totalFindings}（P0: ${s.P0} / P1: ${s.P1} / P2: ${s.P2}）`);
  lines.push('');

  if (findings.length === 0) {
    lines.push('未发现安全风险，审计通过。');
    return lines.join('\n');
  }

  const byCategory = new Map<AuditCategory, AuditFinding[]>();
  for (const f of findings) {
    const list = byCategory.get(f.category) ?? [];
    list.push(f);
    byCategory.set(f.category, list);
  }

  for (const [category, list] of byCategory) {
    lines.push(`## ${CATEGORY_LABELS[category]}`);
    lines.push('');
    for (const f of list) {
      lines.push(`- [\`${f.ruleId}\`] **${f.severity}** \`${f.file}:${f.line}\``);
      lines.push(`  - 证据：\`${f.evidence}\``);
      lines.push(`  - 建议：${f.suggestion}`);
    }
    lines.push('');
  }

  return lines.join('\n');
}

/**
 * 生成标准化审计报告，支持 JSON 与 Markdown 双格式。
 * @param findings 审计发现列表
 * @param format 输出格式：'json' 或 'markdown'
 */
export function generateAuditReport(findings: AuditFinding[], format: 'json' | 'markdown'): string {
  return format === 'json' ? generateAuditReportJSON(findings) : generateAuditReportMarkdown(findings);
}
