/**
 * 语义级「碎步空转」检测器单元测试（P0 缺陷一回归）
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * 覆盖 stall-detector.ts 的 12 个回归用例：
 *  1. advanceStallStreak 在探测类调用下逐轮加一，连续 14 轮后 stallVerdict 返回 abort
 *  2. 第 8 轮 warn、第 7 轮 ok 的阈值分界
 *  3. 连击 13 时插入一次实质进展（advanced=true）清零
 *  4. 模拟 read_file 每轮换 offset/limit 连续 14 轮仍触发 abort（证明换参数逃不掉）
 *  5. buildStallWarnMessage / buildStallAbortMessage 返回非空且含轮次
 *  6. isProgressiveShellCommand 对推进型/查询型命令的判定
 *  7. fileContentDigest 同文件一致、缺失文件返回 missing: 前缀
 *  8. STALL_WARN_THRESHOLD 小于 STALL_ABORT_THRESHOLD
 *  9. 取得过实质进展后，连续 20 轮只读收尾自检不再触发 warn/abort（F5/F7/H2 误熔断回归）
 * 10. 取得过进展后，非探测类失败仍会累积并在第 14 轮 abort（防线保留）
 * 11. 未取得过进展的真死循环行为不变，且默认第三参旧行为完全一致
 * 12. H8 真实序列回归：写文件命令带 && 链后，20 轮只读自检不再熔断
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  STALL_WARN_THRESHOLD,
  STALL_ABORT_THRESHOLD,
  advanceStallStreak,
  stallVerdict,
  buildStallWarnMessage,
  buildStallAbortMessage,
  isProgressiveShellCommand,
  fileContentDigest,
} from '../../src/agent/stall-detector';

/** 模拟一次「换参数的 read_file 探测」采样（advanced=false, isProbe=true） */
function probeSample(round: number): Parameters<typeof advanceStallStreak>[1] {
  // 模拟真实场景：每轮 offset/limit 或 oldText 不同，probeKey 每次变化
  return {
    toolName: 'read_file',
    isProbe: true,
    advanced: false,
    probeKey: `index.html?offset=${round}&limit=${round * 10}`,
  };
}

test('1. 连续 14 轮探测类调用后 stallVerdict 返回 abort', () => {
  let streak = 0;
  for (let i = 0; i < 13; i++) {
    streak = advanceStallStreak(streak, probeSample(i + 1));
    assert.notEqual(stallVerdict(streak), 'abort', `第 ${i + 1} 轮不应 abort`);
  }
  streak = advanceStallStreak(streak, probeSample(14));
  assert.equal(stallVerdict(streak), 'abort', '第 14 轮应触发 abort');
  assert.equal(streak, 14);
});

test('2. 第 8 轮返回 warn，第 7 轮返回 ok', () => {
  let streak = 0;
  for (let i = 1; i <= 7; i++) {
    streak = advanceStallStreak(streak, probeSample(i));
  }
  assert.equal(stallVerdict(streak), 'ok', '第 7 轮（streak=7）应为 ok');
  streak = advanceStallStreak(streak, probeSample(8));
  assert.equal(stallVerdict(streak), 'warn', '第 8 轮（streak=8）应为 warn');
});

test('3. 连击 13 时插入一次实质进展，连击清零为 0', () => {
  let streak = 0;
  for (let i = 1; i <= 13; i++) {
    streak = advanceStallStreak(streak, probeSample(i));
  }
  assert.equal(streak, 13);
  // 模拟 edit_file 成功且文件哈希变化（advanced=true）
  streak = advanceStallStreak(streak, {
    toolName: 'edit_file',
    isProbe: false,
    advanced: true,
  });
  assert.equal(streak, 0, '实质进展后连击应清零');
});

test('4. read_file 每轮换 offset/limit 连续 14 轮仍触发 abort（换参数逃不掉）', () => {
  let streak = 0;
  const seenKeys: string[] = [];
  for (let i = 1; i <= 14; i++) {
    const sample = probeSample(i);
    streak = advanceStallStreak(streak, sample);
    seenKeys.push(sample.probeKey!);
  }
  // 确认 14 次采样的 probeKey 互不相同（模拟真实换参数打转）
  assert.equal(new Set(seenKeys).size, 14, 'probeKey 应每轮不同');
  assert.equal(streak, 14);
  assert.equal(stallVerdict(streak), 'abort', '换参数打转 14 轮应触发 abort');
});

test('5. 警告/终止文案均非空且包含轮次信息', () => {
  const warnMsg = buildStallWarnMessage(8);
  const abortMsg = buildStallAbortMessage(14);
  assert.ok(typeof warnMsg === 'string' && warnMsg.length > 0, 'warn 文案应非空');
  assert.ok(typeof abortMsg === 'string' && abortMsg.length > 0, 'abort 文案应非空');
  assert.ok(warnMsg.includes('8'), 'warn 文案应包含轮次 8');
  assert.ok(abortMsg.includes('14'), 'abort 文案应包含轮次 14');
});

test('6. isProgressiveShellCommand 推进型返回 true，查询型返回 false', () => {
  assert.equal(isProgressiveShellCommand('npm test'), true);
  assert.equal(isProgressiveShellCommand('node -e "console.log(1)"'), true);
  assert.equal(isProgressiveShellCommand('dir /b'), false);
  assert.equal(isProgressiveShellCommand('type index.html'), false);
  // 2026-11-14 回归：真实命令常把「写文件」与「查看」用 && 拼成一条，
  // 旧正则锚定行尾会漏判，导致收尾自检误熔断（H8 实测复现）。
  assert.equal(
    isProgressiveShellCommand('echo ok > .fh_stall_probe.txt && type .fh_stall_probe.txt'),
    true,
    '带 && 后续命令的重定向写文件仍应判为推进类',
  );
  assert.equal(isProgressiveShellCommand('git status --short'), false, '只读自检不应判为推进类');
});

