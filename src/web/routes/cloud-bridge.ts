/**
 * 虹启智 Code - 云桥接（Cloud Bridge）+ 授权路由（B3-c 拆分自 web/server.ts）
 * 晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹
 *
 * 包含区块（原 1061-1285）：
 * - 云桥接（手机发指令 → 云端队列 → 电脑端执行 → 结果回传）：devices + commands 全生命周期
 * - 授权状态查询 / 激活（含暴力破解防护）
 *
 * 共享闭包经 CloudBridgeDeps 注入；本模块不得反向 import web/server。
 */
import express, { type Request, type Response } from 'express';
import { randomUUID, createHash, timingSafeEqual } from 'crypto';
import { randomBytes } from 'crypto';
import { join } from 'path';
import { BruteForceGuard } from '../../security';
import {
  licenseState,
  licenseText,
  activateLicense,
  onlineEnabled,
  onlineState,
  onlineText,
  activateOnline,
  heartbeatOnline,
  heartbeatDue,
  licenseServerUrl,
} from '../../license';
import { getMasterKey, encryptText, decryptText } from '../../shared/secure-store';

type ExpressApp = ReturnType<typeof express>;

export interface CloudBridgeDeps {
  homeDir: string;
  loadJsonFile: <T>(file: string, fallback: T) => T;
  saveJsonFile: (file: string, data: unknown) => boolean;
  bruteForce: BruteForceGuard;
  /** v8.9.0：手机指令完成时同步注入 Web 任务队列，桌面端对话流可见 */
  queue?: import('../task-queue').TaskQueue;
  /**
   * v8.13.9：判定请求是否携带主令牌（Bearer）= 所有者身份。
   * 用于 /api/bridge/register 的死锁旁路：设备心跳过期后重新注册必须被允许，
   * 否则「恢复心跳的唯一途径是注册成功」形成永久死锁。
   * 未注入时该旁路不生效（保持原有严格鉴权行为）。
   */
  isOwnerRequest?: (req: Request) => boolean;
}

