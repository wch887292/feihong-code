#!/usr/bin/env node
/**
 * 家电脑 → 腾讯云 反向隧道保活（统一 8082 端口）
 *
 * 端口约定（全链路只有一个 MCP 端口 = 8082）：
 *   - 家电脑本地：8082  = fhcode serve（Web 控制台 + 云桥接 + 内嵌 /mcp）
 *   - 云端转发  ：8082  = SSH -R 反向隧道落点
 *   - 云端 18082 = fhcode 云端执行体（非 MCP）
 *   - 已废弃    ：8083（家电脑 python MCP 中间层）
 *
 * 本版修复（2026-11-26）：
 *   旧版仅按 PID 文件里"PID 是否存在"判断隧道活否。Windows 会复用 PID，
 *   一旦真正的 ssh 退出、该 PID 又被别的进程（如 WidgetService.exe）占用，
 *   判活就会永久为真，脚本永远不再重连，云端 8082 变空壳，
 *   agent 调 fhcode_* 工具全部 "All connection attempts failed"。
 *
 *   新判据（双重校验，任一不成立即视为失效并重建）：
 *     1) 本地：PID 对应的进程名必须是 ssh.exe（不是仅 PID 存在）
 *     2) 云端：通过 ssh 执行 `ss -lnt`，确认 127.0.0.1:8082 真的在 LISTEN
 *   失效时：强杀残留 ssh → 重建 → 轮询等云端端口真正可连再退出。
 *
 * 环境变量：
 *   FH_TUNNEL_HOST    默认 root@111.229.190.132
 *   FH_TUNNEL_KEY     默认 ~/.ssh/id_ed25519
 *   FH_TUNNEL_PORT    默认 8082
 *   FH_TUNNEL_PIDFILE 默认 %TEMP%/fh-tunnel-8082.pid
 *   FH_TUNNEL_LOGFILE 默认 %TEMP%/fh-tunnel-8082.log
 *   FH_SSH_BIN        默认自动探测 OpenSSH/Git 的 ssh.exe
 */
'use strict';

const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HOST = process.env.FH_TUNNEL_HOST || 'root@111.229.190.132';
/** 解析私钥路径：SYSTEM 账户下 os.homedir() 指向 systemprofile，必须显式兜底 */
function resolveKey() {
  if (process.env.FH_TUNNEL_KEY && fs.existsSync(process.env.FH_TUNNEL_KEY)) return process.env.FH_TUNNEL_KEY;
  const candidates = [
    'C:\\ProgramData\\fhcode\\ssh\\id_ed25519',
    path.join(os.homedir(), '.ssh', 'id_ed25519'),
    'C:\\Users\\Administrator\\.ssh\\id_ed25519',
  ];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch (_) { /* ignore */ }
  }
  return candidates[0];
}

const KEY = resolveKey();
const PORT = String(process.env.FH_TUNNEL_PORT || '8082');
const PIDFILE = process.env.FH_TUNNEL_PIDFILE || path.join(os.tmpdir(), `fh-tunnel-${PORT}.pid`);
const LOGFILE = process.env.FH_TUNNEL_LOGFILE || path.join(os.tmpdir(), `fh-tunnel-${PORT}.log`);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function resolveSsh() {
  if (process.env.FH_SSH_BIN && fs.existsSync(process.env.FH_SSH_BIN)) return process.env.FH_SSH_BIN;
  const candidates = [
    'C:\\Windows\\System32\\OpenSSH\\ssh.exe',
    'C:\\Program Files\\Git\\usr\\bin\\ssh.exe',
  ];
  for (const c of candidates) {
    try { if (fs.existsSync(c)) return c; } catch (_) { /* ignore */ }
  }
  return 'ssh'; // 退化为依赖 PATH
}

const SSH = resolveSsh();

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  try { fs.appendFileSync(LOGFILE, line + '\n'); } catch (_) { /* 忽略日志失败 */ }
  console.log(line);
}

function readPid() {
  try {
    const pid = parseInt(String(fs.readFileSync(PIDFILE, 'utf8')).trim(), 10);
    return pid || null;
  } catch (_) {
    return null;
  }
}

/** 该 PID 对应的进程名是否真的是 ssh.exe（防止 PID 复用误判） */
function pidIsSsh(pid) {
  if (!pid) return false;
  try {
    const out = execFileSync('tasklist', ['/FI', `PID eq ${pid}`, '/NH', '/FO', 'CSV'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    });
    const text = String(out);
    if (!text.includes(String(pid))) return false;
    return /"ssh\.exe"/i.test(text) || /^\s*"ssh\.exe"/i.test(text) || /^ssh\.exe/i.test(text);
  } catch (_) {
    return false;
  }
}

