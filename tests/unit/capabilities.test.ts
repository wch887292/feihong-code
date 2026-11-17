import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { runCapabilities } from '../../src/cli/cmds/capabilities';
import { parseArgs } from '../../src/cli/commands';

/** 捕获 console.log 输出，测试结束后恢复 */
async function captureStdout(fn: () => Promise<void>): Promise<string> {
  const chunks: string[] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => { chunks.push(args.join(' ')); };
  try {
    await fn();
  } finally {
    console.log = origLog;
  }
  return chunks.join('');
}

describe('capabilities 命令', () => {
  it('默认输出 JSON 合法且不超过 4KB', async () => {
    const output = await captureStdout(() => runCapabilities({ json: true }));
    assert.ok(output.length <= 4096, `输出 ${output.length} 字符应 ≤ 4096`);
    // 真实上下文按 UTF-8 字节计量，中文描述会放大字节数，必须同时守住 4KB 字节上限
    assert.ok(Buffer.byteLength(output, 'utf8') <= 4096, `输出 ${Buffer.byteLength(output, 'utf8')} 字节应 ≤ 4096`);
    const parsed = JSON.parse(output);
    assert.equal(parsed.ok, true);
    assert.ok(Array.isArray(parsed.tools));
    assert.ok(parsed.toolCount > 0);
  });

  it('--tool 返回完整 jsonSchema', async () => {
    const output = await captureStdout(() => runCapabilities({ json: true, toolName: 'read_file' }));
    const parsed = JSON.parse(output);
    assert.equal(parsed.ok, true);
    assert.equal(parsed.toolDetail.name, 'read_file');
    assert.equal(parsed.toolDetail.jsonSchema.type, 'object');
    assert.ok(parsed.toolDetail.jsonSchema.properties);
  });

  it('--query 过滤生效（大小写不敏感）', async () => {
    const output = await captureStdout(() => runCapabilities({ json: true, query: 'READ_FILE' }));
    const parsed = JSON.parse(output);
    assert.equal(parsed.ok, true);
    assert.ok(parsed.matchedCount >= 1);
    assert.ok(parsed.tools.every((t: { name: string }) => t.name.toLowerCase().includes('read_file')));
  });

  it('输出始终为合法 JSON', async () => {
    const output = await captureStdout(() => runCapabilities({ json: true, query: 'file' }));
    const parsed = JSON.parse(output);
    assert.equal(parsed.ok, true);
    assert.ok(Array.isArray(parsed.tools));
  });

  // 回归锁：曾出现函数实现正确但 CLI 参数把 --tool 写成位置参数，导致 toolName 恒为 undefined
  it('CLI 参数 --tool 正确接线到 toolName', () => {
    const parsed = parseArgs(['capabilities', '--json', '--tool', 'read_file']);
    const m = parsed.manage;
    assert.ok(m && m.kind === 'capabilities', '应识别出 capabilities 管理命令');
    if (m?.kind === 'capabilities') {
      assert.equal(m.toolName, 'read_file');
      assert.equal(m.json, true);
    }
  });

  // 回归锁：默认索引若重新塞回完整 description，会立刻撑爆 4KB 上限
  it('默认索引只含 name 与 summary', async () => {
    const output = await captureStdout(() => runCapabilities({ json: true }));
    const parsed = JSON.parse(output);
    for (const t of parsed.tools) {
      assert.deepEqual(Object.keys(t).sort(), ['name', 'summary']);
    }
  });
});
