/**
 * OrchestratorPort 工厂注册单元测试（S1 双层架构·执行层解耦闭环）
 * 晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹
 *
 * 覆盖：未注册时 resolve 抛错 / 注册假工厂后 resolve 返回工厂产物且 run 可调用 /
 *       重复注册时后注册者生效。
 *
 * 注意：registerOrchestratorPortFactory 是模块级单例，注册状态在测试进程内共享，
 * 用例按声明顺序串行执行，a（未注册）必须先于 b/c（注册），避免状态污染。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  registerOrchestratorPortFactory,
  resolveOrchestratorPortFactory,
  resetOrchestratorPortFactory,
  type OrchestratorPort,
  type OrchestratorPortFactory,
} from '../../src/core/orchestrator-port';

/** 测试进程经 --import 预加载已全局注册工厂；这里留一个保底工厂，供用例 a 验证完「未注册」状态后恢复 */
const restoreFactory: OrchestratorPortFactory = () => makeFakePort('restored', []);

/** 构造一个可调用的假 OrchestratorPort，run 返回固定结果 */
function makeFakePort(label: string, runCalls: string[]): OrchestratorPort {
  return {
    async run(goal: string) {
      runCalls.push(goal);
      return { ok: true, finalAnswer: `${label}:${goal}`, iterations: 1, costUsd: 0 };
    },
  };
}

test('a. 未注册时调用 resolveOrchestratorPortFactory 抛错且消息含「未注册」', () => {
  // 全局 --import 预加载已注册工厂，这里先重置到「未注册」初始态再验证，测完恢复，避免污染同进程其他测试。
  resetOrchestratorPortFactory();
  try {
    assert.throws(
      () => resolveOrchestratorPortFactory({ router: null }),
      (err: unknown) => {
        assert.ok(err instanceof Error, '应抛出 Error');
        assert.match(err.message, /未注册/, '错误消息应包含「未注册」');
        return true;
      },
      '未注册时 resolve 应抛错且消息含「未注册」',
    );
  } finally {
    registerOrchestratorPortFactory(restoreFactory);
  }
});

test('b. 注册假工厂后 resolve 返回该工厂产物且 run 可调用', async () => {
  const runCalls: string[] = [];
  const fakePort = makeFakePort('factory-one', runCalls);
  registerOrchestratorPortFactory(() => fakePort);

  const resolved = resolveOrchestratorPortFactory({ router: null });
  assert.equal(resolved, fakePort, 'resolve 应返回已注册工厂的产物');

  const result = await resolved.run('测试目标');
  assert.equal(result.ok, true);
  assert.equal(result.finalAnswer, 'factory-one:测试目标');
  assert.deepEqual(runCalls, ['测试目标'], 'run 应被调用并记录 goal');
});

test('c. 重复注册时后注册者生效', () => {
  const firstRunCalls: string[] = [];
  const firstPort = makeFakePort('first', firstRunCalls);
  registerOrchestratorPortFactory(() => firstPort);

  // 后注册的工厂应覆盖前者
  const secondRunCalls: string[] = [];
  const secondPort = makeFakePort('second', secondRunCalls);
  registerOrchestratorPortFactory(() => secondPort);

  const resolved = resolveOrchestratorPortFactory({ router: null });
  assert.equal(resolved, secondPort, '重复注册时后注册者生效');
  assert.notEqual(resolved, firstPort, '不应再返回先前注册的产物');
});
