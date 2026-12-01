/**
 * 单元测试共享预加载（npm test 的 --import 入口）
 *
 * 职责：
 *  1. 强制离线模式，避免测试联网。
 *  2. 为每个测试进程隔离一个临时 FH_HOME，互不干扰。
 *  3. 注册 OrchestratorPortFactory 单例——测试进程不走 src/cli/index.ts 的 main，
 *     而执行层（harness/executor、task-executor、routine-runner）依赖
 *     resolveOrchestratorPortFactory 获取 Orchestrator，未注册会直接抛错。
 */
import { tmpdir } from 'os';
import { join } from 'path';
import { randomUUID } from 'crypto';

process.env.FH_OFFLINE = 'true';
process.env.FH_HOME = join(tmpdir(), `fhcode-test-${process.pid}-${randomUUID().slice(0, 8)}`);

import { registerOrchestratorPortFactory } from '../../src/core/orchestrator-port.ts';
import { Orchestrator } from '../../src/agent/orchestrator.ts';

registerOrchestratorPortFactory((deps) => new Orchestrator(deps));