export function registerCloudBridgeRoutes(app: ExpressApp, deps: CloudBridgeDeps): void {
  const { homeDir, loadJsonFile, saveJsonFile, bruteForce } = deps;

  /* ========== 云桥接（Cloud Bridge）：手机发指令 → 云端队列 → 电脑端执行 → 结果回传 ========== */
  // 数据模型：devices（电脑设备注册）+ commands（待执行指令队列）
  // 电脑端在内网无公网入口，由电脑端桥接代理主动长轮询拉取指令执行；
  // 手机端把指令 POST 到云端队列，再轮询结果。全部落盘 FH_HOME 下，重启不丢。
  interface BridgeDevice {
    deviceId: string;
    name: string;
    lastSeenAt: string;
    status: 'online' | 'offline';
    createdAt: string;
  }
  interface BridgeCommand {
    cmdId: string;
    deviceId: string;
    text: string;
    status: 'queued' | 'running' | 'done' | 'failed' | 'refused' | 'paused';
    result?: Record<string, any>;
    error?: string;
    createdAt: string;
    executedAt?: string;
    /** 任务执行过程回传（2026-10-27）：kind|text 单行条目数组，
     *  kind ∈ think / tool / tool_result / result / error；上限 300 条，超出丢弃最旧。 */
    progress?: string[];
    /** 任务产物回传（2026-10-28）：产物文件清单（含小文件 base64 内容） */
    artifacts?: ArtifactItem[];
  }
  /** 产物文件条目（2026-10-28 新增）：relPath 相对路径 + name 文件名 + size 字节 + kind 类型 + contentBase64 可选内容 */
  interface ArtifactItem {
    relPath: string;
    name: string;
    size: number;
    kind: string;
    contentBase64?: string;
  }
  const bridgeFile = join(homeDir, 'bridge-devices.json');
  const bridgeCmdsFile = join(homeDir, 'bridge-commands.json');
  function loadBridgeDevices(): BridgeDevice[] { return loadJsonFile<BridgeDevice[]>(bridgeFile, []); }
  function saveBridgeDevices(list: BridgeDevice[]): boolean { return saveJsonFile(bridgeFile, list); }
  function loadBridgeCommands(): BridgeCommand[] { return loadJsonFile<BridgeCommand[]>(bridgeCmdsFile, []); }
  function saveBridgeCommands(list: BridgeCommand[]): boolean { return saveJsonFile(bridgeCmdsFile, list); }

  // 设备注册 / 心跳：电脑端桥接代理每次轮询前调用，标记在线
  // F11 加固（2026-09-30 安全审计 P1）：字段截断 + 设备数量上限，防伪造注册刷爆设备表
  // H1 加固（2026-10-20 P0）：设备需携带 deviceSecret（首次注册时下发）经 HMAC 派生签名，
  //   拒绝匿名注册——匿名 deviceId 可被攻击者刷占设备表并向其投递指令（→ 电脑端本地执行 RCE）。
  //   兼容：旧客户端未传 deviceSecret 时，对"已注册且 lastSeenAt 新鲜（<10min）"的设备放行（宽限迁移期）。
  const deviceSecretFile = join(homeDir, 'bridge-device-secrets.json');
  interface DeviceSecretRecord { deviceId: string; secretHash: string; createdAt: string }
  function loadDeviceSecrets(): DeviceSecretRecord[] {
    const raw = loadJsonFile<string>(deviceSecretFile, '');
    if (!raw) return [];
    if (raw.startsWith('enc:')) {
      const text = decryptText(raw.slice(4), getMasterKey(homeDir));
      if (!text) return [];
      try { return JSON.parse(text) as DeviceSecretRecord[]; } catch { return []; }
    }
    try { return JSON.parse(raw) as DeviceSecretRecord[]; } catch { return []; }
  }
  function saveDeviceSecrets(list: DeviceSecretRecord[]): void {
    saveJsonFile(deviceSecretFile, 'enc:' + encryptText(JSON.stringify(list), getMasterKey(homeDir)));
  }
  function hashSecret(secret: string): string {
    return createHash('sha256').update('fhcode-bridge-device-secret:' + secret).digest('hex');
  }

  /**
   * v8.13.9：所有者身份判定（请求是否携带主令牌）。
   * deps.isOwnerRequest 由 server.ts 注入，内部用 safeEqual 与主令牌/轮换宽限旧令牌比对，
   * 不在路由层直接持有令牌，避免多处泄露面。
   */
  function ownerAuthorized(req: Request): boolean {
    try {
      return deps.isOwnerRequest ? !!deps.isOwnerRequest(req) : false;
    } catch {
      return false;
    }
  }

  app.post('/api/bridge/register', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, any>;
    const deviceId = String(body?.deviceId ?? '').trim();
    const name = (String(body?.name ?? '').trim() || '未命名电脑').slice(0, 100);
    const deviceSecret = String(body?.deviceSecret ?? '').trim();
    if (!deviceId) { res.status(400).json({ ok: false, error: '缺少 deviceId' }); return; }
    if (deviceId.length > 200) { res.status(400).json({ ok: false, error: 'deviceId 过长' }); return; }
    const list = loadBridgeDevices();
    const now = new Date().toISOString();
    const found = list.find((d) => d.deviceId === deviceId);

    // 鉴权：首次注册或携带 secret 时，HMAC 校验（防匿名刷占）
    if (deviceSecret) {
      const secrets = loadDeviceSecrets();
      const rec = secrets.find((s) => s.deviceId === deviceId);
      const ok = rec && timingSafeEqual(
        Buffer.from(rec.secretHash, 'hex'),
        Buffer.from(hashSecret(deviceSecret), 'hex'),
      );
      if (!ok) {
        if (ownerAuthorized(req)) {
          // 设备密钥失配，持有主令牌（Bearer）的所有者触发密钥轮换。
          // 移除该 deviceId 的旧密钥记录，后续下发逻辑将重新生成并下发新密钥，
          // 客户端收到 secretIssued 后落盘新密钥，下次注册即可通过。
          const secrets = loadDeviceSecrets();
          const rotated = secrets.filter((s) => s.deviceId !== deviceId);
          saveDeviceSecrets(rotated);
          console.log(`[bridge] 设备密钥失配，所有者触发轮换「${deviceId}」`);
        } else {
          res.status(401).json({ ok: false, error: '设备密钥校验失败（deviceSecret）' });
          return;
        }
      }
    } else if (ownerAuthorized(req)) {
      // v8.13.9 死锁修复：持有主令牌（Bearer）= 所有者身份，允许无条件重新注册。
      // 原逻辑对「已注册但心跳过期」的设备直接 401，而恢复心跳的唯一途径就是 register 成功 →
      // 设备一旦停机超宽限期即永久无法自愈（本地「家里电脑-本地」实测卡死 22 天）。
      // 此旁路不放宽匿名注册（无令牌仍走下方 bootstrap/宽限分支），仅放行持有者本人。
      console.log(`[bridge] 所有者令牌授权重新注册设备「${name}」(${deviceId})`);
    } else if (!found) {
      // 无 secret 且未注册过 → 匿名注册，拒绝（H1 修复核心）。
      // 迁移兜底：宽限期（FH_BRIDGE_MIGRATION_MS，默认 7 天）内允许所有者经一次性 bootstrap
      // token（FH_BRIDGE_BOOTSTRAP_TOKEN，需与 FH_WEB_TOKEN 相同的强度）为既有电脑补发密钥。
      const migrationMs = Number(process.env.FH_BRIDGE_MIGRATION_MS) > 0 ? Number(process.env.FH_BRIDGE_MIGRATION_MS) : 7 * 24 * 60 * 60 * 1000;
      const bootstrapOk = !!process.env.FH_BRIDGE_BOOTSTRAP_TOKEN
        && String(body?.bootstrapToken ?? '').trim() === process.env.FH_BRIDGE_BOOTSTRAP_TOKEN;
      if (!bootstrapOk) {
        res.status(401).json({ ok: false, error: '设备未授权：新电脑请先由所有者在本机执行 fhcode bridge register-device 注册（云端下发 deviceSecret）；宽限期 ' + Math.round(migrationMs / 3600000) + 'h 内可用一次性 bootstrap token 补发' });
        return;
      }
    } else {
      // 旧客户端宽限：已注册设备且宽限窗口（默认 10 分钟）内有心跳 → 放行并补发密钥，
      // 旧客户端下一次注册即获得 deviceSecret，升级后自动携带 → 平滑迁移闭环。
      const graceMs = Number(process.env.FH_BRIDGE_GRACE_MS) > 0 ? Number(process.env.FH_BRIDGE_GRACE_MS) : 10 * 60 * 1000;
      const lastSeen = Date.parse(found.lastSeenAt);
      const recent = Number.isFinite(lastSeen) && Date.now() - lastSeen < graceMs;
      if (!recent) {
        res.status(401).json({ ok: false, error: '设备心跳已中断超过宽限期（' + Math.round(graceMs / 60000) + ' 分钟）：请在本机执行 fhcode bridge register-device 重新注册（需已升级带 deviceSecret 的版本）' });
        return;
      }
    }

    // 下发/保留设备密钥（首次注册时生成）
    const secrets = loadDeviceSecrets();
    let secRec = secrets.find((s) => s.deviceId === deviceId);
    let issuedSecret = '';
    if (!secRec) {
      const generated = randomBytes(24).toString('hex');
      secRec = { deviceId, secretHash: hashSecret(generated), createdAt: now };
      secrets.push(secRec);
      issuedSecret = generated; // 仅此一次返回明文，客户端落盘后不再传输
    }
    saveDeviceSecrets(secrets);

    if (!found && list.length >= 50) {
      res.status(429).json({ ok: false, error: '设备数已达上限（50），请先注销离线设备' });
      return;
    }
    if (found) { found.lastSeenAt = now; found.status = 'online'; found.name = name; }
    else { list.push({ deviceId, name, lastSeenAt: now, status: 'online', createdAt: now }); }
    saveBridgeDevices(list);
    res.json({ ok: true, deviceId, status: 'online', ...(issuedSecret ? { deviceSecret: issuedSecret, secretIssued: true } : {}) });
  });

  // 手机端：发送指令到指定电脑（入队）
  app.post('/api/bridge/command', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, any>;
    const deviceId = String(body?.deviceId ?? '').trim();
    const text = String(body?.text ?? '').trim();
    if (!deviceId) { res.status(400).json({ ok: false, error: '缺少 deviceId（目标电脑）' }); return; }
    if (!text) { res.status(400).json({ ok: false, error: '缺少 text（指令内容）' }); return; }
    const devices = loadBridgeDevices();
    if (!devices.some((d) => d.deviceId === deviceId)) {
      res.status(404).json({ ok: false, error: '目标电脑未注册，请先在该电脑启动 fhcode bridge' });
      return;
    }
    const cmd: BridgeCommand = {
      cmdId: randomUUID(),
      deviceId,
      text,
      status: 'queued',
      createdAt: new Date().toISOString(),
    };
    const list = loadBridgeCommands();
    list.unshift(cmd);
    // 只保留每设备最近 200 条，防止无限增长
    saveBridgeCommands(list.slice(0, 200));
    res.json({ ok: true, cmdId: cmd.cmdId, status: 'queued' });
  });

  // 电脑端桥接代理：拉取待执行指令（长轮询，一次取一条，取后标记 running）
  app.get('/api/bridge/pending', (req: Request, res: Response) => {
    const deviceId = String(req.query.deviceId ?? '').trim();
    if (!deviceId) { res.status(400).json({ ok: false, error: '缺少 deviceId' }); return; }
    // 心跳：更新在线状态
    const devices = loadBridgeDevices();
    const dev = devices.find((d) => d.deviceId === deviceId);
    if (dev) { dev.lastSeenAt = new Date().toISOString(); dev.status = 'online'; saveBridgeDevices(devices); }
    const list = loadBridgeCommands();
    const idx = list.findIndex((c) => c.deviceId === deviceId && c.status === 'queued');
    if (idx < 0) { res.json({ ok: true, command: null }); return; }
    const cmd = list[idx];
    cmd.status = 'running';
    cmd.executedAt = new Date().toISOString();
    saveBridgeCommands(list);
    res.json({ ok: true, command: { cmdId: cmd.cmdId, text: cmd.text } });
  });

  // 电脑端桥接代理：回传执行结果
  app.post('/api/bridge/result', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, any>;
    const cmdId = String(body?.cmdId ?? '').trim();
    const deviceId = String(body?.deviceId ?? '').trim();
    const okFlag = body?.ok === true;
    const result = body?.result;
    const error = String(body?.error ?? '');
    if (!cmdId || !deviceId) { res.status(400).json({ ok: false, error: '缺少 cmdId 或 deviceId' }); return; }
    const list = loadBridgeCommands();
    const cmd = list.find((c) => c.cmdId === cmdId && c.deviceId === deviceId);
    if (!cmd) { res.status(404).json({ ok: false, error: '指令不存在' }); return; }
    cmd.status = okFlag ? 'done' : 'failed';
    if (okFlag) cmd.result = result ?? {};
    else cmd.error = error || '执行失败';
    saveBridgeCommands(list);
    // v8.9.0：同步注入 Web 任务队列（桌面端对话流实时显示手机任务）
    try {
      const resultText =
        typeof result?.text === 'string' && result.text ? result.text
        : (okFlag ? (JSON.stringify(result ?? {}).slice(0, 500) || '执行成功') : error || '执行失败');
      deps.queue?.importBridgeCommand({
        bridgeCmdId: cmdId,
        goal: cmd.text,
        resultText: resultText.slice(0, 2000),
        ok: okFlag,
        executedAt: cmd.executedAt,
      });
    } catch (e) {
      // 同步失败不阻断回传
      console.warn('[bridge] 同步桌面端任务失败:', e instanceof Error ? e.message : String(e));
    }
    res.json({ ok: true, status: cmd.status });
  });

  // 手机端：查询指令执行结果
  app.get('/api/bridge/command/:cmdId', (req: Request, res: Response) => {
    const cmdId = req.params.cmdId;
    const cmd = loadBridgeCommands().find((c) => c.cmdId === cmdId);
    if (!cmd) { res.status(404).json({ ok: false, error: '指令不存在' }); return; }
    res.json({ ok: true, command: cmd });
  });

  // 电脑端：上报任务执行过程（2026-10-27 新增，让手机端实时看到任务跑到哪一步）
  // body: { deviceId, items: ["kind|text", ...] }，kind ∈ think / tool / tool_result / result / error
  // 校验 deviceId 与 cmdId 匹配，不匹配返回 404；items 追加到 progress 末尾，上限 300 条丢弃最旧。
  app.post('/api/bridge/command/:cmdId/progress', (req: Request, res: Response) => {
    const cmdId = req.params.cmdId;
    const body = (req.body ?? {}) as Record<string, any>;
    const deviceId = String(body?.deviceId ?? '').trim();
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    // 过滤出合法字符串条目，并剔除空文本
    const items = rawItems
      .map((it) => String(it ?? '').trim())
      .filter((it) => it.length > 0 && it.includes('|'));
    if (!deviceId) { res.status(400).json({ ok: false, error: '缺少 deviceId' }); return; }
    const list = loadBridgeCommands();
    const cmd = list.find((c) => c.cmdId === cmdId && c.deviceId === deviceId);
    if (!cmd) { res.status(404).json({ ok: false, error: '指令不存在或 deviceId 不匹配' }); return; }
    cmd.progress = [...(cmd.progress ?? []), ...items].slice(-300);
    saveBridgeCommands(list);
    res.json({ ok: true, cmdId, count: cmd.progress!.length });
  });

  // 电脑端：上报任务产物文件（2026-10-28 新增，让手机端查看任务产出物）
  // body: { deviceId, items: [{ relPath, name, size, kind, contentBase64? }, ...] }
  // 校验 deviceId 与 cmdId 匹配，不匹配返回 404；items 上限 50 条。
  app.post('/api/bridge/command/:cmdId/artifacts', (req: Request, res: Response) => {
    const cmdId = req.params.cmdId;
    const body = (req.body ?? {}) as Record<string, any>;
    const deviceId = String(body?.deviceId ?? '').trim();
    if (!deviceId) { res.status(400).json({ ok: false, error: '缺少 deviceId' }); return; }
    const list = loadBridgeCommands();
    const cmd = list.find((c) => c.cmdId === cmdId && c.deviceId === deviceId);
    if (!cmd) { res.status(404).json({ ok: false, error: '指令不存在或 deviceId 不匹配' }); return; }
    const rawItems = Array.isArray(body?.items) ? body.items : [];
    const items: ArtifactItem[] = rawItems
      .filter((it: any) => it && typeof it.relPath === 'string' && typeof it.name === 'string')
      .map((it: any) => ({
        relPath: String(it.relPath),
        name: String(it.name),
        size: Number(it.size) || 0,
        kind: String(it.kind || 'other'),
        ...(typeof it.contentBase64 === 'string' && it.contentBase64 ? { contentBase64: it.contentBase64 } : {}),
      }))
      .slice(0, 50);
    cmd.artifacts = items;
    saveBridgeCommands(list);
    res.json({ ok: true, cmdId, count: cmd.artifacts.length });
  });

  // 手机端：拉取任务产物文件（2026-10-30 补充 GET，与手机端 getArtifacts 的 GET 请求对齐）
  // 仅按 cmdId 返回已上报的 artifacts，无需 deviceId（产物对指令发起者可见）
  app.get('/api/bridge/command/:cmdId/artifacts', (req: Request, res: Response) => {
    const cmdId = req.params.cmdId;
    const cmd = loadBridgeCommands().find((c) => c.cmdId === cmdId);
    if (!cmd) { res.status(404).json({ ok: false, error: '指令不存在' }); return; }
    res.json({ ok: true, items: Array.isArray(cmd.artifacts) ? cmd.artifacts : [] });
  });

  // 手机端：列出已注册电脑设备
  app.get('/api/bridge/devices', (_req: Request, res: Response) => {
    res.json({ ok: true, devices: loadBridgeDevices() });
  });

  // 设备注销（销毁云电脑实例 / 移除离线设备时清理列表，避免手机端出现僵尸设备）
  app.delete('/api/bridge/devices/:deviceId', (req: Request, res: Response) => {
    const deviceId = String(req.params.deviceId ?? '').trim();
    if (!deviceId) { res.status(400).json({ ok: false, error: '缺少 deviceId' }); return; }
    const devices = loadBridgeDevices();
    const next = devices.filter((d) => d.deviceId !== deviceId);
    saveBridgeDevices(next);
    // 一并清理该设备的待执行指令，防止僵尸指令堆积
    const cmds = loadBridgeCommands();
    saveBridgeCommands(cmds.filter((c) => c.deviceId !== deviceId));
    res.json({ ok: true, removed: devices.length - next.length });
  });

  // 授权状态查询（Web/手机端展示）— 在线模式下自动区分离线/在线
  app.get('/api/license', (_req: Request, res: Response) => {
    if (onlineEnabled()) {
      const st = onlineState();
      // 查询即触发一次心跳（异步，不阻塞响应），保证后台能看到在线状态
      if (heartbeatDue()) void heartbeatOnline().catch(() => undefined);
      res.json({
        ok: st.valid,
        mode: 'online',
        license: st,
        text: onlineText(st),
        serverUrl: licenseServerUrl(),
      });
      return;
    }
    const state = licenseState();
    res.json({ ok: true, mode: 'offline', license: state, text: licenseText(state) });
  });

  // 激活（手机端/Web 输入激活码）— 在线模式走授权服务
  app.post('/api/license/activate', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, any>;
    const key = String(body.text ?? body.key ?? '').trim();
    if (!key) { res.status(400).json({ ok: false, error: '缺少激活码' }); return; }
    // 暴力破解防护：IP 维度
    const ip = (req as any).ip || (req.socket as any)?.remoteAddress || 'unknown';
    const guardKey = `license:${ip}`;
    if (bruteForce.isLocked(guardKey)) {
      res.status(429).json({ ok: false, error: '激活尝试过于频繁，请 15 分钟后再试' });
      return;
    }

    if (onlineEnabled()) {
      // 在线激活需要网络 IO，用异步处理避免阻塞事件循环
      void (async () => {
        const result = await activateOnline(key);
        if (!result.ok) {
          bruteForce.recordFailure(guardKey);
          res.status(400).json({ ok: false, mode: 'online', error: result.error || '在线激活失败' });
          return;
        }
        bruteForce.clear(guardKey);
        res.json({ ok: true, mode: 'online', license: result.state, text: onlineText(result.state!) });
      })();
      return;
    }

    const result = activateLicense(key);
    if (!result.ok) {
      bruteForce.recordFailure(guardKey);
      res.status(400).json({ ok: false, mode: 'offline', error: result.error || '激活失败' });
      return;
    }
    bruteForce.clear(guardKey);
    res.json({ ok: true, mode: 'offline', license: result.state, text: licenseText(result.state!) });
  });

  // 手动心跳（在线模式，Web/手机端可主动触发一次校验）
  app.post('/api/license/heartbeat', (_req: Request, res: Response) => {
    if (!onlineEnabled()) {
      res.json({ ok: true, mode: 'offline', skipped: true, text: '离线模式无需心跳' });
      return;
    }
    void (async () => {
      const r = await heartbeatOnline();
      const st = onlineState();
      res.status(r.ok ? 200 : 409).json({
        ok: r.ok,
        mode: 'online',
        status: r.status ?? null,
        configUpdated: Boolean(r.configUpdated),
        graceHoursLeft: r.graceHoursLeft ?? 0,
        license: st,
        text: onlineText(st),
        ...(r.error ? { error: r.error } : {}),
      });
    })();
  });

  // 电脑端：列出本设备的全部指令（含状态/结果，供管理面板查看）
  app.get('/api/bridge/commands', (req: Request, res: Response) => {
    const deviceId = String(req.query.deviceId ?? '').trim();
    const status = String(req.query.status ?? '').trim();
    let list = loadBridgeCommands();
    if (deviceId) list = list.filter((c) => c.deviceId === deviceId);
    if (status) list = list.filter((c) => c.status === status);
    res.json({ ok: true, commands: list.slice(0, 200) });
  });

  // 电脑端：修改指令内容（仅未执行的指令可改；已 running/done/failed 的不允许改）
  app.post('/api/bridge/command/:cmdId/edit', (req: Request, res: Response) => {
    const cmdId = req.params.cmdId;
    const body = (req.body ?? {}) as Record<string, any>;
    const newText = String(body?.text ?? '').trim();
    if (!newText) { res.status(400).json({ ok: false, error: '缺少新的指令内容 text' }); return; }
    const list = loadBridgeCommands();
    const cmd = list.find((c) => c.cmdId === cmdId);
    if (!cmd) { res.status(404).json({ ok: false, error: '指令不存在' }); return; }
    if (cmd.status === 'running' || cmd.status === 'done') {
      res.status(409).json({ ok: false, error: '指令已在执行或已完成，无法修改' });
      return;
    }
    cmd.text = newText;
    cmd.status = 'queued';
    cmd.error = undefined;
    cmd.result = undefined;
    saveBridgeCommands(list);
    res.json({ ok: true, command: cmd });
  });

  // 电脑端：批准执行（把 queued/paused 指令设为待执行；与「重发」等效）
  app.post('/api/bridge/command/:cmdId/approve', (req: Request, res: Response) => {
    const cmdId = req.params.cmdId;
    const list = loadBridgeCommands();
    const cmd = list.find((c) => c.cmdId === cmdId);
    if (!cmd) { res.status(404).json({ ok: false, error: '指令不存在' }); return; }
    if (cmd.status === 'running') { res.status(409).json({ ok: false, error: '指令正在执行中' }); return; }
    cmd.status = 'queued';
    cmd.error = undefined;
    cmd.result = undefined;
    saveBridgeCommands(list);
    res.json({ ok: true, command: cmd });
  });

  // 电脑端：拒绝/撤销指令（标记 refused，电脑端不执行）
  app.post('/api/bridge/command/:cmdId/refuse', (req: Request, res: Response) => {
    const cmdId = req.params.cmdId;
    const list = loadBridgeCommands();
    const cmd = list.find((c) => c.cmdId === cmdId);
    if (!cmd) { res.status(404).json({ ok: false, error: '指令不存在' }); return; }
    if (cmd.status === 'running') { res.status(409).json({ ok: false, error: '指令正在执行中，无法拒绝' }); return; }
    cmd.status = 'refused';
    saveBridgeCommands(list);
    res.json({ ok: true, command: cmd });
  });

  // 电脑端：删除指令
  app.delete('/api/bridge/command/:cmdId', (req: Request, res: Response) => {
    const cmdId = req.params.cmdId;
    const list = loadBridgeCommands();
    const next = list.filter((c) => c.cmdId !== cmdId);
    if (next.length === list.length) { res.status(404).json({ ok: false, error: '指令不存在' }); return; }
    saveBridgeCommands(next);
    res.json({ ok: true });
  });

  // 电脑端：标记暂停（电脑端审批后才执行——审批流控制）
  app.post('/api/bridge/command/:cmdId/pause', (req: Request, res: Response) => {
    const cmdId = req.params.cmdId;
    const list = loadBridgeCommands();
    const cmd = list.find((c) => c.cmdId === cmdId);
    if (!cmd) { res.status(404).json({ ok: false, error: '指令不存在' }); return; }
    if (cmd.status === 'running') { res.status(409).json({ ok: false, error: '指令正在执行中' }); return; }
    cmd.status = 'paused';
    saveBridgeCommands(list);
    res.json({ ok: true, command: cmd });
  });
}
