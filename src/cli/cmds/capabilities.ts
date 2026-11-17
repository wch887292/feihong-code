/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * capabilities 命令：只读能力发现
 *   fhcode capabilities                    → 紧凑索引（工具名 + 单行摘要 + version + catalogVersion）
 *   fhcode capabilities --json             → 同上，JSON 输出
 *   fhcode capabilities --query <关键词>    → 按工具名与 description 大小写不敏感过滤
 *   fhcode capabilities --tool <名称>       → 输出该工具的完整 jsonSchema
 *
 * 语义说明：capabilities 是「能力清单」（当前注册了哪些工具、各自参数 schema），
 * 与 manifest 的「会话检查点内容指纹校验」完全不同。两者不共享任何逻辑。
 *
 * 本命令纯读零副作用：只调用 createDefaultRegistry().definitions()，不执行任何工具，不写文件。
 */
import { createDefaultRegistry } from '../../tools';
import { VERSION } from '../version';
import { createHash } from 'crypto';

export interface CapabilitiesResult {
  ok: boolean;
  version: string;
  catalogVersion: string;
  toolCount: number;
  tools: Array<{
    name: string;
    /** 单行摘要（截取 description 前 56 字符）；默认索引只输出 name + summary */
    summary: string;
  }>;
  /** --tool 模式下的完整 jsonSchema */
  toolDetail?: {
    name: string;
    description: string;
    jsonSchema: Record<string, unknown>;
  };
  /** --query 过滤后的命中数 */
  matchedCount?: number;
}

/** 计算与 scripts/gen-tool-schema.ts 一致的 catalogVersion（name + description + parameters 三项指纹） */
function computeCatalogVersion(): string {
  const reg = createDefaultRegistry();
  const defs = reg.definitions();
  const canonical = defs
    .map((d) => [d.name, d.description, d.parameters])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return 'sha256:' + createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/** 单行摘要：截取 description 前 56 字符，去掉多余空白（紧凑索引需守住 4KB 字节上限） */
function makeSummary(desc: string): string {
  const clean = desc.replace(/\s+/g, ' ').trim();
  return clean.length <= 56 ? clean : clean.slice(0, 53) + '...';
}

export async function runCapabilities(opts: {
  json: boolean;
  query?: string;
  toolName?: string;
}): Promise<void> {
  const reg = createDefaultRegistry();
  const defs = reg.definitions();

  const allTools = defs.map((d) => ({
    name: d.name,
    description: d.description,
    summary: makeSummary(d.description),
  }));

  // --tool 模式：输出单个工具的完整 jsonSchema
  if (opts.toolName) {
    const match = allTools.find((t) => t.name === opts.toolName);
    if (!match) {
      const err: CapabilitiesResult = {
        ok: false,
        version: VERSION,
        catalogVersion: '',
        toolCount: 0,
        tools: [],
      };
      if (opts.json) {
        console.log(JSON.stringify(err, null, 2));
      } else {
        console.log(`未找到工具: ${opts.toolName}`);
        console.log(`可用工具: ${allTools.map((t) => t.name).join(', ')}`);
      }
      process.exitCode = 1;
      return;
    }

    // 从 registry 拿完整 jsonSchema
    const tool = reg.get(opts.toolName);
    const detail = {
      name: opts.toolName,
      description: match.description,
      jsonSchema: tool?.jsonSchema ?? {},
    };

    const result: CapabilitiesResult = {
      ok: true,
      version: VERSION,
      catalogVersion: computeCatalogVersion(),
      toolCount: defs.length,
      tools: [{ name: match.name, summary: match.summary }],
      toolDetail: detail,
    };

    if (opts.json) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      console.log(`工具: ${detail.name}`);
      console.log(`描述: ${detail.description}`);
      console.log(`完整 jsonSchema:`);
      console.log(JSON.stringify(detail.jsonSchema, null, 2));
    }
    return;
  }

  // --query 过滤：按工具名与 description 做大小写不敏感匹配
  let filtered = allTools;
  if (opts.query) {
    const q = opts.query.toLowerCase();
    filtered = allTools.filter(
      (t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q),
    );
  }

  const result: CapabilitiesResult = {
    ok: true,
    version: VERSION,
    catalogVersion: computeCatalogVersion(),
    toolCount: defs.length,
    tools: filtered.map((t) => ({ name: t.name, summary: t.summary })),
    matchedCount: filtered.length,
  };

  if (opts.json) {
    // 紧凑序列化：默认索引必须守住 4KB 字节上限（缩进与完整 description 都会撑爆上下文）
    console.log(JSON.stringify(result));
  } else {
    console.log(`fhcode v${VERSION} 能力清单（${filtered.length} 个工具，目录指纹 ${result.catalogVersion.slice(0, 19)}…）`);
    console.log('');
    for (const t of filtered) {
      console.log(`  ${t.name} — ${t.summary}`);
    }
  }
}
