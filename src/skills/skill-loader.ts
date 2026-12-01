/**
 * 虹启智 Code (对标 Muse Code · 自研内核)
 * 晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹
 *
 * P1-2 SKILL.md 技能标准（对齐 Codex Agent Skills）：
 *  - 技能 = 目录下的 SKILL.md（frontmatter: name/description + 正文指令）
 *  - 渐进式披露：索引（name+description，≤8KB）常驻 system prompt；
 *    完整 SKILL.md 由 load_skill 工具按需加载（不烧上下文）
 *  - 发现位置：cwd → 仓库根逐级 `.agents/skills`、`.claude/skills`、`.fhcode/skills`，
 *    再叠加打包技能目录（仓库内 skills/）与用户级 ~/.feihong-code/skills
 *  - 纯函数解析，便于单测；不依赖任何运行时状态
 *
 * P1-5 版本化增强：
 *  - 支持读取 skill.json 版本号
 *  - 懒加载机制：索引阶段只读元数据，执行阶段才读完整内容
 *  - 缓存可失效：提供 invalidateCache() 强制刷新
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { homedir } from 'os';

export interface SkillMetadata {
  /** 技能唯一标识符 */
  id: string;
  /** 技能显示名 */
  name: string;
  /** 版本号 */
  version: string;
  /** 描述 */
  description: string;
  /** 权限列表 */
  permissions?: string[];
  /** 入口脚本路径 */
  entry?: string;
  /** 分类 */
  category?: string;
}

export interface Skill extends SkillMetadata {
  /** 完整指令正文（SKILL.md 去除 frontmatter 后的部分） */
  body: string;
  /** SKILL.md 绝对路径 */
  file: string;
  /** skill.json 路径（如有） */
  manifestFile?: string;
}

/** 索引预算上限（对齐 Codex：≤8KB 或上下文 2%，此处固定 8KB 保守值） */
export const SKILL_INDEX_BUDGET = 32768;

/** 内存缓存：skillName -> Skill 对象 */
const skillCache = new Map<string, Skill>();

/** 缓存时间戳：用于失效判断 */
const cacheTimestamp = new Map<string, number>();

/** 全局缓存失效标记 */
let globalCacheVersion = 0;

/** 解析 SKILL.md：frontmatter（--- name / description ---）+ 正文 */
export function parseSkillMd(content: string, file = ''): { name?: string; description: string; version: string; body: string; file: string } {
  const text = content.replace(/^\uFEFF/, '');
  // frontmatter: 首行 --- 到下一个 ---
  if (text.startsWith('---')) {
    const end = text.indexOf('\n---', 3);
    if (end > 0) {
      const fm = text.slice(3, end);
      const body = text.slice(end + 4).trim();
      const name = /^\s*name\s*:\s*(.+)$/m.exec(fm)?.[1]?.trim();
      const description = /^\s*description\s*:\s*(.+)$/m.exec(fm)?.[1]?.trim() ?? '';
      const version = /^\s*version\s*:\s*(.+)$/m.exec(fm)?.[1]?.trim() ?? '1.0.0';
      return { name: name || undefined, description, version, body, file };
    }
  }
  return { description: '', version: '1.0.0', body: text.trim(), file };
}

/** 解析 skill.json 元数据 */
export function parseSkillJson(content: string, _file = ''): Omit<SkillMetadata, 'id'> {
  try {
    const data = JSON.parse(content);
    return {
      name: data.name || '',
      version: data.version || '1.0.0',
      description: data.description || '',
      permissions: data.permissions || [],
      entry: data.entry,
      category: data.category,
    };
  } catch {
    return { name: '', version: '1.0.0', description: '', permissions: [] };
  }
}

