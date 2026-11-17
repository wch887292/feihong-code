/**
 * 统一留痕管道单元测试（S1 双层架构·执行层审计闭环）
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * 覆盖：start 写入 task.audit.start 事件 / finish 写入 task.audit.finish 事件 /
 *       provenance 生成 touchedFiles 指纹清单 / trajectory 能读取到留痕轨迹 /
 *       方法内部失败不抛出（只记录警告）
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync, readFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import { AuditPipeline, type AuditContext } from '../../src/runtime/audit-pipeline';
import { EventLog } from '../../src/runtime/event-log';
import { readTrajectory } from '../../src/runtime/trajectory';

function makeTempWorkspace(): { home: string; cwd: string; sessionsDir: string } {
  const home = mkdtempSync(join(tmpdir(), 'fh-audit-pipeline-'));
  const cwd = join(home, 'work');
  const sessionsDir = join(home, 'sessions');
  mkdirSync(cwd, { recursive: true });
  mkdirSync(sessionsDir, { recursive: true });
  return { home, cwd, sessionsDir };
}

function sampleContext(): AuditContext {
  return { runId: 'run-audit-1', taskId: 'task-001', goal: '重构执行层留痕管道' };
}

test('start: 向 EventLog 写入一条 task.audit.start 事件', async () => {
  const { home, sessionsDir, cwd } = makeTempWorkspace();
  try {
    const eventLog = new EventLog('run-audit-1', sessionsDir);
    const pipeline = new AuditPipeline(eventLog, cwd);
    await pipeline.start(sampleContext());

    const events = (await readTrajectory(home, 'run-audit-1')).filter(
      (e) => e.type === 'task.audit.start',
    );
    assert.equal(events.length, 1, 'start 应产生一条 task.audit.start 事件');
    assert.equal(events[0].runId, 'run-audit-1');
    assert.equal(events[0].taskId, 'task-001');
    assert.equal(events[0].goal, '重构执行层留痕管道');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('finish: 向 EventLog 写入一条 task.audit.finish 事件，含 touchedFiles 指纹清单', async () => {
  const { home, sessionsDir, cwd } = makeTempWorkspace();
  try {
    // 准备两个真实文件，供 provenance 计算指纹
    const fileA = join(cwd, 'a.txt');
    const fileB = join(cwd, 'b.txt');
    writeFileSync(fileA, 'hello audit', 'utf8');
    writeFileSync(fileB, 'world pipeline', 'utf8');

    const eventLog = new EventLog('run-audit-2', sessionsDir);
    const pipeline = new AuditPipeline(eventLog, cwd);
    await pipeline.finish({ runId: 'run-audit-2', taskId: 'task-002', goal: '结束留痕' }, ['a.txt', 'b.txt']);

    const events = (await readTrajectory(home, 'run-audit-2')).filter(
      (e) => e.type === 'task.audit.finish',
    );
    assert.equal(events.length, 1, 'finish 应产生一条 task.audit.finish 事件');
    const finishEv = events[0];
    assert.equal(finishEv.taskId, 'task-002');
    assert.equal(finishEv.touchedFileCount, 2, '指纹清单应覆盖 2 个 touchedFile');

    const fingerprints = finishEv.touchedFiles as Array<{ rel: string; sha256?: string; missing: boolean }>;
    assert.equal(fingerprints.length, 2);
    const rels = fingerprints.map((f) => f.rel).sort();
    assert.deepEqual(rels, ['a.txt', 'b.txt']);
    // 真实文件应生成 sha256，且未标记 missing
    for (const fp of fingerprints) {
      assert.ok(fp.sha256 && fp.sha256.length === 64, `${fp.rel} 应有 sha256 指纹`);
      assert.equal(fp.missing, false, `${fp.rel} 不应标记 missing`);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('start + finish: trajectory 能读取到完整留痕轨迹', async () => {
  const { home, sessionsDir, cwd } = makeTempWorkspace();
  try {
    const eventLog = new EventLog('run-audit-3', sessionsDir);
    const pipeline = new AuditPipeline(eventLog, cwd);
    await pipeline.start(sampleContext());
    await pipeline.finish({ runId: 'run-audit-3', taskId: 'task-003', goal: '串起 start→finish' }, []);

    const events = await readTrajectory(home, 'run-audit-3');
    const auditEvents = events.filter((e) => e.type === 'task.audit.start' || e.type === 'task.audit.finish');
    assert.equal(auditEvents.length, 2, 'start + finish 各产生一条留痕事件，trajectory 应能读取');
    assert.equal(auditEvents[0].type, 'task.audit.start');
    assert.equal(auditEvents[1].type, 'task.audit.finish');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('finish: 缺失文件在指纹清单中标记 missing，不中断主流程', async () => {
  const { home, sessionsDir, cwd } = makeTempWorkspace();
  try {
    const eventLog = new EventLog('run-audit-4', sessionsDir);
    const pipeline = new AuditPipeline(eventLog, cwd);
    // 传入一个不存在的文件，provenance 应标记 missing 而非抛错
    await pipeline.finish(
      { runId: 'run-audit-4', taskId: 'task-004', goal: '缺失文件留痕' },
      ['missing.txt'],
    );

    const events = (await readTrajectory(home, 'run-audit-4')).filter(
      (e) => e.type === 'task.audit.finish',
    );
    assert.equal(events.length, 1);
    const fingerprints = events[0].touchedFiles as Array<{ rel: string; missing: boolean }>;
    assert.equal(fingerprints.length, 1);
    assert.equal(fingerprints[0].rel, 'missing.txt');
    assert.equal(fingerprints[0].missing, true, '缺失文件应标记 missing');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test('方法内部失败不抛出：EventLog 指向不可写目录时 start/finish 静默降级', async () => {
  const { home } = makeTempWorkspace();
  try {
    // baseDir 指向一个普通文件，provenance 解析会失败；EventLog 目录也指向文件路径
    const bogusDir = join(home, 'not-a-dir.txt');
    writeFileSync(bogusDir, 'blocker', 'utf8');
    const eventLog = new EventLog('run-audit-5', bogusDir);
    const pipeline = new AuditPipeline(eventLog, bogusDir);

    // 不应抛出，只记录警告
    await pipeline.start({ runId: 'run-audit-5', taskId: 'task-005', goal: '降级测试' });
    await pipeline.finish({ runId: 'run-audit-5', taskId: 'task-005', goal: '降级测试' }, ['a.txt']);
    assert.ok(true, 'start/finish 在失败时静默降级，未抛出异常');
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});
