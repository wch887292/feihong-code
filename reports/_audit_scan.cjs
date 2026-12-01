// 只读安全审计扫描脚本（临时文件，审计完成后删除）
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = 'H:/feihong-code';
const SKIP = new Set(['.git']);

function walk(dir, stats) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP.has(e.name)) continue;
      walk(full, stats);
    } else if (e.isFile()) {
      try { stats.files++; stats.bytes += fs.statSync(full).size; } catch {}
    }
  }
}

// 1) 一级目录统计
const top = fs.readdirSync(ROOT, { withFileTypes: true });
const dirs = [];
let rootFiles = 0, rootBytes = 0;
for (const e of top) {
  if (e.isFile()) {
    rootFiles++;
    try { rootBytes += fs.statSync(path.join(ROOT, e.name)).size; } catch {}
  } else if (e.isDirectory() && e.name !== '.git') {
    const s = { files: 0, bytes: 0 };
    walk(path.join(ROOT, e.name), s);
    dirs.push({ name: e.name, files: s.files, bytes: s.bytes });
  }
}
dirs.sort((a, b) => b.bytes - a.bytes);

// 2) 敏感文件发现
const SENSITIVE = [
  /^\.env(\..*)?$/i,
  /\.(pem|key|jks|keystore|pfx|p12|kdbx)$/i,
  /^id_rsa/i,
  /^(secrets?|credentials?|web-token)\.json$/i,
];
const found = [];
function scanSensitive(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP.has(e.name)) continue;
      scanSensitive(full);
    } else if (e.isFile() && SENSITIVE.some(r => r.test(e.name))) {
      let size = 0;
      try { size = fs.statSync(full).size; } catch {}
      found.push({ path: path.relative(ROOT, full).replace(/\\/g, '/'), size });
    }
  }
}
scanSensitive(ROOT);

// 3) 备份目录
const backups = [];
function scanBackups(dir, depth) {
  if (depth > 2) return;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (!e.isDirectory() || SKIP.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (/backup|_bak|\.bak|old|archive/i.test(e.name)) {
      const s = { files: 0, bytes: 0 };
      walk(full, s);
      backups.push({ path: path.relative(ROOT, full).replace(/\\/g, '/'), files: s.files, bytes: s.bytes });
    } else {
      scanBackups(full, depth + 1);
    }
  }
}
scanBackups(ROOT, 0);

// 4) git 跟踪的敏感文件
let trackedSensitive = [];
try {
  const out = execSync('git ls-files', { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  trackedSensitive = out.split('\n').filter(f => f && SENSITIVE.some(r => r.test(path.basename(f))));
} catch (e) { trackedSensitive = ['ERR:' + e.message]; }

// 5) 可执行/脚本类文件（排除 node_modules）
const execFiles = [];
function scanExec(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP.has(e.name) || e.name === 'node_modules') continue;
      scanExec(full);
    } else if (e.isFile() && /\.(exe|dll|bat|cmd|ps1|vbs|scr|msi)$/i.test(e.name)) {
      let size = 0;
      try { size = fs.statSync(full).size; } catch {}
      execFiles.push({ path: path.relative(ROOT, full).replace(/\\/g, '/'), size });
    }
  }
}
scanExec(ROOT);

// 6) package.json 生命周期脚本
let lifecycle = {};
try {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const k of ['preinstall', 'install', 'postinstall', 'prepare', 'prepublish']) {
    if (pkg.scripts && pkg.scripts[k]) lifecycle[k] = pkg.scripts[k];
  }
} catch {}

const result = {
  dirs,
  rootFiles,
  rootBytes,
  sensitiveFiles: found,
  backups,
  trackedSensitive,
  execFiles,
  lifecycle,
};

fs.writeFileSync(path.join(ROOT, 'reports', '_audit_data.json'), JSON.stringify(result, null, 1), 'utf8');

console.log('OK dirs=' + dirs.length + ' rootFiles=' + rootFiles +
  ' sensitive=' + found.length + ' backups=' + backups.length +
  ' tracked=' + trackedSensitive.length + ' exec=' + execFiles.length);