/** 权威校验：云端 127.0.0.1:PORT 是否真的在 LISTEN */
function serverPortOpen() {
  try {
    const out = execFileSync(
      SSH,
      [
        '-i', KEY,
        '-o', 'StrictHostKeyChecking=no',
        '-o', 'BatchMode=yes',
        '-o', 'ConnectTimeout=10',
        '-o', 'ServerAliveInterval=5',
        '-o', 'ServerAliveCountMax=2',
        HOST,
        'ss -lnt',
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 40000 }
    );
    const hit = String(out)
      .split('\n')
      .filter((l) => l.includes('LISTEN') && l.includes(`:${PORT}`));
    return hit.length > 0;
  } catch (_) {
    return false;
  }
}

/** 找出本机所有 -R 该端口 的 ssh 进程 pid（用于认领 pidfile 未记录但确实存活的隧道） */
function findTunnelPids() {
  try {
    const ps = `Get-CimInstance Win32_Process -Filter "Name='ssh.exe'" | Where-Object { $_.CommandLine -like '*127.0.0.1:${PORT}:127.0.0.1:${PORT}*' } | ForEach-Object { $_.ProcessId }`;
    const out = execFileSync('powershell', ['-NoProfile', '-Command', ps], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 20000,
    });
    return String(out)
      .split('\n')
      .map((s) => parseInt(s.trim(), 10))
      .filter((n) => Number.isInteger(n) && n > 0);
  } catch (_) {
    return [];
  }
}

function killPid(pid, why) {
  try {
    execFileSync('taskkill', ['/PID', String(pid), '/F'], { windowsHide: true, timeout: 15000 });
    log(`已终止 ssh pid=${pid}（${why}）`);
    return true;
  } catch (_) {
    return false;
  }
}

function startTunnel() {
  const args = [
    '-i', KEY,
    '-o', 'StrictHostKeyChecking=no',
    '-o', 'ServerAliveInterval=30',
    '-o', 'ServerAliveCountMax=3',
    '-o', 'ExitOnForwardFailure=yes',
    '-o', 'ConnectTimeout=15',
    '-N',
    '-R', `127.0.0.1:${PORT}:127.0.0.1:${PORT}`,
    HOST,
  ];
  log(`建立隧道 → 云端 127.0.0.1:${PORT} 转发到家电脑 127.0.0.1:${PORT}（${SSH}）`);
  const child = spawn(SSH, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', (e) => log(`spawn 失败: ${e.message}`));
  child.unref();
  try { fs.writeFileSync(PIDFILE, String(child.pid), 'utf8'); } catch (_) { /* 忽略 */ }
  log(`隧道进程已启动 pid=${child.pid}`);
  return child.pid;
}

async function main() {
  const oldPid = readPid();
  const portOpen = serverPortOpen();
  const localSshAlive = pidIsSsh(oldPid);

  if (portOpen && localSshAlive) {
    log(`隧道正常 pid=${oldPid}，云端 ${PORT} 已通`);
    return;
  }
  if (portOpen && !localSshAlive) {
    const found = findTunnelPids();
    if (found.length > 0) {
      try { fs.writeFileSync(PIDFILE, String(found[0]), 'utf8'); } catch (_) { /* 忽略 */ }
      log(`云端 ${PORT} 已通，认领现有隧道进程 pid=${found[0]}（pidfile 记录已失效，已更新）`);
    } else {
      log(`云端 ${PORT} 已通但本机未找到对应 ssh 进程，可能由其他主机维持，不重复启动`);
    }
    return;
  }

  // 到这里说明云端端口不通，需要重建
  if (localSshAlive) {
    killPid(oldPid, '云端端口不通，本地 ssh 已失效');
  } else if (oldPid) {
    log(`pidfile 记录的 pid=${oldPid} 已不是存活的 ssh.exe（已退出或 PID 被复用），清理后重建`);
  }

  const pid = startTunnel();

  // 轮询等待云端端口真正可连（最多 24 秒）
  let ok = false;
  for (let i = 0; i < 6; i++) {
    await sleep(4000);
    if (!pidIsSsh(pid)) {
      log(`隧道进程 pid=${pid} 已退出（ExitOnForwardFailure 或鉴权失败）`);
      break;
    }
    if (serverPortOpen()) { ok = true; break; }
  }

  if (ok) {
    log(`隧道已建立并验证通过 pid=${pid}，云端 ${PORT} 已通`);
  } else {
    log(`隧道自检失败 pid=${pid}，云端 ${PORT} 仍不通，清理后等待下次重试`);
    if (pidIsSsh(pid)) killPid(pid, '自检失败');
    try { fs.unlinkSync(PIDFILE); } catch (_) { /* 忽略 */ }
  }
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    log(`脚本异常: ${e && e.stack ? e.stack : e}`);
    process.exit(1);
  });
