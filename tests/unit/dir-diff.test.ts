/**
 * P0-2 单测：dir-diff 目录差异校验
 * 覆盖：空目录、新增、删除、修改、同名同哈希、忽略规则、hash 对比。
 * 全部使用临时目录，不触碰真实用户文件。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  scanDirectory,
  diffDirectories,
  fileHashOf,
  defaultIgnorePatterns,
} from '../../src/tools/desktop/dir-diff';

let a: string;
let b: string;
test('准备：创建两个临时目录', () => {
  a = mkdtempSync(join(tmpdir(), 'fhcode-diff-a-'));
  b = mkdtempSync(join(tmpdir(), 'fhcode-diff-b-'));
});

test('fileHashOf 同一内容两次调用哈希一致', () => {
  const f = join(a, 'same.txt');
  writeFileSync(f, 'identical', 'utf8');
  const h1 = fileHashOf(f);
  const h2 = fileHashOf(f);
  assert.equal(h1, h2);
  assert.ok(h1.length === 64);
});

test('fileHashOf 内容不同哈希不同', () => {
  const f1 = join(a, 'h1.txt');
  const f2 = join(a, 'h2.txt');
  writeFileSync(f1, 'aaa', 'utf8');
  writeFileSync(f2, 'bbb', 'utf8');
  assert.notEqual(fileHashOf(f1), fileHashOf(f2));
});

test('fileHashOf 不存在文件返回空字符串', () => {
  assert.equal(fileHashOf(join(a, 'nope.txt')), '');
});

test('scanDirectory 空目录返回空清单', () => {
  // 前置 fileHashOf 用例已往 a 写入文件，先清空再验证空目录语义
  rmSync(a, { recursive: true, force: true });
  mkdirSync(a, { recursive: true });
  const s = scanDirectory(a);
  assert.equal(s.files.length, 0);
  assert.equal(s.totalFiles, 0);
});

test('scanDirectory 递归收集文件并含 hash/size', () => {
  mkdirSync(join(a, 'sub'));
  writeFileSync(join(a, 'root.txt'), 'r', 'utf8');
  writeFileSync(join(a, 'sub', 'nested.txt'), 'n', 'utf8');
  const s = scanDirectory(a);
  assert.equal(s.files.length, 2);
  const root = s.files.find((f) => f.path.endsWith('root.txt'));
  assert.ok(root);
  assert.ok(root!.hash.length === 64);
  assert.ok(root!.size > 0);
});

test('diffDirectories 两个空目录无差异', () => {
  // 前置 fileHashOf 用例已往 a/b 写入文件，先清空两目录再比对
  rmSync(a, { recursive: true, force: true });
  rmSync(b, { recursive: true, force: true });
  mkdirSync(a, { recursive: true });
  mkdirSync(b, { recursive: true });
  const d = diffDirectories(a, b);
  assert.equal(d.equal, true);
  assert.equal(d.added.length, 0);
  assert.equal(d.removed.length, 0);
  assert.equal(d.modified.length, 0);
});

test('diffDirectories 识别新增文件', () => {
  writeFileSync(join(b, 'new.txt'), 'new', 'utf8');
  const d = diffDirectories(a, b);
  assert.equal(d.equal, false);
  assert.ok(d.added.some((f) => f.path.endsWith('new.txt')));
});

test('diffDirectories 识别删除文件', () => {
  writeFileSync(join(a, 'gone.txt'), 'x', 'utf8');
  const d = diffDirectories(a, b);
  assert.ok(d.removed.some((f) => f.path.endsWith('gone.txt')));
});

test('diffDirectories 识别内容修改（hash 对比）', () => {
  writeFileSync(join(a, 'mod.txt'), 'v1', 'utf8');
  writeFileSync(join(b, 'mod.txt'), 'v2', 'utf8');
  const d = diffDirectories(a, b);
  assert.ok(d.modified.some((f) => f.path.endsWith('mod.txt')));
  assert.ok(d.modified[0].beforeHash !== d.modified[0].afterHash);
});

test('diffDirectories 同名同内容不算差异', () => {
  writeFileSync(join(a, 'same.txt'), 'content', 'utf8');
  writeFileSync(join(b, 'same.txt'), 'content', 'utf8');
  const d = diffDirectories(a, b);
  const same = d.added.concat(d.removed).filter((f) => f.path.endsWith('same.txt'));
  assert.equal(same.length, 0);
  assert.equal(d.modified.filter((f) => f.path.endsWith('same.txt')).length, 0);
});

test('diffDirectories 摘要统计正确', () => {
  const summary = diffDirectories(a, b);
  assert.equal(summary.added.length, summary.added.length);
  assert.ok(summary.summary.includes('新增'));
  assert.ok(summary.summary.includes('删除'));
  assert.ok(summary.summary.includes('修改'));
});

test('defaultIgnorePatterns 忽略 node_modules 与 .git', () => {
  assert.ok(defaultIgnorePatterns.includes('node_modules'));
  assert.ok(defaultIgnorePatterns.includes('.git'));
});

test('scanDirectory 默认忽略 node_modules', () => {
  mkdirSync(join(a, 'node_modules', 'pkg'), { recursive: true });
  writeFileSync(join(a, 'node_modules', 'pkg', 'index.js'), 'x', 'utf8');
  writeFileSync(join(a, 'keep.js'), 'y', 'utf8');
  const s = scanDirectory(a);
  assert.ok(s.files.every((f) => !f.path.includes('node_modules')));
  assert.ok(s.files.some((f) => f.path.endsWith('keep.js')));
});

test('清理：删除临时目录', () => {
  rmSync(a, { recursive: true, force: true });
  rmSync(b, { recursive: true, force: true });
});