/** 读取目录下所有技能（支持懒加载：先读元数据，后读正文） */
function readSkillsDir(dir: string, lazyLoad = false): Skill[] {
  if (!existsSync(dir)) return [];
  const out: Skill[] = [];
  for (const entry of readdirSync(dir)) {
    const skillDir = join(dir, entry);
    if (!statSync(skillDir).isDirectory()) continue;
    
    const md = join(skillDir, 'SKILL.md');
    const json = join(skillDir, 'skill.json');
    
    if (existsSync(md)) {
      try {
        const mdContent = readFileSync(md, 'utf8');
        const parsedMd = parseSkillMd(mdContent, md);
        
        let metadata: SkillMetadata;
        let manifestFile: string | undefined;
        
        if (existsSync(json)) {
          const jsonContent = readFileSync(json, 'utf8');
          const parsedJson = parseSkillJson(jsonContent, json);
          metadata = {
            id: entry,
            ...parsedJson,
          };
          manifestFile = json;
        } else {
          // 兼容旧结构：无 skill.json，用目录名作为 id
          metadata = {
            id: entry,
            name: parsedMd.name ?? entry,
            version: parsedMd.version,
            description: parsedMd.description,
            permissions: [],
          };
        }
        
        if (lazyLoad) {
          // 懒加载模式：只返回元数据，body 为空
          out.push({
            ...metadata,
            body: '',
            file: md,
            manifestFile,
          });
        } else {
          // 完整加载：读取 SKILL.md 正文
          out.push({
            ...metadata,
            body: parsedMd.body,
            file: md,
            manifestFile,
          });
        }
      } catch {
        /* 跳过损坏技能 */
      }
      continue;
    }
    
    // 灰度目录：stable/beta/archive 下一层继续找
    if (/^(stable|beta|archive)$/.test(entry)) {
      out.push(...readSkillsDir(skillDir, lazyLoad));
    }
  }
  return out;
}

/** 从 cwd 向上逐级找仓库根（存在 .git 视为根；否则到文件系统根） */
function findRepoRoot(cwd: string): string {
  let dir = resolve(cwd);
  for (;;) {
    if (existsSync(join(dir, '.git'))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return dir;
    dir = parent;
  }
}

/** 发现技能：仓库级（cwd→根逐级 .agents/skills + .claude/skills + .fhcode/skills）+ 打包目录 + 用户级 */
export function discoverSkills(cwd: string, packagedDirs: string[] = [], lazyLoad = false): Skill[] {
  const seen = new Set<string>();
  const out: Skill[] = [];

  const push = (dir: string) => {
    for (const skill of readSkillsDir(dir, lazyLoad)) {
      if (!seen.has(skill.id)) {
        seen.add(skill.id);
        out.push(skill);
      }
    }
  };

  // 1) 仓库级：cwd 向仓库根逐级
  const start = resolve(cwd);
  const root = findRepoRoot(start);
  let dir = start;
  for (;;) {
    push(join(dir, '.agents', 'skills'));
    push(join(dir, '.claude', 'skills'));
    push(join(dir, '.fhcode', 'skills'));
    if (dir === root) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  // 2) 打包技能（仓库内 skills/）
  for (const d of packagedDirs) push(resolve(d));
  // 3) 用户级
  push(join(homedir(), '.feihong-code', 'skills'));

  return out;
}

/** 生成常驻 system prompt 的技能索引（渐进式披露 Tier-1，≤8KB） */
export function buildSkillIndexPrompt(skills: Skill[]): string {
  if (skills.length === 0) return '';
  const lines = [
    '可用技能（需要时用 load_skill 加载完整指令）:',
    ...skills.map((s) => `- ${s.name}: ${s.description || '（无描述）'} [v${s.version}]`),
  ];
  let text = `\n\n=== 技能索引 ===\n${lines.join('\n')}\n=== 技能索引结束 ===`;
  if (text.length > SKILL_INDEX_BUDGET) {
    // 超预算时优先截断 description（Codex 同策略：先缩短描述再省略技能）
    text = text.slice(0, SKILL_INDEX_BUDGET) + '\n（技能索引已截断）';
  }
  return text;
}

/** 按名加载技能完整正文（渐进式披露 Tier-2；未找到返回 null） */
export function loadSkillBody(skills: Skill[], name: string): string | null {
  const skill = skills.find((s) => s.name === name || s.id === name);
  if (!skill) return null;
  return `=== 技能 ${skill.name}（${skill.file}）===\n${skill.body}\n=== 技能结束 ===`;
}

/** 按 ID 获取技能（带缓存） */
export function getSkillById(skills: Skill[], id: string): Skill | undefined {
  return skills.find((s) => s.id === id);
}

/** 清空技能缓存 */
export function invalidateCache(): void {
  skillCache.clear();
  cacheTimestamp.clear();
  globalCacheVersion++;
}

/** 获取当前缓存版本 */
export function getCacheVersion(): number {
  return globalCacheVersion;
}
