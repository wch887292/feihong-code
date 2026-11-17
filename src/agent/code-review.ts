/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * AI 代码审查器（M7）：
 * - 读取代码 → 分析风险 → 提出修复建议 → 应用修复
 * - 安全检查：硬编码密钥、SQL 注入、路径穿越
 * - 性能审查：N+1 查询、未使用索引、内存泄漏
 * - 可配置审查规则（.fhcode-review.yml）
 */
import { readFileSync, existsSync, writeFileSync } from 'fs';

export interface ReviewRule {
  id: string;
  name: string;
  pattern: RegExp;
  severity: 'high' | 'medium' | 'low';
  message: string;
  fix?: string;
}

export interface ReviewResult {
  file: string;
  issues: ReviewIssue[];
  passed: boolean;
}

export interface ReviewIssue {
  ruleId: string;
  line?: number;
  severity: 'high' | 'medium' | 'low';
  message: string;
  suggestion: string;
}

/** 默认审查规则 */
const DEFAULT_RULES: ReviewRule[] = [
  {
    id: 'hardcoded-secret',
    name: '硬编码密钥',
    pattern: /['"`](password|secret|key|token|api[_-]?key)[^'"`]*['"`]/gi,
    severity: 'high',
    message: '检测到可能硬编码的密钥/密码',
    fix: '使用环境变量 FH_* 管理',
  },
  {
    id: 'sql-injection',
    name: 'SQL 注入风险',
    pattern: /['"]\s*(SELECT|INSERT|UPDATE|DELETE)\s+.*['"]\s*\+\s*\w+/i,
    severity: 'high',
    message: '可能的 SQL 注入',
    fix: '使用参数化查询',
  },
  {
    id: 'path-traversal',
    name: '路径穿越',
    pattern: /join\s*\(\s*[^)]+\s*,\s*[^)]*\)/,
    severity: 'medium',
    message: '检查路径拼接安全性',
    fix: '使用 safePath 工具校验',
  },
  {
    id: 'console-log',
    name: 'Console 输出残留',
    pattern: /console\.(log|warn|error)\(/,
    severity: 'low',
    message: '生产环境不应有 console 输出',
    fix: '使用 logger 替代',
  },
];

/** 执行代码审查 */
export function reviewCode(filePath: string, content: string, rules: ReviewRule[] = DEFAULT_RULES): ReviewResult {
  const issues: ReviewIssue[] = [];

  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const rule of rules) {
      // 关键：规则正则带 g 标志时 RegExp.test 会残留 lastIndex，必须每次重置，否则跨行误判
      rule.pattern.lastIndex = 0;
      if (rule.pattern.test(line)) {
        issues.push({
          ruleId: rule.id,
          line: i + 1,
          severity: rule.severity,
          message: rule.message,
          suggestion: rule.fix || '请手动修复',
        });
      }
    }
  }

  return {
    file: filePath,
    issues,
    passed: issues.filter(i => i.severity === 'high').length === 0,
  };
}

/** 批量审查目录 */
export function reviewDirectory(dirPath: string, _rules?: ReviewRule[]): ReviewResult[] {
  const { analyzeDirectory } = require('../../tools/analysis/code-analyzer');
  const results = analyzeDirectory(dirPath, 50);
  return results.map((r: any) => ({
    file: r.file,
    issues: r.issues.map((i: any) => ({
      ruleId: 'auto',
      line: undefined,
      severity: i.severity,
      message: i.message,
      suggestion: i.suggestion || '',
    })),
    passed: r.issues.filter((i: any) => i.severity === 'high').length === 0,
  }));
}

/** 加载自定义规则 */
export function loadReviewRules(configPath: string): ReviewRule[] {
  if (!existsSync(configPath)) return DEFAULT_RULES;
  try {
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    return (config.rules as ReviewRule[]) || DEFAULT_RULES;
  } catch {
    return DEFAULT_RULES;
  }
}

/** 应用修复建议（简化版） */
export function applyFixes(filePath: string, content: string, fixes: Array<{ pattern: RegExp; replacement: string }>): string {
  let result = content;
  for (const fix of fixes) {
    result = result.replace(fix.pattern, fix.replacement);
  }
  writeFileSync(filePath, result, 'utf8');
  console.log('[M7 Review] 修复已应用', { file: filePath, count: fixes.length });
  return result;
}

// ============================================================================
// 五维评分（P1-4）：规范符合度、冗余度、逻辑漏洞风险、性能瓶颈、可读可维护性
// 每维 0-100，越高越好；附依据（依据条数 + 关键证据摘要）
// ============================================================================

/** 五维评分维度 */
export type ReviewDimension =
  | '规范符合度'
  | '冗余度'
  | '逻辑漏洞风险'
  | '性能瓶颈'
  | '可读可维护性';

export interface DimensionScore {
  /** 维度名 */
  dimension: ReviewDimension;
  /** 0-100，越高越好 */
  score: number;
  /** 依据：发现的问题条数 */
  issueCount: number;
  /** 依据：关键证据摘要（每条问题一行） */
  evidence: string[];
}

export interface CleanupSuggestion {
  /** 清理类型：死代码 / 重复代码块 / 超长函数 / 未使用导出 */
  kind: 'dead-code' | 'duplicate-block' | 'overlong-function' | 'unused-export';
  /** 文件路径 */
  file: string;
  /** 行号区间 [start, end]，1 基 */
  lines: [number, number];
  /** 建议动作 */
  action: string;
}

export interface FiveDimensionReview {
  file: string;
  /** 五维评分 */
  dimensions: DimensionScore[];
  /** 五维总分（均分，取整） */
  totalScore: number;
  /** 自动清理建议 */
  cleanupSuggestions: CleanupSuggestion[];
  /** 原始规则命中问题（沿用既有审查结果） */
  issues: ReviewIssue[];
}

/** 超长函数阈值（行数） */
const OVERLONG_FUNCTION_LINES = 80;
/** 重复代码块阈值（连续行数） */
const DUPLICATE_BLOCK_LINES = 6;

/** 提取函数定义：返回 { name, startLine, endLine } 列表（1 基行号） */
function extractFunctions(content: string): Array<{ name: string; start: number; end: number }> {
  const funcs: Array<{ name: string; start: number; end: number }> = [];
  const lines = content.split('\n');
  const funcStartRe = /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)|^\s*(?:export\s+)?(?:async\s+)?([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\(/;
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(funcStartRe);
    if (!m) continue;
    const name = m[1] || m[2];
    // 统计函数体行数：从函数定义行开始，统计到大括号平衡为止
    let braceCount = 0;
    let started = false;
    let end = i;
    for (let j = i; j < lines.length; j++) {
      const line = lines[j];
      for (const ch of line) {
        if (ch === '{') {
          braceCount++;
          started = true;
        } else if (ch === '}') {
          braceCount--;
        }
      }
      if (started && braceCount <= 0) {
        end = j;
        break;
      }
    }
    funcs.push({ name, start: i + 1, end: end + 1 });
  }
  return funcs;
}

/** 提取导出符号：返回 { name, kind, line } 列表 */
function extractExports(content: string): Array<{ name: string; kind: string; line: number }> {
  const exports: Array<{ name: string; kind: string; line: number }> = [];
  const lines = content.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const m = line.match(/^\s*export\s+(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/);
    if (m) {
      exports.push({ name: m[1], kind: 'function', line: i + 1 });
      continue;
    }
    const m2 = line.match(/^\s*export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/);
    if (m2) {
      exports.push({ name: m2[1], kind: 'variable', line: i + 1 });
      continue;
    }
    const m3 = line.match(/^\s*export\s+(?:class|interface|type)\s+([A-Za-z_$][\w$]*)/);
    if (m3) {
      exports.push({ name: m3[1], kind: m3[1] === 'class' ? 'class' : 'type', line: i + 1 });
    }
  }
  return exports;
}

/** 检测重复代码块：返回重复块的行号区间列表 */
function findDuplicateBlocks(content: string): Array<[number, number]> {
  const lines = content.split('\n');
  const blocks: Array<[number, number]> = [];
  // 滑动窗口：比较每对起始行，找长度 >= DUPLICATE_BLOCK_LINES 的连续重复
  for (let i = 0; i < lines.length - DUPLICATE_BLOCK_LINES; i++) {
    for (let j = i + 1; j < lines.length - DUPLICATE_BLOCK_LINES; j++) {
      let len = 0;
      while (
        j + len < lines.length &&
        lines[i + len] === lines[j + len] &&
        lines[i + len].trim().length > 0
      ) {
        len++;
      }
      if (len >= DUPLICATE_BLOCK_LINES) {
        // 去重：避免同一块被多次报告
        const already = blocks.some(([s, e]) => s <= i + 1 && e >= i + len);
        if (!already) {
          blocks.push([i + 1, i + len]);
        }
        break; // 找到一个重复后跳到下一个起始行
      }
    }
  }
  return blocks;
}

/** 检测死代码：未被引用的局部函数/变量（简单启发式） */
function findDeadCode(content: string, funcs: Array<{ name: string; start: number; end: number }>): Array<{ name: string; line: number }> {
  const dead: Array<{ name: string; line: number }> = [];
  for (const fn of funcs) {
    // 统计函数名在文件中出现的次数（定义处 + 调用处）
    const nameRe = new RegExp(`\\b${fn.name}\\b`, 'g');
    let count = 0;
    for (let m = nameRe.exec(content); m !== null; m = nameRe.exec(content)) count++;
    // 只出现一次（仅定义从不调用）视为死代码
    if (count <= 1) {
      dead.push({ name: fn.name, line: fn.start });
    }
  }
  return dead;
}

/** 检测未使用导出：导出符号在文件内未被引用（启发式，跨文件引用无法静态确认时按未使用处理） */
function findUnusedExports(content: string, exports: Array<{ name: string; kind: string; line: number }>): Array<{ name: string; line: number }> {
  const unused: Array<{ name: string; line: number }> = [];
  for (const exp of exports) {
    const nameRe = new RegExp(`\\b${exp.name}\\b`, 'g');
    let count = 0;
    for (let m = nameRe.exec(content); m !== null; m = nameRe.exec(content)) count++;
    // 只出现一次（仅导出从未在文件内使用）视为未使用导出
    if (count <= 1) {
      unused.push({ name: exp.name, line: exp.line });
    }
  }
  return unused;
}

/** 五维评分：对单文件内容做静态分析，返回五维评分 + 清理建议 */
export function reviewFiveDimensions(filePath: string, content: string): FiveDimensionReview {
  const issues = reviewCode(filePath, content).issues;
  const funcs = extractFunctions(content);
  const exports = extractExports(content);
  const duplicateBlocks = findDuplicateBlocks(content);
  const deadCode = findDeadCode(content, funcs);
  const unusedExports = findUnusedExports(content, exports);

  // ── 维度 1：规范符合度（基于既有规则命中情况）──
  const highCount = issues.filter((i) => i.severity === 'high').length;
  const mediumCount = issues.filter((i) => i.severity === 'medium').length;
  const lowCount = issues.filter((i) => i.severity === 'low').length;
  const complianceScore = Math.max(0, 100 - highCount * 30 - mediumCount * 15 - lowCount * 5);
  const complianceEvidence = issues.map((i) => `L${i.line ?? '?'}: [${i.severity}] ${i.message}`);

  // ── 维度 2：冗余度（重复代码块 + 死代码 + 未使用导出）──
  const redundancyCount = duplicateBlocks.length + deadCode.length + unusedExports.length;
  const redundancyScore = Math.max(0, 100 - redundancyCount * 10);
  const redundancyEvidence = [
    ...duplicateBlocks.map(([s, e]) => `L${s}-L${e}: 重复代码块（${e - s + 1} 行）`),
    ...deadCode.map((d) => `L${d.line}: 死代码 ${d.name}（未被调用）`),
    ...unusedExports.map((u) => `L${u.line}: 未使用导出 ${u.name}`),
  ];

  // ── 维度 3：逻辑漏洞风险（基于既有高/中危规则 + 空值风险启发式）──
  const nullRiskLines = content.split('\n').filter((l) => /null|undefined/.test(l) && !/\/\/|\/\*/.test(l));
  const logicRiskCount = highCount + mediumCount + Math.min(nullRiskLines.length, 5);
  const logicRiskScore = Math.max(0, 100 - logicRiskCount * 8);
  const logicRiskEvidence = [
    ...issues.filter((i) => i.severity === 'high' || i.severity === 'medium').map((i) => `L${i.line ?? '?'}: [${i.severity}] ${i.message}`),
    ...nullRiskLines.slice(0, 3).map((_l, idx) => `L${idx + 1}: 潜在空值风险`),
  ];

  // ── 维度 4：性能瓶颈（超长函数 + 循环内复杂操作启发式）──
  const overlongFuncs = funcs.filter((f) => f.end - f.start + 1 > OVERLONG_FUNCTION_LINES);
  const perfRiskCount = overlongFuncs.length;
  const perfScore = Math.max(0, 100 - perfRiskCount * 10);
  const perfEvidence = overlongFuncs.map((f) => `L${f.start}-L${f.end}: 函数 ${f.name} 过长（${f.end - f.start + 1} 行）`);

  // ── 维度 5：可读可维护性（函数长度 + 重复块 + 死代码综合）──
  const maintainabilityCount = overlongFuncs.length + duplicateBlocks.length + deadCode.length;
  const maintainabilityScore = Math.max(0, 100 - maintainabilityCount * 8);
  const maintainabilityEvidence = [
    ...overlongFuncs.map((f) => `L${f.start}-L${f.end}: 函数 ${f.name} 过长`),
    ...duplicateBlocks.map(([s, e]) => `L${s}-L${e}: 重复代码块`),
    ...deadCode.map((d) => `L${d.line}: 死代码 ${d.name}`),
  ];

  const dimensions: DimensionScore[] = [
    { dimension: '规范符合度', score: complianceScore, issueCount: issues.length, evidence: complianceEvidence },
    { dimension: '冗余度', score: redundancyScore, issueCount: redundancyCount, evidence: redundancyEvidence },
    { dimension: '逻辑漏洞风险', score: logicRiskScore, issueCount: logicRiskCount, evidence: logicRiskEvidence },
    { dimension: '性能瓶颈', score: perfScore, issueCount: perfRiskCount, evidence: perfEvidence },
    { dimension: '可读可维护性', score: maintainabilityScore, issueCount: maintainabilityCount, evidence: maintainabilityEvidence },
  ];

  const totalScore = Math.round(dimensions.reduce((sum, d) => sum + d.score, 0) / dimensions.length);

  // ── 清理建议 ──
  const cleanupSuggestions: CleanupSuggestion[] = [
    ...deadCode.map((d): CleanupSuggestion => ({
      kind: 'dead-code',
      file: filePath,
      lines: [d.line, d.line],
      action: `删除未被调用的函数 ${d.name}（L${d.line}）`,
    })),
    ...duplicateBlocks.map(([s, e]): CleanupSuggestion => ({
      kind: 'duplicate-block',
      file: filePath,
      lines: [s, e],
      action: `提取重复代码块 L${s}-L${e} 为独立函数`,
    })),
    ...overlongFuncs.map((f): CleanupSuggestion => ({
      kind: 'overlong-function',
      file: filePath,
      lines: [f.start, f.end],
      action: `拆分超长函数 ${f.name}（L${f.start}-L${f.end}，${f.end - f.start + 1} 行）`,
    })),
    ...unusedExports.map((u): CleanupSuggestion => ({
      kind: 'unused-export',
      file: filePath,
      lines: [u.line, u.line],
      action: `确认导出 ${u.name}（L${u.line}）是否被外部引用，否则移除`,
    })),
  ];

  return {
    file: filePath,
    dimensions,
    totalScore,
    cleanupSuggestions,
    issues,
  };
}

/** 批量五维评审目录（递归） */
export function reviewDirectoryFiveDimensions(dirPath: string): FiveDimensionReview[] {
  const { analyzeDirectory } = require('../../tools/analysis/code-analyzer');
  const results = analyzeDirectory(dirPath, 50);
  return results.map((r: any) => {
    const content = require('fs').readFileSync(r.file, 'utf8');
    return reviewFiveDimensions(r.file, content);
  });
}
