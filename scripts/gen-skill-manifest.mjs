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
      const fmMatch = mdContent.match(/^---\n([\s\S]*?)\n---/);
      if (fmMatch) {
        const fmLines = fmMatch[1].split('\n');
        for (const line of fmLines) {
          const nameMatch = line.match(/^\s*name\s*:\s*(.+)$/);
          const descMatch = line.match(/^\s*description\s*:\s*(.+)$/);
          const versionMatch = line.match(/^\s*version\s*:\s*(.+)$/);
          const categoryMatch = line.match(/^\s*category\s*:\s*(.+)$/);
          
          if (nameMatch && !metadata.name) {
            metadata.name = nameMatch[1].trim();
          }
          if (descMatch && !metadata.description) {
            metadata.description = descMatch[1].trim();
          }
          if (versionMatch && metadata.version === '1.0.0') {
            metadata.version = versionMatch[1].trim();
          }
          if (categoryMatch && !metadata.category) {
            metadata.category = categoryMatch[1].trim();
          }
        }
      }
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
  writeFileSync(outputPath, JSON.stringify(manifest, null, 2), 'utf8');
  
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
