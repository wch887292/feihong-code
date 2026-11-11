/**
 * 工具目录指纹（catalogVersion）回归测试
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * 背景（2026-11 描述盲区修复）：
 *  catalogVersion 原先只对「name + parameters」做 sha256，
 *  导致仅修改工具 description（模型看到的提示文案）不会让指纹变化，
 *  客户端/服务端缓存的目录与运行时注册表在文案层面漂移时无法被检测。
 *  现改为 name + description + parameters 三项参与指纹，
 *  且 scripts/gen-tool-schema.ts 与 scripts/verify-tool-catalog.ts 两处算法必须完全一致。
 *
 * 覆盖：
 *  1. 两处脚本的 canonical 算法逐字符一致，且均包含 description
 *  2. 仅修改某工具 description 时 catalogVersion 必然变化
 *  3. tool-schema.json 的 catalogVersion 与运行时注册表按新算法重算一致
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { createDefaultRegistry } from '../../src/tools';

const root = join(__dirname, '..', '..');
const read = (p: string) => readFileSync(join(root, p), 'utf8');

/** 与两处脚本一致的 canonical 指纹算法（name + description + parameters） */
function computeCatalogVersion(
  tools: Array<{ name: string; description: string; parameters: unknown }>,
): string {
  const canonical = tools
    .map((t) => [t.name, t.description, t.parameters])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return 'sha256:' + createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

test('canonical 算法：gen-tool-schema.ts 与 verify-tool-catalog.ts 必须完全一致且含 description', () => {
  const genSrc = read('scripts/gen-tool-schema.ts');
  const verifySrc = read('scripts/verify-tool-catalog.ts');

  const extract = (src: string) => {
    const m = src.match(/const canonical = tools[\s\S]*?\);/);
    assert.ok(m, '脚本中找不到 canonical 计算块');
    return m[0].replace(/\s+/g, ' ').trim();
  };

  const genBlock = extract(genSrc);
  const verifyBlock = extract(verifySrc);
  assert.equal(genBlock, verifyBlock, '两处脚本的 canonical 算法不一致');
  assert.match(genBlock, /\[t\.name,\s*t\.description,\s*t\.parameters\]/, 'canonical 必须包含 description');
});

test('catalogVersion：仅修改某工具 description 时指纹必然变化', () => {
  const tools = createDefaultRegistry().definitions().map((d) => ({
    name: d.name,
    description: d.description,
    parameters: d.parameters,
  }));
  assert.ok(tools.length > 0, '运行时注册表不应为空');

  const base = computeCatalogVersion(tools);
  assert.match(base, /^sha256:[0-9a-f]{64}$/);

  const mutated = tools.map((t) => ({ ...t }));
  const target = mutated.find((t) => t.name === 'write_file') ?? mutated[0];
  target.description = target.description + '（仅描述变更，入参不变）';

  const after = computeCatalogVersion(mutated);
  assert.notEqual(after, base, '仅改 description 时 catalogVersion 必须变化');
});

test('tool-schema.json：catalogVersion 与运行时注册表按新算法重算一致', () => {
  const schema = JSON.parse(read('tool-schema.json')) as {
    catalogVersion?: string;
    tools: Array<{ name: string; description: string; parameters: unknown }>;
  };
  assert.ok(schema.catalogVersion, 'tool-schema.json 缺少 catalogVersion');

  const runtime = createDefaultRegistry().definitions().map((d) => ({
    name: d.name,
    description: d.description,
    parameters: d.parameters,
  }));
  assert.equal(schema.tools.length, runtime.length, 'tool-schema.json 工具数与运行时不一致');
  assert.equal(schema.catalogVersion, computeCatalogVersion(runtime), 'catalogVersion 与运行时重算不一致（请重新生成）');
});
