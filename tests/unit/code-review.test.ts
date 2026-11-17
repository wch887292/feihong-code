/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * P1-4 自动化 Code Review 单元测试：
 * 五维评分（规范符合度/冗余度/逻辑漏洞风险/性能瓶颈/可读可维护性）
 * + 自动清理建议 + quality-gate 阈值联动（默认 70，可参数覆盖）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewFiveDimensions } from '../../src/agent/code-review';
import { QualityGate } from '../../src/agent/quality-gate';

/** 干净样例：简单导出函数，无任何风险点 */
const CLEAN_CODE = [
  'export function add(a: number, b: number): number {',
  '  return a + b;',
  '}',
].join('\n');

/** 问题样例：动态 require + eval + 90 行填充的超长函数 */
function buildBadCode(): string {
  const lines: string[] = [];
  lines.push('export function messy(input: string): string {');
  lines.push('  const cfg = require(input);');
  lines.push('  eval(input);');
  for (let i = 0; i < 90; i++) {
    lines.push(`  const v${i} = ${i};`);
  }
  lines.push('  return String(cfg) + input;');
  lines.push('}');
  return lines.join('\n');
}

/** 关闭重量级检查，聚焦五维评分联动本身 */
function makeGate(threshold?: number): QualityGate {
  return new QualityGate({
    enableTypeCheck: false,
    enableSymbolCheck: false,
    requireTests: false,
    ...(threshold === undefined ? {} : { reviewScoreThreshold: threshold }),
  });
}

function fiveDimCheck(result: { checks: Array<{ name: string; passed: boolean; value: string; threshold: string }> }) {
  const check = result.checks.find((c) => c.name === '五维评分');
  assert.ok(check, '门禁结果应包含「五维评分」检查项');
  return check!;
}

test('五维评分：返回五个维度，每维 0-100 且附依据', () => {
  const review = reviewFiveDimensions('clean.ts', CLEAN_CODE);
  assert.equal(review.dimensions.length, 5, '应有五个维度');
  const names = review.dimensions.map((d) => d.dimension);
  assert.deepEqual(
    names.sort(),
    ['可读可维护性', '规范符合度', '性能瓶颈', '逻辑漏洞风险', '冗余度'].sort(),
    '五维名称应齐全',
  );
  for (const d of review.dimensions) {
    assert.ok(d.score >= 0 && d.score <= 100, `${d.dimension} 得分应在 0-100，实际 ${d.score}`);
    assert.ok(Array.isArray(d.evidence), `${d.dimension} 应附依据数组`);
  }
  assert.ok(Number.isInteger(review.totalScore), '总分应为整数');
  assert.ok(review.totalScore >= 0 && review.totalScore <= 100, '总分应在 0-100');
});

test('五维评分：问题代码总分不高于干净代码，且产生结构化清理建议', () => {
  const good = reviewFiveDimensions('good.ts', CLEAN_CODE);
  const bad = reviewFiveDimensions('bad.ts', buildBadCode());
  assert.ok(
    bad.totalScore <= good.totalScore,
    `问题代码总分 ${bad.totalScore} 不应高于干净代码 ${good.totalScore}`,
  );

  const kinds = new Set(bad.cleanupSuggestions.map((s) => s.kind));
  assert.ok(kinds.has('overlong-function'), '超长函数应被检出并给出清理建议');
  assert.ok(kinds.has('dead-code') || kinds.has('duplicate-block') || kinds.has('unused-export'),
    '清理建议应至少覆盖一类自动检出项');
  for (const s of bad.cleanupSuggestions) {
    assert.ok(s.file.length > 0, '清理建议应含文件');
    assert.ok(Array.isArray(s.lines) && s.lines.length === 2, '清理建议应含 [start, end] 行号区间');
    assert.ok(s.action.length > 0, '清理建议应含建议动作');
  }
});

test('quality-gate 联动：五维评分作为门禁检查项，阈值可由参数覆盖', () => {
  const badCode = buildBadCode();

  // 阈值 0：任何得分都通过
  const lenient = makeGate(0).gateFile('bad.ts', badCode);
  const lenientCheck = fiveDimCheck(lenient);
  assert.equal(lenientCheck.passed, true, '阈值为 0 时五维评分必然通过');
  assert.ok(lenient.review, 'GateResult 应附五维评审明细');
  assert.ok(lenientCheck.value.includes('总分'), '检查项应展示总分');

  // 阈值 = 总分 + 1：必然拦截（确定性断言，不依赖具体分数）
  const total = lenient.review!.totalScore;
  const strict = makeGate(total + 1).gateFile('bad.ts', badCode);
  const strictCheck = fiveDimCheck(strict);
  assert.equal(strictCheck.passed, false, `总分 ${total} 低于阈值 ${total + 1} 时应不通过`);
  assert.equal(strictCheck.threshold, `≥${total + 1}`, '检查项应展示生效阈值');
});

test('quality-gate 联动：默认阈值 70 下干净代码通过、分数优于问题代码', () => {
  const gate = makeGate();
  const cleanResult = gate.gateFile('clean.ts', CLEAN_CODE);
  const cleanCheck = fiveDimCheck(cleanResult);
  assert.ok(cleanResult.review, '应附五维评审明细');
  assert.equal(cleanCheck.passed, cleanResult.review!.totalScore >= 70, '通过与否应与默认阈值 70 一致');

  const badReview = reviewFiveDimensions('bad.ts', buildBadCode());
  assert.ok(badReview.totalScore <= cleanResult.review!.totalScore, '问题代码总分不应高于干净代码');
});
