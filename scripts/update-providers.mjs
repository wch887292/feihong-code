#!/usr/bin/env node
/**
 * 虹启智咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹
 * 用于备份并更新 .env 中的 FH_PROVIDERS 配置
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ENV_PATH = 'H:/feihong-code/.env';
const BACKUP_PREFIX = 'H:/feihong-code/.env.bak-81b-';

// 5 个新 provider 配置
const NEW_PROVIDERS = [
  { id: '81b-gpt-5.6-sol', type: 'openai-compatible', baseURL: 'https://81b.net/v1', model: 'gpt-5.6-sol', tags: ['chat', 'code-gen', 'reasoning'], costPer1k: 0, apiKeyEnv: 'FHC_81B_API_KEY' },
  { id: '81b-codex-auto-review', type: 'openai-compatible', baseURL: 'https://81b.net/v1', model: 'codex-auto-review', tags: ['chat', 'code-gen', 'reasoning'], costPer1k: 0, apiKeyEnv: 'FHC_81B_API_KEY' },
  { id: '81b-gpt-6.1-sol', type: 'openai-compatible', baseURL: 'https://81b.net/v1', model: 'gpt-6.1-sol', tags: ['chat', 'code-gen', 'reasoning'], costPer1k: 0, apiKeyEnv: 'FHC_81B_API_KEY' },
  { id: '81b-gpt-6-astra', type: 'openai-compatible', baseURL: 'https://81b.net/v1', model: 'gpt-6-astra', tags: ['chat', 'code-gen', 'reasoning'], costPer1k: 0, apiKeyEnv: 'FHC_81B_API_KEY' },
  { id: '81b-gpt-6-sol', type: 'openai-compatible', baseURL: 'https://81b.net/v1', model: 'gpt-6-sol', tags: ['chat', 'code-gen', 'reasoning'], costPer1k: 0, apiKeyEnv: 'FHC_81B_API_KEY' }
];

function main() {
  // 读取 .env 文件
  const envContent = fs.readFileSync(ENV_PATH, 'utf8');
  const lines = envContent.split('\n');
  
  // 找到 FH_PROVIDERS 行
  let providersLineIndex = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].startsWith('FH_PROVIDERS=')) {
      providersLineIndex = i;
      break;
    }
  }
  
  if (providersLineIndex === -1) {
    console.error('❌ 未找到 FH_PROVIDERS 行');
    process.exit(1);
  }
  
  // 解析现有 providers
  const providersLine = lines[providersLineIndex];
  const jsonStr = providersLine.substring('FH_PROVIDERS='.length);
  let providers = JSON.parse(jsonStr);
  
  // 幂等：删除所有 id 以 81b- 开头的旧项
  const initialCount = providers.length;
  providers = providers.filter(p => !p.id.startsWith('81b-'));
  const removedCount = initialCount - providers.length;
  console.log(`📝 已移除 ${removedCount} 个旧的 81b-* provider`);
  
  // 追加 5 个新 provider
  providers.push(...NEW_PROVIDERS);
  console.log(`✅ 已追加 5 个新 provider`);
  
  // 创建备份文件名（带时间戳）
  const timestamp = new Date().toISOString().replace(/[:.]/g, '').split('T')[0] + 'T' + new Date().toISOString().split('T')[1].split('.')[0];
  const backupPath = BACKUP_PREFIX + timestamp;
  fs.copyFileSync(ENV_PATH, backupPath);
  console.log(`💾 已备份至：${backupPath}`);
  
  // 写回 .env 文件（保持单行 JSON 格式）
  lines[providersLineIndex] = 'FH_PROVIDERS=' + JSON.stringify(providers);
  const newEnvContent = lines.join('\n');
  fs.writeFileSync(ENV_PATH, newEnvContent, 'utf8');
  
  // 验证结果
  const finalProviders = JSON.parse(lines[providersLineIndex].substring('FH_PROVIDERS='.length));
  console.log(`\n📊 验证结果:`);
  console.log(`   数组长度：${finalProviders.length}`);
  console.log(`   新增 5 个 ID:`);
  NEW_PROVIDERS.forEach(p => {
    console.log(`     - ${p.id} (model: ${p.model}, baseURL: ${p.baseURL}, apiKeyEnv: ${p.apiKeyEnv})`);
  });
  
  console.log('\n✅ 完成！');
}

main();
