// 只读密钥扫描（临时文件）
const fs = require('fs');
const path = require('path');

const ROOT = 'H:/feihong-code';
const SKIP_DIRS = new Set(['node_modules', '.git', 'bench', 'release', 'runtime', 'dist', '_OLD_BRAND_ARCHIVE_20261119', '.gradle', 'build', 'venv38', '.verify_venv']);

const PATTERNS = [
  { name: 'OpenAI/通用 sk- Key', re: /sk-[A-Za-z0-9]{20,}/g },
  { name: '阿里云 AccessKey', re: /LTAI[A-Za-z0-9]{12,}/g },
  { name: '腾讯云 SecretId', re: /AKID[A-Za-z0-9]{13,}/g },
  { name: 'AWS AccessKey', re: /AKIA[0-9A-Z]{16}/g },
  { name: 'GitHub Token', re: /gh[pousr]_[A-Za-z0-9]{36,}/g },
  { name: '私钥块', re: /-----BEGIN (RSA |EC |OPENSSH )?PRIVATE KEY-----/g },
  { name: '硬编码 Bearer', re: /Bearer\s+[A-Za-z0-9\-._~+/]{32,}/g },
  { name: '硬编码 password=', re: /password\s*=\s*["'][^"']{8,}["']/gi },
];

const hits = [];
const TEXT_EXT = /\.(ts|js|cjs|mjs|json|md|py|ps1|bat|cmd|vbs|yml|yaml|env|example|txt|sh|java|kt|xml|properties|toml|ini|cfg)$/i;

function scan(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      scan(full);
    } else if (e.isFile() && TEXT_EXT.test(e.name)) {
      let size = 0;
      try { size = fs.statSync(full).size; } catch { continue; }
      if (size > 2 * 1024 * 1024) continue;
      let content;
      try { content = fs.readFileSync(full, 'utf8'); } catch { continue; }
      for (const p of PATTERNS) {
        p.re.lastIndex = 0;
        let m;
        while ((m = p.re.exec(content)) !== null) {
          const line = content.slice(0, m.index).split('\n').length;
          const raw = m[0];
          hits.push({
            file: path.relative(ROOT, full).replace(/\\/g, '/'),
            line,
            type: p.name,
            preview: raw.slice(0, 12) + '***' + raw.slice(-4),
          });
          if (hits.length > 500) return;
        }
      }
    }
  }
}
scan(ROOT);

// 去重
const seen = new Set();
const uniq = hits.filter(h => {
  const k = h.file + ':' + h.line + ':' + h.type;
  if (seen.has(k)) return false;
  seen.add(k);
  return true;
});

// 按文件聚合
const byFile = {};
for (const h of uniq) {
  byFile[h.file] = byFile[h.file] || [];
  byFile[h.file].push(h);
}

const summary = Object.entries(byFile).map(([f, list]) => ({
  file: f,
  count: list.length,
  types: [...new Set(list.map(x => x.type))],
  samples: list.slice(0, 3).map(x => ({ line: x.line, type: x.type, preview: x.preview })),
})).sort((a, b) => b.count - a.count);

fs.writeFileSync(path.join(ROOT, 'reports', '_audit_secrets.json'), JSON.stringify({ total: uniq.length, files: summary }, null, 1), 'utf8');
console.log('SECRET_HITS=' + uniq.length + ' FILES=' + summary.length);
