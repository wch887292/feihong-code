/**
 * 虹启智 Code v7.2.0 能力接线层（修复：死代码模块接入 Web API）
 * 将原"孤立代码"模块接入 server，使其从 404 变为可调用：
 *   voice / knowledge / figma / sso / collaboration / plugins / self-correction
 * 配置型模块（figma/sso/collaboration）未配置时返回明确状态，不静默失效。
 */
import express, { type Request, type Response } from 'express';
import { join, extname, dirname, resolve, sep } from 'path';
import { spawn } from 'child_process';
import { mkdirSync, appendFileSync, existsSync, readFileSync, writeFileSync, readdirSync, unlinkSync } from 'fs';
import { homedir } from 'os';
import { logger } from '../shared/logger';
import { loadConfig } from '../shared/config';
import { resolveProviderApiKey } from '../security/credentials';
import { ModelRouter } from '../models/model-router';
import { runAgentGraph, type GraphAgentSpec } from '../agent/agent-graph-runner';
import { createVoiceProgrammingManager } from '../voice/voice-programming';
import { createKnowledgeLibraryManager } from '../knowledge/library';
import { createFigmaIntegration } from '../integrations/figma';
import { createSSOManager } from '../integrations/sso';
import {
  createCollaborationManager,
  type FeishuConfig,
  type GitHubConfig,
} from '../integrations/collaboration';
import { createPluginManager } from '../plugins/manager';
import { createSelfCorrector } from '../agent/self-correction';
import { createLspService } from '../lsp/lsp-service';
import { LspClient } from '../lsp/lsp-client';
import { runCommand } from '../tools/shell/exec';
import { processManager } from '../tools/shell/process-manager';

type ExpressApp = ReturnType<typeof express>;

export interface ExtraApisOptions {
  /** 数据根目录（knowledge/plugins 存于其下） */
  dataDir: string;
}

function loadFeishuConfig(): FeishuConfig | undefined {
  const appId = process.env.FH_FEISHU_APP_ID;
  const appSecret = process.env.FH_FEISHU_APP_SECRET;
  if (!appId || !appSecret) return undefined;
  return { appId, appSecret, webhookUrl: process.env.FH_FEISHU_WEBHOOK };
}

function loadGithubConfig(): GitHubConfig | undefined {
  const token = process.env.FH_GITHUB_TOKEN;
  const owner = process.env.FH_GITHUB_OWNER;
  const repo = process.env.FH_GITHUB_REPO;
  if (!token || !owner || !repo) return undefined;
  return { token, owner, repo };
}

function bodyOf(req: Request): Record<string, any> {
  return (req.body ?? {}) as Record<string, any>;
}