test('7. fileContentDigest 同文件两次一致，缺失文件返回 missing: 前缀', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fhcode-stall-'));
  try {
    const filePath = join(dir, 'sample.txt');
    writeFileSync(filePath, 'hello stall detector', 'utf8');
    const d1 = fileContentDigest(filePath);
    const d2 = fileContentDigest(filePath);
    assert.equal(d1, d2, '同一文件两次 digest 应一致');
    const missing = fileContentDigest(join(dir, 'does-not-exist.txt'));
    assert.ok(missing.startsWith('missing:'), `缺失文件应返回 missing: 前缀，实际为 ${missing.slice(0, 20)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('8. STALL_WARN_THRESHOLD 小于 STALL_ABORT_THRESHOLD', () => {
  assert.ok(
    STALL_WARN_THRESHOLD < STALL_ABORT_THRESHOLD,
    `warn(${STALL_WARN_THRESHOLD}) 应小于 abort(${STALL_ABORT_THRESHOLD})`,
  );
});

test('9. 取得过实质进展后，连续 20 轮只读收尾自检不再触发 warn/abort（F5/F7/H2 回归）', () => {
  let streak = 0;
  // 先让任务取得一次实质进展（如 git commit 成功落盘）
  streak = advanceStallStreak(streak, { toolName: 'git commit', isProbe: false, advanced: true });
  assert.equal(streak, 0);
  // 之后模型反复跑 git status / log / remote 做收尾自检：目标文件不会再有净变化，属正常收尾
  for (let i = 0; i < 20; i++) {
    streak = advanceStallStreak(streak, {
      toolName: 'run_shell',
      isProbe: true, // orchestrator 已把只读 run_shell 归并到 isProbe
      advanced: false,
    }, true);
    assert.notEqual(stallVerdict(streak), 'abort', `第 ${i + 1} 轮收尾自检不应 abort`);
    assert.notEqual(stallVerdict(streak), 'warn', `第 ${i + 1} 轮收尾自检不应 warn`);
  }
  assert.ok(streak < STALL_WARN_THRESHOLD, '连击应被封顶在 warn 阈值之下');
});

test('10. 取得过进展后，非探测类失败仍会累积并在第 14 轮 abort（防线保留）', () => {
  let streak = 0;
  streak = advanceStallStreak(streak, { toolName: 'git commit', isProbe: false, advanced: true });
  for (let i = 1; i <= 13; i++) {
    streak = advanceStallStreak(streak, {
      toolName: 'run_shell',
      isProbe: false, // 写入/构建类命令执行失败，非探测，不能靠 everAdvanced 逃过
      advanced: false,
    }, true);
  }
  assert.equal(streak, 13);
  streak = advanceStallStreak(streak, { toolName: 'run_shell', isProbe: false, advanced: false }, true);
  assert.equal(streak, 14);
  assert.equal(stallVerdict(streak), 'abort', '非探测失败累积 14 轮仍应 abort');
});

test('11. 未取得过进展的真死循环行为不变，且默认第三参旧行为完全一致', () => {
  let streak = 0;
  for (let i = 1; i <= 14; i++) {
    streak = advanceStallStreak(streak, probeSample(i), false);
  }
  assert.equal(streak, 14);
  assert.equal(stallVerdict(streak), 'abort');
  // 显式验证：不传第三参时与旧行为一致（旧 8 个用例零影响）
  let legacy = 0;
  for (let i = 1; i <= 14; i++) legacy = advanceStallStreak(legacy, probeSample(i));
  assert.equal(legacy, 14, '默认参数下旧行为必须完全不变');
});

test('12. H8 真实序列回归：写文件命令带 && 链后，20 轮只读自检不再熔断', () => {
  let streak = 0;
  let everAdvanced = false;
  // 第 1 轮：模型真实输出的命令形态（写文件 + 查看拼成一条）
  const writeCmd = 'echo ok > .fh_stall_probe.txt && type .fh_stall_probe.txt';
  const advanced = isProgressiveShellCommand(writeCmd);
  assert.equal(advanced, true, '带 && 链的重定向写文件应判为实质进展');
  if (advanced) everAdvanced = true;
  streak = advanceStallStreak(
    streak,
    { toolName: 'run_shell', isProbe: !isProgressiveShellCommand(writeCmd), advanced },
    everAdvanced,
  );
  assert.equal(streak, 0);
  // 第 2–21 轮：交替 4 条只读自检命令
  const probes = ['git status --short', 'git log --oneline -1', 'git remote -v', 'dir /b'];
  for (let i = 0; i < 20; i++) {
    const cmd = probes[i % probes.length];
    const isProbe = !isProgressiveShellCommand(cmd);
    streak = advanceStallStreak(streak, { toolName: 'run_shell', isProbe, advanced: false }, everAdvanced);
    assert.notEqual(stallVerdict(streak), 'abort', `第 ${i + 2} 轮收尾自检不应 abort`);
    assert.notEqual(stallVerdict(streak), 'warn', `第 ${i + 2} 轮收尾自检不应 warn`);
  }
  assert.ok(everAdvanced && streak < STALL_WARN_THRESHOLD, 'everAdvanced 应置位且连击封顶');
});
