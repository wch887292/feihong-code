#!/usr/bin/env node
/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * CLI 入口：参数解析 → 版本/帮助/单命令/REPL/管理命令 分发
 */
import './node-guard';
import { randomUUID } from 'crypto';
import { readFileSync, existsSync } from 'fs';
import dns from 'node:dns';
import { setRunId } from '../shared/logger';
import { AppError } from '../shared/errors';
import { loadDotEnv } from '../shared/config';
import { hardenProcessEnv } from '../shared/process-hardening';
import { parseArgs, type SkillCommand, type ManagementCommand } from './commands';
import { runTierCmd } from './cmds/tier';
import { runAgentNewCmd } from './cmds/agent-new';
import { runRoutineCmd } from './cmds/routine';
import { runMemoryCmd } from './cmds/memory';
import { runApprovalsCmd } from './cmds/approvals';
import { runCredsCmd } from './cmds/creds';
import { runLogin, runLogout, runAccounts, runAccountPassword } from './cmds/account';
import { runModelsDiscoverCmd } from './cmds/models';
import { runTrajectoryCmd } from './cmds/trajectory';
import { runCapabilities } from './cmds/capabilities';
import { runSandboxCmd } from './cmds/sandbox';
import { runSyncPoll } from './cmds/sync';
import { runCloudDelegate } from './cmds/cloud';
import { startRepl } from './repl';
import { runTui } from './tui-run';

// 强制 IPv4 优先：规避 IPv6 链路故障（与 web server 一致，幂等无副作用）。
// 部分网络 IPv6 路由不可达时，默认 verbatim 解析优先走 IPv6 导致 fetch 连接失败。
dns.setDefaultResultOrder('ipv4first');
import {
  runGoal,
  isOfflineByDefault,
  runPlanSkill,
  runGrillSkill,
  runGoalSkill,
  runSelfHealSkill,
  runParallelGoal,
  runSessions,
  runResume,
  runRecover,
  runManifestVerify,
  runDiff,
  runRollback,
  runWhoami,
  runPolicyCmd,
  runAudit,
  runAuditVerify,
  runTenants,
  runDoctor,
  runPluginCmd,
  runIntegrationsInit,
  runSkillMarketCmd,
runSkillNewCmd,
  runReviewCmd,
  runTeamCmd,
  runServe,
  runCodeWrite,
  runQualityGate,
  runSelfImprove,
  runSelfEvolve,
  runSwe,
  runModelStats,
  runExperiences,
  runHarness,
  runComputer,
  runBridge,
  runLicense,
} from './run';
import { runCodeAuditCmd } from './cmds/security';
import { VERSION } from './version';
import { setLang, t } from '../shared/i18n';

function printVersion(): void {
  console.log(`fhcode v${VERSION}`);
  console.log(`${t('app.product')} — ${t('app.tagline')}`);
  console.log(t('app.signature'));
}

function printHelp(): void {
  console.log(t('cli.help', { version: VERSION, signature: t('app.signature') }));
}

/** M1.3: 读取上下文文件内容（限 32KB；不存在/不可读返回 null） */
const MAX_CONTEXT_BYTES = 32 * 1024;
function readContextFile(path: string): string | null {
  try {
    if (!existsSync(path)) return null;
    const buf = readFileSync(path);
    return buf.subarray(0, MAX_CONTEXT_BYTES).toString('utf8');
  } catch {
    return null;
  }
}

import { Orchestrator, type OrchestratorDeps } from '../agent/orchestrator';
import { registerOrchestratorPortFactory } from '../core/orchestrator-port';
registerOrchestratorPortFactory((deps) => new Orchestrator(deps as OrchestratorDeps));

async function main(): Promise<void> {
  setRunId(randomUUID());
  loadDotEnv(); // 尽早加载 .env（须在 isOfflineByDefault / loadConfig 之前）
  // P2-F（对标 Codex process-hardening）：加载 .env 后立即清理注入面环境变量，
  // 防止 NODE_OPTIONS/LD_PRELOAD 等经 .env 或外层环境注入后沿子进程扩散
  hardenProcessEnv();

  const args = parseArgs(process.argv.slice(2));
  setLang(args.flags.lang);

  if (args.flags.version) {
    printVersion();
    return;
  }
  if (args.flags.help) {
    printHelp();
    return;
  }
  if (args.skill) {
    await dispatchSkill(args.skill);
    return;
  }
  if (args.manage) {
    await dispatchManage(args.manage);
    return;
  }
  if (args.flags.parallel && args.command) {
    await runParallelGoal(args.command);
    return;
  }
  if (args.flags.exec) {
    // -e 直接执行命令（不进入 Agent 编排），等价于在终端里跑一遍
    const { execSync } = await import('child_process');
    try {
      execSync(args.flags.exec, { stdio: 'inherit', shell: true } as unknown as Parameters<typeof execSync>[1]);
    } catch (e) {
      const code = (e as { status?: number }).status ?? 1;
      process.exitCode = code;
    }
    return;
  }
  if (args.command) {
    const offline = isOfflineByDefault();
    let goal = args.command;
    // M1.3: --context-file 附加活动文件/选区文件内容作为结构化上下文（限 32KB 防爆上下文）
    if (args.flags.contextFile) {
      const content = readContextFile(args.flags.contextFile);
      if (content !== null) {
        goal += `\n\n<context-file: ${args.flags.contextFile}>\n${content}\n</context-file>`;
      }
    }
    await runGoal(goal, {
      offline,
      stream: args.flags.stream,
      model: args.flags.model,
      tier: args.flags.tier,
      json: args.flags.json,
      contextCompactEvery: args.flags.contextCompactEvery,
      contextMaxTokens: args.flags.contextMaxTokens,
    });
    return;
  }

  await startRepl();
}

