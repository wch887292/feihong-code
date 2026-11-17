/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * 静态代码安全审计扫描器单元测试（P0-3）：
 * 构造含四类风险的样例代码，断言每条规则命中，并验证报告生成与目录递归。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCodeAudit, generateAuditReport } from '../../src/security/code-audit';

function tmpWorkspace(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'fh-audit-test-'));
  for (const [rel, content] of Object.entries(files)) {
    const target = join(dir, rel);
    mkdirSync(join(target, '..'), { recursive: true });
    writeFileSync(target, content, 'utf8');
  }
  return dir;
}

test('危险函数：eval / new Function / child_process / 动态 require 全部命中', () => {
  const dir = tmpWorkspace({
    'dangerous.js': [
      "eval('1+1');",
      'const fn = new Function("return 1");',
      "const { exec } = require('child_process');",
      "const mod = require(userInput);",
    ].join('\n'),
  });
  try {
    const findings = runCodeAudit(dir);
    const rules = new Set(findings.map((f) => f.ruleId));
    assert.ok(rules.has('DANGEROUS_EVAL'), '应命中 eval 规则');
    assert.ok(rules.has('DANGEROUS_FUNCTION'), '应命中 new Function 规则');
    assert.ok(rules.has('DANGEROUS_CHILD_PROCESS'), '应命中 child_process 规则');
    assert.ok(rules.has('DANGEROUS_DYNAMIC_REQUIRE'), '应命中动态 require 规则');
    for (const f of findings) {
      assert.equal(f.category, 'dangerous-function');
      assert.ok(f.line >= 1, '应记录行号');
      assert.ok(f.evidence.length > 0, '应记录证据片段');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('路径遍历：../ 穿越与未校验的 path.join 拼接绝对路径命中', () => {
  const dir = tmpWorkspace({
    'traversal.js': [
      "const p = '../etc/passwd';",
      "const q = path.join(base, '../../secret.txt');",
      "const r = '/absolute/path/file.txt';",
    ].join('\n'),
  });
  try {
    const findings = runCodeAudit(dir);
    const rules = new Set(findings.map((f) => f.ruleId));
    assert.ok(rules.has('PATH_TRAVERSAL_DOTDOT'), '应命中 ../ 穿越规则');
    assert.ok(rules.has('PATH_TRAVERSAL_JOIN'), '应命中 path.join 拼接规则');
    assert.ok(rules.has('PATH_TRAVERSAL_ABSOLUTE'), '应命中绝对路径写入规则');
    for (const f of findings) {
      assert.equal(f.category, 'path-traversal');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('权限越权：绕过审批直接写盘、越出工作区写入命中', () => {
  const dir = tmpWorkspace({
    'escalation.js': [
      "await fs.writeFile('/etc/cron.d/bad', data);",
      "await fs.writeFile(userPath, data);",
    ].join('\n'),
  });
  try {
    const findings = runCodeAudit(dir);
    const rules = new Set(findings.map((f) => f.ruleId));
    assert.ok(rules.has('ESCALATION_ABSOLUTE_WRITE'), '应命中绝对路径写盘规则');
    assert.ok(rules.has('ESCALATION_UNCHECKED_WRITE'), '应命中未校验写盘规则');
    for (const f of findings) {
      assert.equal(f.category, 'privilege-escalation');
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('硬编码密钥：ak / sk / token / password 赋值正则命中', () => {
  const dir = tmpWorkspace({
    'secrets.js': [
      "const AK = 'LTAI5tAbCdEfGhIjKlMnOp';",
      "const SK = 'abcdef1234567890abcdef1234567890';",
      "const apiToken = 'sk-proj-xxxxxxxxxxxxxxxxxxxx';",
      "const password = 'P@ssw0rd123';",
    ].join('\n'),
  });
  try {
    const findings = runCodeAudit(dir);
    assert.equal(findings.length, 4, '四条密钥赋值应各命中一次');
    for (const f of findings) {
      assert.equal(f.category, 'hardcoded-secret');
      assert.equal(f.severity, 'P1', '硬编码密钥定为 P1');
      assert.ok(f.evidence.length > 0, '应记录证据片段');
      assert.ok(f.suggestion.length > 0, '应给出修复建议');
    }
    const lineNums = findings.map((f) => f.line).sort((a, b) => a - b);
    assert.deepEqual(lineNums, [1, 2, 3, 4], '四条应分别对应四行');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('目录递归：多文件全部被扫描', () => {
  const dir = tmpWorkspace({
    'a.js': "eval('x');",
    'sub/b.js': "const password = 'secret';",
  });
  try {
    const findings = runCodeAudit(dir);
    assert.equal(findings.length, 2, '两个文件各一条发现');
    const files = new Set(findings.map((f) => f.file));
    assert.ok(files.size === 2, '应覆盖两个不同文件');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('干净代码：无漏洞时返回空数组', () => {
  const dir = tmpWorkspace({
    'clean.ts': [
      "export function add(a: number, b: number): number {",
      '  return a + b;',
      '}',
    ].join('\n'),
  });
  try {
    const findings = runCodeAudit(dir);
    assert.equal(findings.length, 0, '干净代码不应产生发现');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('generateAuditReport：输出 JSON 与 Markdown 双格式', () => {
  const dir = tmpWorkspace({
    'bad.js': "eval('x');\nconst password = 'pwd';\n",
  });
  try {
    const findings = runCodeAudit(dir);
    const json = generateAuditReport(findings, 'json');
    const md = generateAuditReport(findings, 'markdown');

    assert.ok(json.startsWith('{'), 'JSON 报告应为对象');
    assert.ok(json.includes('dangerous-function'), 'JSON 应含分类');
    assert.ok(json.includes('code-audit'), 'JSON 应含元信息');

    assert.ok(md.includes('# 代码安全审计报告'), 'Markdown 应含标题');
    assert.ok(md.includes('危险函数'), 'Markdown 应含分类中文名');
    assert.ok(md.includes('`DANGEROUS_EVAL`'), 'Markdown 应含规则 ID');
    assert.ok(md.includes('P1'), 'Markdown 应含等级');

    const parsed = JSON.parse(json);
    assert.equal(parsed.summary.totalFindings, 2, 'JSON 汇总数应为 2');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('单文件扫描：传入文件路径直接扫描', () => {
  const dir = tmpWorkspace({
    'single.js': "eval('x');",
  });
  try {
    const findings = runCodeAudit(join(dir, 'single.js'));
    assert.equal(findings.length, 1, '单文件应扫描出一条');
    assert.equal(findings[0].ruleId, 'DANGEROUS_EVAL');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('不存在的路径返回空结果且不抛异常', () => {
  const findings = runCodeAudit('/nonexistent/path/xyz');
  assert.equal(findings.length, 0, '不存在路径应返回空数组');
});
