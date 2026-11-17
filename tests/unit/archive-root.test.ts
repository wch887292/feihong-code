/**
 * P0-2 单测：archive-root 归档根与临时文件重定向
 * 覆盖：ARCHIVE_ROOT 常量、绝对路径不被重定向、相对路径解析、根目录、
 *       ../ 逃逸拦截、重定向事件记录。
 * 全部使用临时目录，不触碰真实用户文件。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync } from 'fs';
import { tmpdir } from 'os';
import { join, isAbsolute, normalize } from 'path';
import {
  ARCHIVE_ROOT,
  resolveArchivePath,
  shouldArchiveRedirect,
  listArchiveRedirections,
} from '../../src/tools/desktop/archive-root';

let sandbox: string;

test('准备：创建临时沙箱目录，并通过环境变量指向它', () => {
  sandbox = mkdtempSync(join(tmpdir(), 'fhcode-archive-'));
  process.env.FH_ARCHIVE_ROOT = sandbox;
});

test('ARCHIVE_ROOT 默认指向 C:/Users/Administrator/Doubao', () => {
  assert.equal(ARCHIVE_ROOT, 'C:/Users/Administrator/Doubao');
});

test('绝对路径不触发归档重定向', () => {
  const abs = join(sandbox, 'x.txt');
  assert.equal(shouldArchiveRedirect(abs), false);
});

test('相对路径触发归档重定向并解析到归档根下', () => {
  const r = resolveArchivePath('tmp/build/out.js');
  assert.equal(r.absolute, join(sandbox, 'tmp/build/out.js'));
  assert.equal(r.redirected, true);
  assert.ok(r.reason.includes('临时文件'));
});

test('空相对路径被拒绝', () => {
  assert.throws(() => resolveArchivePath(''), /不能为空/);
});

test('根目录相对路径解析到归档根', () => {
  const r = resolveArchivePath('/');
  assert.equal(r.absolute, sandbox);
  assert.equal(r.redirected, true);
});

test('.. 逃逸的相对路径被拒绝', () => {
  assert.throws(() => resolveArchivePath('../../escape.txt'), /不允许逃逸/);
  assert.throws(() => resolveArchivePath('a/../b.txt'), /不允许逃逸/);
});

test('解析结果是绝对路径', () => {
  const r = resolveArchivePath('build/out.js');
  assert.ok(isAbsolute(r.absolute));
});

test('重定向行为写入内存事件记录', () => {
  const before = listArchiveRedirections().length;
  const r = resolveArchivePath('build/out2.js');
  const after = listArchiveRedirections().length;
  assert.ok(after > before);
  const last = listArchiveRedirections().slice(-1)[0];
  assert.ok(last.includes(r.absolute));
  assert.ok(last.includes(r.reason));
});

test('normalize 后路径形态一致', () => {
  const r = resolveArchivePath('build/./out.js');
  assert.equal(r.absolute, normalize(join(sandbox, 'build/out.js')));
});

test('解析结果当前不必已存在', () => {
  const r = resolveArchivePath('build/check.txt');
  assert.ok(typeof r.absolute === 'string' && r.absolute.length > 0);
  assert.equal(existsSync(r.absolute), false);
});

test('清理：删除临时沙箱并恢复环境', () => {
  rmSync(sandbox, { recursive: true, force: true });
  delete process.env.FH_ARCHIVE_ROOT;
});