export function registerExtraApis(app: ExpressApp, opts: ExtraApisOptions): void {
  const { dataDir } = opts;
  mkdirSync(join(dataDir, 'knowledge'), { recursive: true });
  mkdirSync(join(dataDir, 'plugins'), { recursive: true });

  const voice = createVoiceProgrammingManager();
  const knowledge = createKnowledgeLibraryManager(join(dataDir, 'knowledge'));
  const plugins = createPluginManager(join(dataDir, 'plugins'));
  const sso = createSSOManager();
  const figma = createFigmaIntegration({ accessToken: process.env.FH_FIGMA_TOKEN ?? '' });
  const collaboration = createCollaborationManager({
    feishu: loadFeishuConfig(),
    github: loadGithubConfig(),
  });
  const corrector = createSelfCorrector();
  const lsp = createLspService({ enableDiagnostics: true });

  /* ============ 语音编程（原 404） ============ */
  app.get('/api/voice/commands', (_req: Request, res: Response) => {
    res.json({ ok: true, commands: voice.getSupportedCommands() });
  });
  app.post('/api/voice/parse', (req: Request, res: Response) => {
    const body = bodyOf(req);
    const text = String(body.text ?? '');
    if (!text) { res.json({ ok: false, error: '缺少 text' }); return; }
    res.json({ ok: true, command: voice.parseCommand(text) });
  });
  app.post('/api/voice/to-code', async (req: Request, res: Response) => {
    const body = bodyOf(req);
    if (!body.description) { res.json({ ok: false, error: '缺少 description' }); return; }
    const result = await voice.voiceToCode(String(body.description), String(body.language ?? 'typescript'));
    res.json({ ok: true, result });
  });

  /* ============ AI 资料库（原 404） ============ */
  app.get('/api/knowledge/stats', (_req: Request, res: Response) => {
    res.json({ ok: true, stats: knowledge.getStats() });
  });
  app.get('/api/knowledge/documents', (req: Request, res: Response) => {
    const { category, type, sortBy, order, limit, offset } = req.query;
    res.json({
      ok: true,
      documents: knowledge.listDocuments({
        category: category ? String(category) : undefined,
        type: type ? String(type) as never : undefined,
        sortBy: sortBy ? String(sortBy) as never : undefined,
        order: order ? String(order) as never : undefined,
        limit: limit ? Number(limit) : undefined,
        offset: offset ? Number(offset) : undefined,
      }),
    });
  });
  app.get('/api/knowledge/categories', (_req: Request, res: Response) => {
    res.json({ ok: true, categories: knowledge.getCategories() });
  });
  app.get('/api/knowledge/tags', (_req: Request, res: Response) => {
    res.json({ ok: true, tags: knowledge.getAllTags() });
  });
  app.get('/api/knowledge/document/:id', (req: Request, res: Response) => {
    const doc = knowledge.getDocument(String(req.params.id));
    if (!doc) { res.json({ ok: false, error: '文档不存在' }); return; }
    res.json({ ok: true, document: doc });
  });
  app.get('/api/knowledge/document/:id/content', (req: Request, res: Response) => {
    const content = knowledge.getDocumentContent(String(req.params.id));
    if (content === null) { res.json({ ok: false, error: '文档不存在' }); return; }
    res.json({ ok: true, content });
  });
  app.post('/api/knowledge/document', (req: Request, res: Response) => {
    const body = bodyOf(req);
    if (!body.title || !body.content) { res.json({ ok: false, error: '缺少 title 或 content' }); return; }
    try {
      const doc = knowledge.addDocument({
        title: String(body.title),
        content: String(body.content),
        type: (body.type as never) ?? 'text',
        category: body.category ? String(body.category) : undefined,
        tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
      });
      res.json({ ok: true, document: doc });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });
  app.put('/api/knowledge/document/:id', (req: Request, res: Response) => {
    const doc = knowledge.updateDocument(String(req.params.id), bodyOf(req));
    if (!doc) { res.json({ ok: false, error: '文档不存在' }); return; }
    res.json({ ok: true, document: doc });
  });
  app.delete('/api/knowledge/document/:id', (req: Request, res: Response) => {
    const ok = knowledge.deleteDocument(String(req.params.id));
    res.json({ ok, deleted: ok });
  });
  app.post('/api/knowledge/search', (req: Request, res: Response) => {
    const body = bodyOf(req);
    if (!body.query) { res.json({ ok: false, error: '缺少 query' }); return; }
    res.json({
      ok: true,
      results: knowledge.search(String(body.query), {
        category: body.category ? String(body.category) : undefined,
        type: body.type ? String(body.type) as never : undefined,
        tags: Array.isArray(body.tags) ? body.tags.map(String) : undefined,
        limit: body.limit ? Number(body.limit) : undefined,
      }),
    });
  });

  /* ============ SSO 单点登录（原 404） ============ */
  app.get('/api/sso/providers', (_req: Request, res: Response) => {
    res.json({ ok: true, providers: sso.getEnabledProviders() });
  });
  app.post('/api/sso/login-url', (req: Request, res: Response) => {
    const body = bodyOf(req);
    if (!body.providerId) { res.json({ ok: false, error: '缺少 providerId' }); return; }
    const url = sso.getLoginUrl(String(body.providerId), body.redirectUri ? String(body.redirectUri) : undefined);
    if (!url) { res.json({ ok: false, error: '提供方未配置或不存在' }); return; }
    res.json({ ok: true, url });
  });
  app.post('/api/sso/validate', (req: Request, res: Response) => {
    const body = bodyOf(req);
    if (!body.token) { res.json({ ok: false, error: '缺少 token' }); return; }
    const session = sso.validateSession(String(body.token));
    res.json({ ok: !!session, session });
  });

  /* ============ 协作集成（原 404） ============ */
  app.get('/api/collaboration/status', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      feishu: !!collaboration.getFeishu(),
      github: !!collaboration.getGitHub(),
    });
  });
  app.post('/api/collaboration/notify', async (req: Request, res: Response) => {
    const body = bodyOf(req);
    if (!body.message) { res.json({ ok: false, error: '缺少 message' }); return; }
    const feishu = collaboration.getFeishu();
    if (!feishu) { res.json({ ok: false, error: '飞书未配置（需 FH_FEISHU_APP_ID/SECRET）' }); return; }
    const ok = await feishu.sendMessage(body.message as never);
    res.json({ ok, sent: ok });
  });

  /* ============ Figma 转代码（原 404） ============ */
  app.get('/api/figma/status', (_req: Request, res: Response) => {
    res.json({ ok: true, configured: !!process.env.FH_FIGMA_TOKEN });
  });
  app.post('/api/figma/convert', async (req: Request, res: Response) => {
    if (!process.env.FH_FIGMA_TOKEN) {
      res.json({ ok: false, error: 'Figma 未配置（需 FH_FIGMA_TOKEN）' });
      return;
    }
    const body = bodyOf(req);
    if (!body.fileKey) { res.json({ ok: false, error: '缺少 fileKey' }); return; }
    try {
      const result = await figma.generateCode(
        String(body.fileKey),
        body.nodeId ? String(body.nodeId) : undefined,
        (body.framework as 'html' | 'react' | 'vue' | 'tailwind') ?? 'tailwind',
      );
      res.json({ ok: true, result });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  /* ============ 插件市场（原 404） ============ */
  app.get('/api/plugins', (req: Request, res: Response) => {
    const status = req.query.status ? String(req.query.status) as never : undefined;
    res.json({ ok: true, plugins: plugins.getInstalledPlugins(status) });
  });
  app.get('/api/plugins/market', (req: Request, res: Response) => {
    const { q, category } = req.query;
    res.json({
      ok: true,
      plugins: plugins.searchMarketPlugins(q ? String(q) : '', category ? String(category) : undefined),
    });
  });
  app.get('/api/plugins/categories', (_req: Request, res: Response) => {
    res.json({ ok: true, categories: plugins.getCategories() });
  });
  app.get('/api/plugins/stats', (_req: Request, res: Response) => {
    res.json({ ok: true, stats: plugins.getStats() });
  });
  app.post('/api/plugins/install', async (req: Request, res: Response) => {
    // F5 修复：插件安装强制鉴权。配置了 FH_PLUGIN_ADMIN_TOKEN 时，必须携带匹配的 x-plugin-admin 头；
    // 未配置则仅告警放行（开发环境），生产务必配置以与 HMAC 双重保护。
    const adminToken = process.env.FH_PLUGIN_ADMIN_TOKEN?.trim();
    if (adminToken) {
      const provided = (req.headers['x-plugin-admin'] as string) || '';
      if (provided !== adminToken) {
        res.status(401).json({ ok: false, error: '插件安装需管理员令牌（x-plugin-admin）' });
        return;
      }
    } else {
      console.warn('[extra-apis] 未配置 FH_PLUGIN_ADMIN_TOKEN，插件安装接口仅依赖 HMAC 鉴权（生产建议配置管理员令牌）');
    }
    const body = bodyOf(req);
    if (!body.plugin) { res.json({ ok: false, error: '缺少 plugin' }); return; }
    try {
      const installed = await plugins.installPlugin(body.plugin);
      res.json({ ok: true, plugin: installed });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });
  app.post('/api/plugins/:id/uninstall', (req: Request, res: Response) => {
    res.json({ ok: plugins.uninstallPlugin(String(req.params.id)) });
  });
  app.post('/api/plugins/:id/enable', (req: Request, res: Response) => {
    res.json({ ok: plugins.enablePlugin(String(req.params.id)) });
  });
  app.post('/api/plugins/:id/disable', (req: Request, res: Response) => {
    res.json({ ok: plugins.disablePlugin(String(req.params.id)) });
  });

  /* ============ 自我修正闭环（原 404） ============ */
  app.post('/api/agent/correct', async (req: Request, res: Response) => {
    const body = bodyOf(req);
    if (!body.filePath) { res.json({ ok: false, error: '缺少 filePath' }); return; }
    try {
      const result = await corrector.correctFile(String(body.filePath), async () => {
        throw new Error('需要配置模型修复函数（modelFix）');
      });
      res.json({ ok: true, result });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  /* ============ LSP 语义服务（P0-2 修复：标准 LSP 风格接口） ============ */
  const lspCwd = (req: Request): string => {
    const q = req.query.cwd;
    return q ? String(q) : process.cwd();
  };
  /** P1-1: 编译器级 LSP 客户端单例（按 cwd 缓存） */
  const compilerClients = new Map<string, LspClient>();
  const getCompilerClient = async (cwd: string): Promise<LspClient | null> => {
    let c = compilerClients.get(cwd);
    if (c && c.isRunning) return c;
    if (c) { c.close(); compilerClients.delete(cwd); }
    c = new LspClient();
    const ok = await c.start(cwd, { timeoutMs: 12000 });
    if (!ok) {
      compilerClients.delete(cwd);
      return null;
    }
    compilerClients.set(cwd, c);
    return c;
  };
  const compilerUri = (cwd: string, file: string): string =>
    'file:///' + join(cwd, file).replace(/\\/g, '/').replace(/^\/+/, '');
  // 编译器级 hover（真实 LSP 服务器；失败回退语义层并标注）
  app.post('/api/lsp/compiler/hover', async (req: Request, res: Response) => {
    const { file, text, line, character } = (req.body ?? {}) as { file?: string; text?: string; line?: number; character?: number };
    if (!file || typeof text !== 'string' || line === undefined || character === undefined) {
      res.json({ ok: false, error: '缺少 file/text/line/character' });
      return;
    }
    const cwd = lspCwd(req);
    const uri = compilerUri(cwd, file);
    try {
      const client = await getCompilerClient(cwd);
      if (!client) {
        // fallback：自建语义层（编译器不可用时降级）
        const hover = lsp.getHover(cwd, file, Number(line));
        res.json({ ok: true, hover, compiler: false, fallback: '自建语义层（typescript-language-server 不可用）' });
        return;
      }
      client.didOpen(uri, text);
      const hover = await client.hover(uri, Number(line), Number(character));
      res.json({ ok: true, hover, compiler: true });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e), compiler: false });
    }
  });
  // 编译器级 definition（真实 LSP 服务器）
  app.post('/api/lsp/compiler/definition', async (req: Request, res: Response) => {
    const { file, text, line, character } = (req.body ?? {}) as { file?: string; text?: string; line?: number; character?: number };
    if (!file || typeof text !== 'string' || line === undefined || character === undefined) {
      res.json({ ok: false, error: '缺少 file/text/line/character' });
      return;
    }
    const cwd = lspCwd(req);
    const uri = compilerUri(cwd, file);
    try {
      const client = await getCompilerClient(cwd);
      if (!client) {
        const def = lsp.getDefinition(cwd, file, Number(line));
        res.json({ ok: true, definition: def, compiler: false, fallback: '自建语义层' });
        return;
      }
      client.didOpen(uri, text);
      const definition = await client.definition(uri, Number(line), Number(character));
      res.json({ ok: true, definition, compiler: true });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e), compiler: false });
    }
  });
  app.get('/api/lsp/graph', (req: Request, res: Response) => {
    const cwd = lspCwd(req);
    try { res.json({ ok: true, summary: lsp.getGraphSummary(cwd) }); }
    catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });
  app.get('/api/lsp/symbols', (req: Request, res: Response) => {
    const file = req.query.file;
    if (!file) { res.json({ ok: false, error: '缺少 file' }); return; }
    try { res.json({ ok: true, symbols: lsp.getSymbols(lspCwd(req), String(file)) }); }
    catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });
  app.get('/api/lsp/search', (req: Request, res: Response) => {
    const q = req.query.q;
    if (!q) { res.json({ ok: false, error: '缺少 q' }); return; }
    const limit = req.query.limit ? Number(req.query.limit) : 20;
    try { res.json({ ok: true, symbols: lsp.search(lspCwd(req), String(q), limit) }); }
    catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });
  app.get('/api/lsp/diagnostics', (req: Request, res: Response) => {
    const file = req.query.file;
    if (!file) { res.json({ ok: false, error: '缺少 file' }); return; }
    try { res.json({ ok: true, diagnostics: lsp.getDiagnostics(lspCwd(req), String(file)) }); }
    catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });
  app.get('/api/lsp/definition', (req: Request, res: Response) => {
    const file = req.query.file;
    const line = req.query.line ? Number(req.query.line) : NaN;
    if (!file || Number.isNaN(line)) { res.json({ ok: false, error: '缺少 file 或 line' }); return; }
    try {
      const def = lsp.getDefinition(lspCwd(req), String(file), line);
      res.json({ ok: true, definition: def });
    } catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });
  app.get('/api/lsp/hover', (req: Request, res: Response) => {
    const file = req.query.file;
    const line = req.query.line ? Number(req.query.line) : NaN;
    if (!file || Number.isNaN(line)) { res.json({ ok: false, error: '缺少 file 或 line' }); return; }
    try {
      const hover = lsp.getHover(lspCwd(req), String(file), line);
      res.json({ ok: true, hover });
    } catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });

  /* ============ M2 阶段 B：内置浏览器视图（观察/操作审计） ============ */
  const browserDir = join(dataDir, 'browser');
  mkdirSync(browserDir, { recursive: true });
  const obsFile = join(browserDir, 'observations.jsonl');
  const actFile = join(browserDir, 'actions.jsonl');
  const readJsonl = (file: string): Record<string, any>[] => {
    if (!existsSync(file)) return [];
    return readFileSync(file, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) as Record<string, any>[];
  };
  const appendJsonl = (file: string, obj: Record<string, any>): void => {
    appendFileSync(file, JSON.stringify(obj) + '\n', 'utf8');
  };
  const genId = (): string => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  // 操作计划（交给 agent 运行时实际执行；此处生成可审计的步骤描述）
  const planForAct = (url: string, action: string): string =>
    `1) 在 ${url} 加载页面并等待就绪；2) 解析 DOM 定位目标元素；3) 执行动作：「${action}」；4) 校验结果并回写至任务上下文。`;

  app.post('/api/browser/observe', (req: Request, res: Response) => {
    const body = bodyOf(req);
    const url = String(body.url ?? '').trim();
    if (!url) { res.json({ ok: false, error: '缺少 url' }); return; }
    const id = genId();
    const at = new Date().toISOString();
    appendJsonl(obsFile, {
      id, at, url,
      title: String(body.title ?? '').slice(0, 300),
      text: String(body.text ?? '').slice(0, 8000),
    });
    res.json({ ok: true, id, at, chars: String(body.text ?? '').length });
  });

  app.post('/api/browser/act', (req: Request, res: Response) => {
    const body = bodyOf(req);
    const url = String(body.url ?? '').trim();
    const action = String(body.action ?? '').trim();
    if (!url || !action) { res.json({ ok: false, error: '缺少 url 或 action' }); return; }
    const id = genId();
    const at = new Date().toISOString();
    const plan = planForAct(url, action);
    appendJsonl(actFile, { id, at, url, action: action.slice(0, 2000), plan });
    res.json({ ok: true, id, at, plan });
  });

  app.get('/api/browser/log', (_req: Request, res: Response) => {
    const obs = readJsonl(obsFile).slice(-50).map((o) => ({ id: o.id, at: o.at, url: o.url, title: o.title }));
    const acts = readJsonl(actFile).slice(-50).map((o) => ({ id: o.id, at: o.at, url: o.url, action: o.action }));
    res.json({ ok: true, observations: obs, actions: acts });
  });

  /* ============ M3 阶段 C：画布视图（卡片节点本地持久化） ============ */
  const canvasDir = join(dataDir, 'canvas');
  mkdirSync(canvasDir, { recursive: true });
  const boardFile = join(canvasDir, 'board.json');
  app.get('/api/canvas/load', (_req: Request, res: Response) => {
    if (!existsSync(boardFile)) { res.json({ ok: true, nodes: [], updatedAt: null }); return; }
    try {
      const data = JSON.parse(readFileSync(boardFile, 'utf8'));
      res.json({ ok: true, nodes: Array.isArray(data.nodes) ? data.nodes : [], updatedAt: data.updatedAt ?? null });
    } catch (e) { res.json({ ok: true, nodes: [], updatedAt: null, error: String((e as Error)?.message ?? e) }); }
  });
  app.post('/api/canvas/save', (req: Request, res: Response) => {
    const body = bodyOf(req);
    const nodes = Array.isArray(body.nodes) ? body.nodes : [];
    const updatedAt = new Date().toISOString();
    try {
      writeFileSync(boardFile, JSON.stringify({ nodes, updatedAt }, null, 2), 'utf8');
      res.json({ ok: true, count: nodes.length, updatedAt });
    } catch (e) { res.json({ ok: false, error: String((e as Error)?.message ?? e) }); }
  });

  /* ---- 画布素材：上传 / 预览 / 系统打开（全部限制在 dataDir/canvas/files 内，防路径穿越） ---- */
  const canvasFilesDir = join(canvasDir, 'files');
  mkdirSync(canvasFilesDir, { recursive: true });

  const MIME_BY_EXT: Record<string, string> = {
    '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif',
    '.webp': 'image/webp', '.bmp': 'image/bmp', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
    '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8', '.md': 'text/markdown; charset=utf-8',
    '.json': 'application/json', '.csv': 'text/csv; charset=utf-8', '.log': 'text/plain; charset=utf-8',
  };

  /** 生成磁盘安全文件名（保留原扩展名，便于系统按类型打开） */
  function safeStoredName(name: string): string {
    const base = name.replace(/[^a-zA-Z0-9_.\-]/g, '_').slice(-80) || 'file';
    return `${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${base}`;
  }

  /** 把客户端传入的 stored 名解析为 files 目录内的绝对路径，越界返回 null */
  function resolveInFilesDir(stored: string): string | null {
    if (!stored || stored.includes('..') || /[\\/]/.test(stored)) return null;
    const root = resolve(canvasFilesDir) + sep;
    const full = resolve(canvasFilesDir, stored);
    return full.startsWith(root) ? full : null;
  }

  app.post('/api/canvas/upload', (req: Request, res: Response) => {
    const body = bodyOf(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const mime = typeof body.mime === 'string' && body.mime.trim() ? body.mime.trim() : 'application/octet-stream';
    const data = typeof body.dataBase64 === 'string' ? body.dataBase64.trim() : '';
    if (!name || !data) { res.status(400).json({ ok: false, error: '缺少 name 或 dataBase64 字段' }); return; }
    try {
      const stored = safeStoredName(name);
      const buf = Buffer.from(data, 'base64');
      writeFileSync(join(canvasFilesDir, stored), buf);
      res.json({ ok: true, stored, name, mime, size: buf.length });
    } catch (e) { res.status(500).json({ ok: false, error: '上传失败: ' + String((e as Error)?.message ?? e) }); }
  });

  app.get('/api/canvas/file', (req: Request, res: Response) => {
    const raw = req.query?.name;
    const stored = typeof raw === 'string' ? raw : '';
    const full = resolveInFilesDir(stored);
    if (!full || !existsSync(full)) { res.status(404).json({ ok: false, error: '文件不存在' }); return; }
    try {
      const buf = readFileSync(full);
      res.setHeader('Content-Type', MIME_BY_EXT[extname(full).toLowerCase()] || 'application/octet-stream');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.send(buf);
    } catch (e) { res.status(500).json({ ok: false, error: '读取失败: ' + String((e as Error)?.message ?? e) }); }
  });

  app.post('/api/canvas/open', (req: Request, res: Response) => {
    const body = bodyOf(req);
    const stored = typeof body.name === 'string' ? body.name.trim() : '';
    const mode = body.mode === 'folder' ? 'folder' : 'file';
    const full = resolveInFilesDir(stored);
    if (!full || !existsSync(full)) { res.status(404).json({ ok: false, error: '文件不存在' }); return; }
    const target = mode === 'folder' ? dirname(full) : full;
    try {
      if (process.platform === 'win32') {
        spawn('explorer', [target], { detached: true, stdio: 'ignore' }).unref();
      } else if (process.platform === 'darwin') {
        spawn('open', [target], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }).unref();
      }
      res.json({ ok: true, target });
    } catch (e) { res.status(500).json({ ok: false, error: '打开失败: ' + String((e as Error)?.message ?? e) }); }
  });

  /* ============ M4 阶段 D：智能体编排面板（图形化拖拽编排 fhcode team 多智能体） ============ */
  const orchestratorDir = join(dataDir, 'orchestrator');
  const orchestratorRunsDir = join(orchestratorDir, 'runs');
  mkdirSync(orchestratorRunsDir, { recursive: true });

  // 启动时探测是否配置了真实模型 provider；有 key 走 online，否则 offline 合成（演示机也能跑通）
  let orchestratorRouter: ModelRouter | undefined;
  let orchestratorOffline = true;
  try {
    const cfg = loadConfig();
    const homeDir = (cfg.app && cfg.app.homeDir) || process.env.FH_HOME_DIR || '';
    const providers = (cfg.models && cfg.models.providers) || [];
    const hasKey = providers.some((p) => {
      const k = resolveProviderApiKey(p as never, homeDir as string);
      return !!k && String(k).trim().length > 0;
    });
    if (hasKey) {
      orchestratorRouter = ModelRouter.fromConfig(cfg as never);
      orchestratorOffline = false;
    }
  } catch (e) {
    logger.warn('orchestrator config load failed, fallback offline', { error: String((e as Error)?.message ?? e) });
  }

  /** 编排面板左侧角色模板（点击即添加一个智能体节点） */
  const ORCHESTRATOR_TEMPLATES = [
    { role: 'researcher', name: '调研分析师', icon: '🔍', desc: '梳理核心发现、依据与风险', systemPrompt: '' },
    { role: 'architect', name: '架构师', icon: '🏗', desc: '输出模块划分与接口设计', systemPrompt: '' },
    { role: 'coder', name: '开发者', icon: '💻', desc: '产出可运行代码方案', systemPrompt: '' },
    { role: 'tester', name: '测试工程师', icon: '🧪', desc: '设计用例与缺陷预警', systemPrompt: '' },
    { role: 'reviewer', name: '评审员', icon: '✅', desc: '按严重度评审并给结论', systemPrompt: '' },
    { role: 'critic', name: '批判性思考者', icon: '🤔', desc: '找漏洞、补反方观点', systemPrompt: '' },
    { role: 'writer', name: '内容写手', icon: '✍', desc: '产出有说服力成稿', systemPrompt: '' },
    { role: 'translator', name: '翻译专家', icon: '🌐', desc: '准确译文与术语处理', systemPrompt: '' },
  ];

  app.get('/api/orchestrator/templates', (_req: Request, res: Response) => {
    res.json({ ok: true, templates: ORCHESTRATOR_TEMPLATES, offline: orchestratorOffline });
  });

  app.post('/api/orchestrator/run', async (req: Request, res: Response) => {
    const body = bodyOf(req);
    const goal = String(body.goal ?? '').trim();
    const agents = Array.isArray(body.agents) ? (body.agents as GraphAgentSpec[]) : [];
    if (!agents.length) { res.status(400).json({ ok: false, error: '缺少 agents（至少一个智能体）' }); return; }
    const specs: GraphAgentSpec[] = agents.slice(0, 8).map((a: any, i: number) => ({
      id: String(a.id ?? 'agent-' + (i + 1)),
      name: String(a.name ?? '智能体' + (i + 1)),
      role: a.role ? String(a.role) : undefined,
      systemPrompt: a.systemPrompt ? String(a.systemPrompt) : undefined,
      goal: String(a.goal ?? ''),
      model: a.model ? String(a.model) : undefined,
    }));
    try {
      // FH_ORCHESTRATOR_OFFLINE=1 可强制离线合成（无网/无 key 机器也能演示并行编排）
      const forceOffline = process.env.FH_ORCHESTRATOR_OFFLINE === '1';
      const result = await runAgentGraph(specs, goal, {
        router: orchestratorRouter,
        offline: forceOffline || orchestratorOffline,
      });
      // 落盘运行记录（Apache-2.0 私有化，不上云）
      const runId = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      try {
        writeFileSync(join(orchestratorRunsDir, runId + '.json'), JSON.stringify({ runId, at: new Date().toISOString(), goal, result }, null, 2), 'utf8');
      } catch (_) { /* 落盘失败不影响返回 */ }
      res.json({
        ok: true,
        runId,
        goal: result.goal,
        results: result.results,
        summary: result.summary,
        durationMs: result.durationMs,
        offline: result.offline,
      });
    } catch (e) {
      res.status(500).json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  app.get('/api/orchestrator/history', (_req: Request, res: Response) => {
    try {
      if (!existsSync(orchestratorRunsDir)) { res.json({ ok: true, runs: [] }); return; }
      const entries = readdirSync(orchestratorRunsDir)
        .filter((f: string) => f.endsWith('.json'))
        .sort()
        .reverse()
        .slice(0, 20)
        .map((f: string) => {
          try {
            const d = JSON.parse(readFileSync(join(orchestratorRunsDir, f), 'utf8'));
            return {
              runId: d.runId,
              at: d.at,
              goal: (d.goal || '').slice(0, 80),
              agents: (d.result && d.result.results ? d.result.results.length : 0),
              durationMs: d.result?.durationMs ?? 0,
            };
          } catch { return null; }
        })
        .filter(Boolean);
      res.json({ ok: true, runs: entries });
    } catch (e) {
      res.json({ ok: true, runs: [], error: String((e as Error)?.message ?? e) });
    }
  });

  /* ============ M5：WSL2 内核管理面板（自编译 Linux 7.3 内核，零占 C: 部署于 H:/wsl） ============ */
  const WSL_DISTRO = 'Ubuntu-22.04';
  const WSL_SRC_DIR = '/root/linux-7.3';
  const WSL_KERNEL_IMG_WIN = 'H:/wsl/kernel/bzImage';
  const WSL_KERNEL_IMG_WSL = '/mnt/h/wsl/kernel/bzImage';
  const WSLCONFIG_PATH = join(homedir(), '.wslconfig');
  const WSL_BUILD_LOG = '/root/build.log';

  /** kernel= 路径白名单：仅允许 盘符:/ 或 /mnt/ 开头的 bzImage 绝对路径，杜绝换行注入 INI 劫持 */
  function safeKernelPath(p: unknown): string | null {
    const v = String(p ?? '').trim();
    if (!/^([A-Za-z]:[\\/][\w.\\/-]+\.bzImage|\/mnt\/[\w./-]+\.bzImage)$/.test(v)) return null;
    return v;
  }

  // 总览：WSL 状态 / 发行版 / 运行内核 / .wslconfig 指向 / 自编译内核是否生效
  app.get('/api/wsl/status', async (_req: Request, res: Response) => {
    const out: Record<string, any> = {
      distro: WSL_DISTRO,
      kernelImg: WSL_KERNEL_IMG_WIN,
      srcDir: WSL_SRC_DIR,
    };
    try {
      const r1 = await runCommand('wsl.exe --status', process.cwd(), 30000);
      out.wslStatus = (r1.stdout || '').replace(/\0/g, '').trim();
    } catch (e) { out.wslStatus = ''; out.wslStatusError = String((e as Error)?.message ?? e); }
    try {
      const r2 = await runCommand('wsl.exe -l -v', process.cwd(), 30000);
      out.distroList = (r2.stdout || '').replace(/\0/g, '').trim();
    } catch (_) { out.distroList = ''; }
    try {
      const r3 = await runCommand(`wsl.exe -d ${WSL_DISTRO} -- uname -r`, process.cwd(), 60000);
      out.runningKernel = (r3.stdout || '').trim();
      if (r3.code !== 0) out.unameError = (r3.stderr || '').trim();
    } catch (e) { out.runningKernel = ''; out.unameError = String((e as Error)?.message ?? e); }
    let cfgKernel = '';
    try {
      if (existsSync(WSLCONFIG_PATH)) {
        const m = readFileSync(WSLCONFIG_PATH, 'utf8').match(/^\s*kernel\s*=\s*(.+)$/mi);
        if (m) cfgKernel = m[1].trim();
      }
    } catch (_) { /* 读取失败按未配置处理 */ }
    out.configKernel = cfgKernel;
    // 默认 WSL 内核为 microsoft 6.x/5.x，自编译 7.3 生效时 uname 返回 7.x
    out.customActive = !!out.runningKernel && /^7\./.test(out.runningKernel);
    res.json({ ok: true, ...out });
  });

  // 电源：start 拉起发行版 / restart·shutdown 全局关机（下次启动自动重拉）/ terminate 仅终止本发行版
  app.post('/api/wsl/power', async (req: Request, res: Response) => {
    const action = String(bodyOf(req).action ?? '').trim();
    const map: Record<string, string> = {
      start: `wsl.exe -d ${WSL_DISTRO} -- echo started`,
      restart: 'wsl.exe --shutdown',
      shutdown: 'wsl.exe --shutdown',
      terminate: `wsl.exe -t ${WSL_DISTRO}`,
    };
    const cmd = map[action];
    if (!cmd) { res.status(400).json({ ok: false, error: '不支持的操作: ' + action }); return; }
    try {
      const r = await runCommand(cmd, process.cwd(), 90000);
      res.json({ ok: r.code === 0, code: r.code, stdout: (r.stdout || '').trim(), stderr: (r.stderr || '').trim() });
    } catch (e) {
      res.status(500).json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  // 编译：processManager 后台跑 make，规避 runCommand 180s 超时；产物复制到 H:/wsl/kernel/bzImage
  app.post('/api/wsl/build', (req: Request, res: Response) => {
    const jobs = Math.max(1, Math.min(32, Number(bodyOf(req).jobs) || 12));
    const cmd = `wsl.exe -d ${WSL_DISTRO} -- bash -lc "cd ${WSL_SRC_DIR} && make -j${jobs} && cp arch/x86/boot/bzImage ${WSL_KERNEL_IMG_WSL} && echo WSL_BUILD_DONE"`;
    try {
      const job = processManager.start(cmd, process.cwd());
      logger.info('wsl kernel build started', { jobId: job.jobId, jobs });
      res.json({ ok: true, jobId: job.jobId, command: cmd });
    } catch (e) {
      res.status(500).json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  app.get('/api/wsl/build/status', (req: Request, res: Response) => {
    const jobId = String(req.query.jobId ?? '');
    const job = processManager.status(jobId);
    if (!job) { res.json({ ok: false, error: '任务不存在或已随进程重启失联' }); return; }
    const logs = processManager.logs(jobId, 120) || { stdout: '', stderr: '', combined: '' };
    res.json({
      ok: true,
      job: { jobId: job.jobId, status: job.status, exitCode: job.exitCode, startedAt: job.startedAt, endedAt: job.endedAt },
      logs,
    });
  });

  app.post('/api/wsl/build/stop', (req: Request, res: Response) => {
    const jobId = String(bodyOf(req).jobId ?? '');
    if (!jobId) { res.status(400).json({ ok: false, error: '缺少 jobId' }); return; }
    res.json(processManager.stop(jobId));
  });

  app.get('/api/wsl/config', (_req: Request, res: Response) => {
    try {
      const exists = existsSync(WSLCONFIG_PATH);
      const content = exists ? readFileSync(WSLCONFIG_PATH, 'utf8') : '';
      res.json({ ok: true, exists, path: WSLCONFIG_PATH, content, kernelImg: WSL_KERNEL_IMG_WIN });
    } catch (e) {
      res.status(500).json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  // 改写 .wslconfig 的 kernel= 行：白名单校验 + 写前备份（保留最近 5 份）+ 强制正斜杠
  app.post('/api/wsl/config', (req: Request, res: Response) => {
    const kernel = safeKernelPath(bodyOf(req).kernel);
    if (!kernel) {
      res.status(400).json({ ok: false, error: 'kernel 路径不合法：仅允许 盘符:/…/*.bzImage 或 /mnt/…/*.bzImage 绝对路径（须用正斜杠）' });
      return;
    }
    try {
      const exists = existsSync(WSLCONFIG_PATH);
      let content = exists ? readFileSync(WSLCONFIG_PATH, 'utf8') : '[wsl2]\n';
      if (exists) {
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        writeFileSync(`${WSLCONFIG_PATH}.bak-${stamp}`, content, 'utf8');
        try {
          readdirSync(homedir())
            .filter((f: string) => /^\.wslconfig\.bak-/.test(f))
            .sort().reverse().slice(5)
            .forEach((f: string) => { try { unlinkSync(join(homedir(), f)); } catch (_) { /* 清理失败不影响保存 */ } });
        } catch (_) { /* 清理失败不影响保存 */ }
      }
      if (/^\s*kernel\s*=.*$/mi.test(content)) {
        content = content.replace(/^\s*kernel\s*=.*$/mi, 'kernel=' + kernel);
      } else if (/^\s*\[wsl2\]\s*$/mi.test(content)) {
        content = content.replace(/^\s*\[wsl2\]\s*$/mi, '[wsl2]\nkernel=' + kernel);
      } else {
        content = content.replace(/\s*$/, '') + '\n\n[wsl2]\nkernel=' + kernel + '\n';
      }
      writeFileSync(WSLCONFIG_PATH, content, 'utf8');
      logger.info('wslconfig kernel updated', { path: WSLCONFIG_PATH, kernel });
      res.json({ ok: true, path: WSLCONFIG_PATH, content });
    } catch (e) {
      res.status(500).json({ ok: false, error: String((e as Error)?.message ?? e) });
    }
  });

  // 编译日志：读 WSL 内 /root/build.log 尾部
  app.get('/api/wsl/log', async (req: Request, res: Response) => {
    const lines = Math.max(10, Math.min(500, Number(req.query.lines) || 150));
    try {
      const r = await runCommand(`wsl.exe -d ${WSL_DISTRO} -- tail -n ${lines} ${WSL_BUILD_LOG}`, process.cwd(), 30000);
      res.json({ ok: true, log: (r.stdout || '').trim(), stderr: (r.stderr || '').trim(), code: r.code });
    } catch (e) {
      res.json({ ok: false, error: String((e as Error)?.message ?? e), log: '' });
    }
  });

  // 打开目录：白名单仅允许 H:/wsl 与 WSL 内内核源码目录，防任意路径探测
  app.post('/api/wsl/open-dir', (req: Request, res: Response) => {
    const target = String(bodyOf(req).target ?? '').trim();
    if (!/^(H:[\\/]wsl(?:[\\/][\w. -]+)*|\\\\wsl\.localhost[\\/]Ubuntu-22.04[\\/]root[\\/]linux-7\.3(?:[\\/][\w. -]+)*)$/i.test(target)) {
      res.status(400).json({ ok: false, error: '仅允许打开 H:/wsl 目录或 WSL 内 /root/linux-7.3 源码目录' });
      return;
    }
    try {
      if (process.platform === 'win32') {
        spawn('explorer.exe', [target], { detached: true, stdio: 'ignore' }).unref();
      } else {
        spawn('xdg-open', [target], { detached: true, stdio: 'ignore' }).unref();
      }
      res.json({ ok: true, target });
    } catch (e) {
      res.status(500).json({ ok: false, error: '打开失败: ' + String((e as Error)?.message ?? e) });
    }
  });
}
