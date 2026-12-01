#!/usr/bin/env node
/**
 * SWE-bench 本地评测中继代理
 * 用途：run_swebench.sh 默认打 127.0.0.1:8731（原 agnes_proxy.py，已不存在）。
 *       本代理监听 8731，注入 API Key 后用 fetch 转发到上游（自动跟随 301/HTTPS），
 *       使跑分脚本零改动即可继续运行。
 * 环境变量：
 *   RELAY_PORT            监听端口，默认 8731
 *   RELAY_TARGET          上游 base，默认 https://api.agnes-ai.cn
 *   RELAY_API_KEY         注入的 Bearer Key；缺省从 .env 的 FHC_AI_GATEWAY_API_KEY 读取
 *   RELAY_MODEL_OVERRIDE  可选：把请求体里的 model 强制改为该值（如 agnes-3.0-flash）
 * 署名：晋江市飞虹智科技企业管理有限公司 · 飞虹智研发中心 · 吴赐虹
 */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.RELAY_PORT || 8731);
const TARGET = (process.env.RELAY_TARGET || 'https://api.agnes-ai.cn').replace(/\/+$/, '');
const MODEL_OVERRIDE = process.env.RELAY_MODEL_OVERRIDE || '';

function loadKey() {
  if (process.env.RELAY_API_KEY) return process.env.RELAY_API_KEY;
  try {
    const envPath = path.join(__dirname, '..', '.env');
    const txt = fs.readFileSync(envPath, 'utf8');
    const m = txt.match(/^FHC_AI_GATEWAY_API_KEY=(.*)$/m);
    if (m) return m[1].trim().replace(/^['"]|['"]$/g, '');
  } catch { /* ignore */ }
  return '';
}
const API_KEY = loadKey();

console.log(`[swebench-relay] listen :${PORT} -> ${TARGET}  key=${API_KEY ? 'SET(len=' + API_KEY.length + ')' : 'EMPTY'}  modelOverride=${MODEL_OVERRIDE || 'none'}`);

const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', c => chunks.push(c));
  req.on('end', async () => {
    let body = Buffer.concat(chunks);
    if (MODEL_OVERRIDE && body.length) {
      try {
        const j = JSON.parse(body.toString('utf8'));
        if (j && typeof j === 'object' && 'model' in j) {
          j.model = MODEL_OVERRIDE;
          body = Buffer.from(JSON.stringify(j), 'utf8');
        }
      } catch { /* keep original body */ }
    }
    const fwdHeaders = { 'content-type': 'application/json', 'authorization': `Bearer ${API_KEY}` };
    if (req.headers['accept']) fwdHeaders['accept'] = req.headers['accept'];
    if (req.headers['user-agent']) fwdHeaders['user-agent'] = req.headers['user-agent'];
    const url = TARGET + (req.url || '/v1/chat/completions');
    const started = Date.now();
    try {
      const up = await fetch(url, {
        method: req.method,
        headers: fwdHeaders,
        body: ['GET', 'HEAD'].includes(req.method) ? undefined : body,
        redirect: 'follow',
        signal: AbortSignal.timeout(180000),
      });
      const buf = Buffer.from(await up.arrayBuffer());
      const outHeaders = {};
      up.headers.forEach((v, k) => {
        if (!['content-encoding', 'content-length', 'transfer-encoding', 'connection'].includes(k.toLowerCase())) outHeaders[k] = v;
      });
      res.writeHead(up.status, outHeaders);
      res.end(buf);
      console.log(`[relay] ${req.method} ${req.url} -> ${up.status} ${buf.length}B ${Date.now() - started}ms`);
    } catch (err) {
      console.error('[swebench-relay] upstream error:', err.message);
      if (!res.headersSent) res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'relay upstream error: ' + err.message } }));
    }
  });
});

server.listen(PORT, '127.0.0.1', () => console.log(`[swebench-relay] ready on 127.0.0.1:${PORT}`));
server.on('error', err => { console.error('[swebench-relay] listen error:', err.message); process.exit(1); });