async function dispatchSkill(skill: { kind: SkillCommand; arg: string }): Promise<void> {
  if (skill.kind === 'plan') console.log(runPlanSkill(skill.arg || ''));
  else if (skill.kind === 'grill') console.log(runGrillSkill(skill.arg || '.'));
  else if (skill.kind === 'self-heal') console.log(runSelfHealSkill(skill.arg || ''));
  else console.log(runGoalSkill(skill.arg || ''));
}

async function dispatchManage(m: ManagementCommand): Promise<void> {
  switch (m.kind) {
    case 'sessions': await runSessions(); break;
    // 跨端同步：认领并执行 sync-server 上远程下发的 goal
    case 'sync-poll': await runSyncPoll({ once: m.once }); break;
    case 'cloud-delegate': await runCloudDelegate(m.goal); break;
    case 'resume': await runResume(m.id); break;
    // P1：崩溃恢复扫描 + 内容指纹清单校验（对标 Today CN DesktopStartupRecovery / checksums.json）
    case 'recover': await runRecover(m.json); break;
    case 'manifest': await runManifestVerify(m.id, m.json); break;
    case 'diff': await runDiff(m.id); break;
    case 'rollback': await runRollback(m.id, m.yes); break;
    case 'trajectory': await runTrajectoryCmd(m.action, m.id, m.step, m.json); break;
    case 'sandbox': await runSandboxCmd(m.workdir, m.command, m.sync, m.os); break;
    case 'whoami': runWhoami(); break;
    case 'policy': runPolicyCmd(); break;
    case 'audit': if (m.verify) runAuditVerify(); else if (m.codePath) runCodeAuditCmd(m.codePath, m.json); else runAudit(m.limit); break;
    case 'tenants': runTenants(); break;
    case 'doctor': await runDoctor(); break;
    case 'tui': runTui(); break;
    case 'plugin': await runPluginCmd(m.action, m.source); break;
    case 'integrations': await runIntegrationsInit(m.action, m.type, m.targetDir); break;
    case 'skill-market': await runSkillMarketCmd(m.action, m.query, m.market); break;
    case 'skill-new': await runSkillNewCmd(m.name, { template: m.template, global: m.global }); break;
    case 'review': runReviewCmd(m.path, m.json); break;
    case 'team': await runTeamCmd(m.goal); break;
    case 'serve': runServe(m.port); break;
    case 'computer': await runComputer(m.action, m.args); break;
    case 'bridge': await runBridge(m.action, m.args); break;
    case 'license': await runLicense(m.action, m.args); break;
    case 'code-write': runCodeWrite(m.goal); break;
    case 'quality-gate': runQualityGate(m.path); break;
    case 'self-improve': await runSelfImprove(); break;
    case 'self-evolve': await runSelfEvolve(m.action, m.args); break;
    case 'model-stats': runModelStats(); break;
    case 'experiences': runExperiences(m.path); break;
    case 'harness': await runHarness({
      split: m.split,
      limit: m.limit,
      offset: m.offset,
      mode: m.mode,
      verifier: m.verifier,
      testCommand: m.testCommand,
      report: m.report,
      json: m.json,
    }); break;
    case 'swe': await runSwe(m.goal, {
      repo: m.repo,
      maxTasks: m.maxTasks,
      maxRetries: m.maxRetries,
      maxIterations: m.maxIterations,
      verifyOnly: m.verifyOnly,
      planOnly: m.planOnly,
    }); break;
    case 'tier': await runTierCmd(m.action, m.value); break;
    case 'agent-new': await runAgentNewCmd({ name: m.name, prompt: m.prompt, tools: m.tools, category: m.category, tier: m.tier }); break;
    case 'routine': await runRoutineCmd({
      action: m.action,
      id: m.id,
      cron: m.cron,
      goal: m.goal,
      command: m.command,
      name: m.name,
      tier: m.tier,
      workspaceDir: m.workspaceDir,
      enabled: m.enabled,
    }); break;
    case 'memory': await runMemoryCmd(m.action, m.yes, m.project); break;
    case 'approvals': await runApprovalsCmd({ action: m.action, id: m.id, all: m.all, by: m.by }); break;
    case 'creds': await runCredsCmd(m.action, m.ref, m.value, m.scope); break;
    case 'login': await runLogin(m.phone, m.password); break;
    case 'logout': runLogout(); break;
    case 'accounts': runAccounts(); break;
    case 'account-password': await runAccountPassword(m.phone, m.oldPassword, m.newPassword); break;
    case 'models': if (m.action === 'discover') await runModelsDiscoverCmd(m.providerId); break;
    case 'capabilities': await runCapabilities({ json: m.json, query: m.query, toolName: m.toolName }); break;
  }
}

main().catch((err: unknown) => {
  setRunId(randomUUID());
  if (err instanceof AppError) {
    console.error(t('err.runFailed', { code: err.code, message: err.message }));
  } else {
    console.error(t('err.unexpected') + (err instanceof Error ? err.message : String(err)));
  }
  console.error(t('err.hint'));
  process.exit(1);
});
