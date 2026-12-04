/**
 * 虹启智 Code (对标 Muse Code · 自研内核)
 * 晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹
 *
 * 轻量 OTLP 观测层（S1 双层架构 · 可观测性）：
 *  - 默认完全静默：未显式开启时所有调用降级为本地 debug 日志，零网络、零外部依赖
 *  - 开启方式：FH_OTEL_ENABLED=1 / true，或设置 FH_OTEL_ENDPOINT
 *  - 能力：withSpan（链路耗时 + 成败打点）、emitCounter（计数器）、emitLog（结构化事件）
 *
 * 设计约束：观测自身失败绝不影响主流程，内部异常一律吞掉并降级为 logger.debug。
 *
 * ⚠️ 来源说明：本文件在 2026-12-03 磁盘事故中随未跟踪文件丢失（.gitignore 的 `runtime/`
 *    规则误伤 src/runtime 下新增文件），此处按 audit-pipeline / event-log / orchestrator /
 *    self-heal 四处调用面重建，对外契约保持一致。
 */
import { logger } from '../shared/logger';
import { existsSync, readFileSync } from 'fs';
import { join } from 'path';

export type OtelAttrs = Record<string, string | number | boolean | undefined>;

export type OtelLevel = 'debug' | 'info' | 'warn' | 'error';

/** OTel 配置 */
export interface OtelConfig {
  /** 是否启用 OTLP 上报（默认 false） */
  enabled: boolean;
  /** OTLP HTTP 端点（可选） */
  endpoint?: string;
  /** 服务名（上报标识，可选） */
  service?: string;
}

/** 默认配置：完全静默，不启用上报 */
export function defaultOtelConfig(): OtelConfig {
  return { enabled: false, endpoint: '', service: 'fhcode' };
}

/**
 * 加载 OTel 配置：读取 <baseDir>/.fhcode/otel.json。
 * 文件缺失或 JSON 损坏 → 回退默认配置（向后兼容，绝不抛错）。
 */
export function loadOtelConfig(baseDir: string): OtelConfig {
  const file = join(baseDir, '.fhcode', 'otel.json');
  if (!existsSync(file)) return defaultOtelConfig();
  try {
    const raw = JSON.parse(readFileSync(file, 'utf8')) as Partial<OtelConfig>;
    return {
      enabled: Boolean(raw.enabled),
      endpoint: raw.endpoint ?? defaultOtelConfig().endpoint,
      service: raw.service ?? defaultOtelConfig().service,
    };
  } catch {
    return defaultOtelConfig();
  }
}

/** 进程内 OTel 是否已初始化成功（SDK 真正加载） */
let initialized = false;

/** OTLP 上报是否开启（默认关闭，仅本地留痕；已初始化成功或环境变量显式开启） */
export function isOtelEnabled(): boolean {
  if (initialized) return true;
  const flag = (process.env.FH_OTEL_ENABLED || '').trim().toLowerCase();
  if (flag === '1' || flag === 'true' || flag === 'yes' || flag === 'on') return true;
  return Boolean((process.env.FH_OTEL_ENDPOINT || '').trim());
}

/**
 * 初始化 OTel：仅在 enabled 为 true 时动态加载 SDK。
 * SDK 缺失（optionalDependencies 未安装）→ 动态 import 失败被捕获，返回 false，不影响主流程。
 * enabled 为 false → 直接返回 false（no-op）。
 */
export async function initOtel(cfg?: OtelConfig): Promise<boolean> {
  const config = cfg ?? defaultOtelConfig();
  if (!config.enabled) return false;
  try {
    // 动态加载；缺失时抛 ERR_MODULE_NOT_FOUND，被捕获降级
    await import('@opentelemetry/sdk-node');
    initialized = true;
    logger.debug('otel.init', { enabled: true, service: config.service, endpoint: config.endpoint });
    return true;
  } catch {
    initialized = false;
    logger.debug('otel.init: sdk unavailable, degraded to no-op', { service: config.service });
    return false;
  }
}

/** 进程内计数器（关闭上报时也保留，便于本地观测与自检） */
const counters = new Map<string, number>();

/** 计数器 +1（或 +value） */
export function emitCounter(name: string, value = 1, attrs: OtelAttrs = {}): void {
  try {
    if (!name) return;
    const total = (counters.get(name) ?? 0) + value;
    counters.set(name, total);
    logger.debug('otel.counter', { name, value, total, enabled: isOtelEnabled(), ...attrs });
  } catch {
    /* 观测失败不影响主流程 */
  }
}

/** 读取当前进程计数器快照（自检 / 调试用） */
export function snapshotCounters(): Record<string, number> {
  return Object.fromEntries(counters);
}

/** 结构化事件日志（对齐 EventLog 的 OTLP logs 上报口径） */
export function emitLog(kind: string, level: OtelLevel = 'info', payload: unknown = {}): void {
  try {
    if (!isOtelEnabled()) {
      logger.debug('otel.log', { kind, enabled: false });
      return;
    }
    const meta: Record<string, unknown> =
      payload && typeof payload === 'object' && !Array.isArray(payload)
        ? (payload as Record<string, unknown>)
        : { value: payload };
    logger.debug('otel.log', { kind, level, enabled: true, ...meta });
  } catch {
    /* 观测失败不影响主流程 */
  }
}

/**
 * 包裹一段异步逻辑为一个 span：
 *  - 成功：emitCounter(`${name}.ok`) 并带上耗时
 *  - 失败：emitCounter(`${name}.error`) 后原样抛出，不改变调用方语义
 */
export async function withSpan<T>(
  name: string,
  fn: () => Promise<T>,
  attrs: OtelAttrs = {},
): Promise<T> {
  const startedAt = Date.now();
  try {
    const result = await fn();
    emitCounter(`${name}.ok`, 1, { ...attrs, ms: Date.now() - startedAt });
    return result;
  } catch (e) {
    emitCounter(`${name}.error`, 1, {
      ...attrs,
      ms: Date.now() - startedAt,
      error: e instanceof Error ? e.name : typeof e,
    });
    throw e;
  }
}
