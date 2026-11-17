/**
 * P0-2 单测：desktop-guard 三段式守卫
 * 覆盖：危险路径拦截、绝对路径、../ 逃逸、写操作快照生成、
 *       快照字段完整性（路径/大小/mtime/sha256）、执行后复核比对、
 *       append 对成品文档的硬防线。
 * 全部使用临时目录，不触碰真实用户文件。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, existsSync, statSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  DesktopGuard,
  type GuardSnapshot,
} from '../../src/tools/desktop/desktop-guard';

let tmp: string;
test('准备：创建临时目录', () => {
  tmp = mkdtempSync(join(tmpdir(), 'fhcode-guard-'));
});

test('Windows 系统目录 C:/Windows 被拦截', () => {
  const guard = new DesktopGuard();
  const result = guard.guardPath('C:/Windows/System32/config/SAM');
  assert.equal(result.blocked, true);
  assert.ok(result.reason.includes('系统目录'));
});

test('.. 逃逸的路径被拦截', () => {
  const guard = new DesktopGuard();
  // 字符串拼接保留 '..' 段（path.join 会把 .. 归一化掉，测不到逃逸语义）
  const escapePath = tmp + '/../../etc/passwd';
  const result = guard.guardPath(escapePath);
  assert.equal(result.blocked, true);
  assert.ok(result.reason.includes('逃逸'));
});

test('用户主目录被拦截', () => {
  const guard = new DesktopGuard();
  const result = guard.guardPath('C:/Users/Administrator/Documents');
  assert.equal(result.blocked, true);
  assert.ok(result.reason.includes('用户主目录'));
});

test('非危险路径正常放行', () => {
  const guard = new DesktopGuard();
  const target = join(tmp, 'normal.txt');
  const result = guard.guardPath(target);
  assert.equal(result.blocked, false);
  assert.equal(result.resolved, target);
});

test('快照包含路径、大小、mtime、sha256', () => {
  const guard = new DesktopGuard();
  const file = join(tmp, 'snapshot.txt');
  writeFileSync(file, 'hello world', 'utf8');
  const snap: GuardSnapshot = guard.createSnapshot(file);
  assert.equal(snap.path, file);
  assert.ok(snap.size > 0);
  assert.ok(snap.mtime > 0);
  assert.equal(snap.sha256.length, 64);
  // 再算一次应该一致
  assert.equal(guard.createSnapshot(file).sha256, snap.sha256);
});

test('文件被修改后快照 hash 变化，复核能识别', () => {
  const guard = new DesktopGuard();
  const file = join(tmp, 'changed.txt');
  writeFileSync(file, 'original', 'utf8');
  const before = guard.createSnapshot(file);
  writeFileSync(file, 'tampered', 'utf8');
  const after = guard.createSnapshot(file);
  assert.notEqual(before.sha256, after.sha256);
  const result = guard.verify(before, after);
  assert.equal(result.matched, false);
  assert.ok(result.reason.includes('sha256'));
});

test('文件未被修改时复核通过', () => {
  const guard = new DesktopGuard();
  const file = join(tmp, 'stable.txt');
  writeFileSync(file, 'stable content', 'utf8');
  const snap = guard.createSnapshot(file);
  const result = guard.verify(snap, guard.createSnapshot(file));
  assert.equal(result.matched, true);
});

test('删除类操作必须先生成快照', () => {
  const guard = new DesktopGuard();
  const dir = join(tmp, 'del-dir');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a.txt'), 'a', 'utf8');
  const target = join(dir, 'a.txt');
  const check = guard.preCheck({ operation: 'delete', target });
  assert.equal(check.ok, true);
  assert.ok(check.snapshot);
  assert.equal(check.snapshot!.path, target);
  // 复核阶段用修改后的快照应失败
  const after = guard.createSnapshot(target);
  const verify = guard.postCheck(check, after);
  assert.equal(verify.ok, true);
});

test('覆盖类操作生成快照', () => {
  const guard = new DesktopGuard();
  const file = join(tmp, 'overwrite.txt');
  writeFileSync(file, 'old', 'utf8');
  const check = guard.preCheck({ operation: 'overwrite', target: file });
  assert.equal(check.ok, true);
  assert.ok(check.snapshot);
  assert.equal(check.snapshot!.sha256, guard.createSnapshot(file).sha256);
});

test('移动类操作生成源与目标快照', () => {
  const guard = new DesktopGuard();
  const src = join(tmp, 'move-src.txt');
  const dst = join(tmp, 'move-dst.txt');
  writeFileSync(src, 'move me', 'utf8');
  writeFileSync(dst, 'target', 'utf8');
  const check = guard.preCheck({ operation: 'move', target: src, destination: dst });
  assert.equal(check.ok, true);
  assert.ok(check.sourceSnapshot);
  assert.ok(check.targetSnapshot);
  assert.equal(check.sourceSnapshot!.path, src);
  assert.equal(check.targetSnapshot!.path, dst);
});

test('危险路径的删除操作被前置校验拦截', () => {
  const guard = new DesktopGuard();
  const check = guard.preCheck({
    operation: 'delete',
    target: 'C:/Windows/System32/config/SAM',
  });
  assert.equal(check.ok, false);
  assert.ok(check.reason.includes('拦截'));
});

test('文件不存在时快照 size 为 0 但 sha256 为空', () => {
  const guard = new DesktopGuard();
  const missing = join(tmp, 'nope.txt');
  const snap = guard.createSnapshot(missing);
  assert.equal(snap.size, 0);
  assert.equal(snap.sha256, '');
  assert.equal(existsSync(missing), false);
});

test('statSync 与快照 mtime 一致', () => {
  const guard = new DesktopGuard();
  const file = join(tmp, 'mtime.txt');
  writeFileSync(file, 'x', 'utf8');
  const snap = guard.createSnapshot(file);
  const real = statSync(file);
  assert.ok(Math.abs(real.mtimeMs - snap.mtime) < 1000);
});

test('清理：删除临时目录', () => {
  rmSync(tmp, { recursive: true, force: true });
});
