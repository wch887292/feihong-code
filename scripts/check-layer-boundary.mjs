/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * 静态扫描：执行层（src/core、src/harness、src/tools、src/runtime）不得 import 决策层模块
 *   agent/orchestrator、agent/planner、agent/steer、agent/swe-verifier
 * 文件顶部注释 // FH-BOUNDARY-EXEMPT 可豁免。
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ROOT = path.resolve(__dirname, '..');
const SCAN_DIRS = ['src/core', 'src/harness', 'src/tools', 'src/runtime'];
const FORBIDDEN = ['agent/orchestrator', 'agent/planner', 'agent/steer', 'agent/swe-verifier'];
const EXEMPT_MARKER = 'FH-BOUNDARY-EXEMPT';

function walk(dir) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(p));
    else if (e.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

const violations = [];
for (const d of SCAN_DIRS) {
  const abs = path.join(ROOT, d);
  if (!fs.existsSync(abs)) continue;
  for (const f of walk(abs)) {
    const content = fs.readFileSync(f, 'utf8');
    const firstLines = content.split('\n').slice(0, 5).join('\n');
    if (firstLines.includes(EXEMPT_MARKER)) continue;
    const lines = content.split('\n');
    lines.forEach((line, idx) => {
      const m = line.match(/from\s+['"]([^'"]+)['"]/);
      if (!m) return;
      const spec = m[1];
      for (const fb of FORBIDDEN) {
        if (spec.includes(fb)) {
          violations.push({ file: path.relative(ROOT, f), line: idx + 1, spec });
        }
      }
    });
  }
}

if (violations.length) {
  console.error('❌ layer-boundary violations:');
  for (const v of violations) console.error(`  ${v.file}:${v.line} -> ${v.spec}`);
  process.exit(1);
} else {
  console.log('✅ layer-boundary scan passed');
}
