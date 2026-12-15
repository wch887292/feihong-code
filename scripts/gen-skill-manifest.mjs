#!/usr/bin/env node
/**
 * 虹启智 Code (对标 Muse Code · 自研内核)
 * 晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹
 *
 * P1-5 生成技能注册表 manifest.json
 * 扫描 skills/ 与 templates/skills/ 目录，生成全局技能注册表。
 *
 * 运行：node scripts/gen-skill-manifest.mjs
 */

import { existsSync, readFileSync, writeFileSync, readdirSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');

/**
 * 解析 SKILL.md 的 YAML frontmatter。
 * 兼容两类历史坑：
 *  1) CRLF 换行（Windows 保存）：正则用 \r?\n，split 用 /\r?\n/；
 *  2) YAML 块标量 description: | 或 >：需要收集后续缩进行，
 *     否则只抓到 "|" 符号本身、多行正文全丢。
 * 晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹
 */
function parseFrontmatter(mdContent) {
  const result = {};
  const fmMatch = mdContent.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!fmMatch) return result;
  const lines = fmMatch[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    // 块标量：key: | / > （可带 chomping 标记 |- / >+）
    const block = line.match(/^\s*([A-Za-z_][\w-]*)\s*:\s*([|>])([+-]?)\s*$/);
    if (block) {
      const key = block[1];
      const style = block[2];
      const collected = [];
      let j = i + 1;
      while (j < lines.length) {
        const next = lines[j];
        if (next.trim() === '') { collected.push(''); j++; continue; }
        const indent = next.match(/^\s*/)[0].length;
        if (indent === 0) break; // 回到顶层字段，块结束
        collected.push(next.trim());
        j++;
      }
      // | 保留换行；> 折叠为空格
      result[key] = style === '>'
        ? collected.join(' ').trim()
        : collected.join('\n').trim();
      i = j - 1;
      continue;
    }
    // 普通单行字段
    const kv = line.match(/^\s*([A-Za-z_][\w-]*)\s*:\s*(.+)$/);
    if (kv) {
      // YAML 允许用引号包裹整段文本（如 description: "..."），manifest 需要纯文本，
      // 这里剥掉最外层成对的单/双引号，否则注册表里的描述会带上多余引号。
      let value = kv[2].trim();
      if (
        value.length >= 2 &&
        ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'")))
      ) {
        value = value.slice(1, -1).trim();
      }
      result[kv[1]] = value;
    }
  }
  return result;
}

/** 扫描单个技能目录，返回元数据 */
function scanSkillDir(skillPath) {
  const skillId = basename(skillPath);
  const skillJsonPath = join(skillPath, 'skill.json');
  const skillMdPath = join(skillPath, 'SKILL.md');
  
  let metadata = {
    id: skillId,
    name: skillId,
    version: '1.0.0',
    description: '',
    permissions: [],
    category: undefined,
  };
  
  // 优先读取 skill.json
  if (existsSync(skillJsonPath)) {
    try {
      const jsonContent = readFileSync(skillJsonPath, 'utf8');
      const parsed = JSON.parse(jsonContent);
      metadata = {
        ...metadata,
        name: parsed.name || skillId,
        version: parsed.version || '1.0.0',
        description: parsed.description || '',
        permissions: parsed.permissions || [],
        category: parsed.category,
      };
    } catch (err) {
      console.warn(`[WARN] 解析 ${skillJsonPath} 失败：${err.message}`);
    }
  }
  
  // 其次读取 SKILL.md frontmatter
  if (existsSync(skillMdPath)) {
    try {
      const mdContent = readFileSync(skillMdPath, 'utf8');
      const fm = parseFrontmatter(mdContent);
      // 保留原有优先级语义：skill.json 的值优先于 SKILL.md
      if (fm.name && !metadata.name) metadata.name = fm.name;
      if (fm.description && !metadata.description) metadata.description = fm.description;
      if (fm.version && metadata.version === '1.0.0') metadata.version = fm.version;
      if (fm.category && !metadata.category) metadata.category = fm.category;
    } catch (err) {
      console.warn(`[WARN] 解析 ${skillMdPath} 失败：${err.message}`);
    }
  }
  
  return metadata;
}

/** 递归扫描目录下的所有技能子目录 */
function scanSkillsDir(dirPath) {
  const skills = [];
  
  if (!existsSync(dirPath)) {
    return skills;
  }
  
  const entries = readdirSync(dirPath);
  for (const entry of entries) {
    const entryPath = join(dirPath, entry);
    const stats = statSync(entryPath);
    
    if (stats.isDirectory()) {
      // 跳过灰度目录（stable/beta/archive），继续深入
      if (/^(stable|beta|archive)$/.test(entry)) {
        skills.push(...scanSkillsDir(entryPath));
      } else {
        // 直接是技能目录
        skills.push(scanSkillDir(entryPath));
      }
    }
  }
  
  return skills;
}

/** 获取当前时间戳 ISO 字符串 */
function getTimestamp() {
  return new Date().toISOString();
}

/** 主函数 */
function main() {
  const startTime = Date.now();
  
  // 扫描路径
  const paths = [
    join(ROOT_DIR, 'skills'),
    join(ROOT_DIR, 'templates', 'skills'),
  ];
  
  const allSkills = [];
  const seenIds = new Set();
  
  for (const path of paths) {
    const skills = scanSkillsDir(path);
    for (const skill of skills) {
      if (!seenIds.has(skill.id)) {
        seenIds.add(skill.id);
        allSkills.push(skill);
      }
    }
  }
  
  // 构建 manifest
  const manifest = {
    version: '1.0.0',
    generatedAt: getTimestamp(),
    skills: allSkills.sort((a, b) => a.id.localeCompare(b.id)),
  };
  
  // 写入文件
  const outputPath = join(ROOT_DIR, 'manifest.json');
  writeFileSync(outputPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  
  const elapsed = Date.now() - startTime;
  console.log(`[INFO] 已生成 ${outputPath}`);
  console.log(`[INFO] 共发现 ${allSkills.length} 个技能`);
  console.log(`[INFO] 耗时 ${elapsed}ms`);
}

/** 工具函数：跨平台 basename */
function basename(path) {
  return path.split(/[\\/]/).pop();
}

main();
