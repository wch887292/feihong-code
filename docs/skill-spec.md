# Skill 插件库规范 v1.0

虹启智 Code 标准化 Skill 插件库系统的设计与实现规范。

## 一、目录结构规范

每个技能必须位于独立目录 `skills/<skill-id>/` 下，包含以下必需文件：

```
skills/<skill-id>/
├── SKILL.md          # 技能说明文档（必需）
├── skill.json        # 技能元数据（必需）
└── scripts/          # 可选脚本目录
    ├── run.mjs       # 执行脚本
    └── lib/          # 辅助模块
```

### 1.1 SKILL.md 格式

采用 YAML frontmatter + Markdown 正文结构：

```yaml
---
name: "技能显示名"
description: "单行描述，用于索引与匹配"
version: "1.0.0"
author: "作者名"
category: "技能分类"
---

# 技能标题

## 触发
用户何时应该调用此技能。

## 加载
技能如何被发现与加载。

## 执行
具体执行步骤与逻辑。

## 校验
如何验证执行结果正确性。

## 留痕
执行过程如何记录与审计。

## 归档
结果如何保存与复用。
```

frontmatter 字段说明：
- `name`：技能显示名（必填）
- `description`：单行描述，用于索引匹配（必填）
- `version`：语义化版本号（可选，默认 1.0.0）
- `author`：作者名（可选）
- `category`：技能分类，如 dev/security/marketing（可选）

### 1.2 skill.json 格式

JSON 元数据文件，包含技能的机器可读信息：

```json
{
  "id": "reactos-dev",
  "name": "ReactOS 开发助手",
  "version": "1.0.0",
  "description": "协助开发 ReactOS 开源操作系统",
  "permissions": ["read", "write", "execute"],
  "entry": "scripts/run.mjs",
  "scripts": {
    "pre-run": "npm install",
    "post-run": "npm test"
  },
  "dependencies": [],
  "keywords": ["reactos", "osdev", "c"]
}
```

字段说明：
- `id`：技能唯一标识符（必填，小写连字符）
- `name`：技能显示名（必填）
- `version`：语义化版本号（必填）
- `description`：详细描述（必填）
- `permissions`：所需权限列表，可选值：read/write/execute/network/db（必填）
- `entry`：入口脚本路径（可选，默认 SKILL.md）
- `scripts`：生命周期脚本（可选）
- `dependencies`：依赖包列表（可选）
- `keywords`：关键词数组（可选）

### 1.3 兼容现有 templates/skills 结构

现有 `templates/skills/<name>/SKILL.md` 结构继续有效，新增技能时自动转换为新规范：
- 读取 SKILL.md 的 frontmatter 作为基础元数据
- 自动生成对应的 skill.json（version 默认为 1.0.0）
- 保持 backward compatibility，旧技能无需手动迁移

## 二、技能加载规范

### 2.1 发现顺序

技能按以下优先级发现（高优先级覆盖低优先级）：
1. 仓库级：cwd → 根逐级 `.agents/skills`、`.claude/skills`、`.fhcode/skills`
2. 打包技能：项目内 `skills/` 目录
3. 模板技能：`templates/skills/` 目录
4. 用户级：`~/.feihong-code/skills`

### 2.2 懒加载机制

- 索引阶段：仅读取所有技能的 name/description/version，构建紧凑索引（≤8KB）
- 执行阶段：按需加载完整 SKILL.md 或 entry 脚本
- 缓存策略：加载结果缓存在内存，支持通过 `invalidateCache()` 强制失效

### 2.3 版本检查

加载时校验 skill.json.version 与 SKILL.md frontmatter.version 是否一致，不一致则警告。

## 三、权限模型

技能权限分为四级：
- `read`：只读文件、数据库查询
- `write`：写入文件、创建资源
- `execute`：执行 shell 命令、运行脚本
- `network`：访问外部 API、发送请求

高风险技能（execute + network）需经过 approval-inbox 审批流程。

## 四、生命周期管理

### 4.1 触发

用户通过自然语言或 CLI 命令触发技能：
```bash
fhcode skill <skill-name> [args]
fhcode goal "用 reactos-dev 技能帮我..."
```

### 4.2 加载

1. 解析技能 ID（从名称映射到目录）
2. 读取 skill.json 校验元数据
3. 加载 SKILL.md 获取执行指令
4. 注入上下文（目标、约束、历史）

### 4.3 执行

1. 权限校验（approval-inbox）
2. 执行前置脚本（pre-run）
3. 运行主逻辑（SKILL.md 指令或 entry 脚本）
4. 执行后置脚本（post-run）

### 4.4 校验

- 输出格式校验（JSON schema）
- 业务规则校验（断言、边界检查）
- 安全校验（无越权操作）

### 4.5 留痕

所有执行记录写入 `logs/skills/<skill-id>/<timestamp>.log`，包含：
- 输入参数
- 执行步骤
- 中间结果
- 最终输出

### 4.6 归档

- 成功结果自动归档到 `archive/skills/<skill-id>/`
- 生成可复用的模板（template generation）
- 更新技能知识库（self-learn）

## 五、注册表管理

### 5.1 manifest.json

通过 `scripts/gen-skill-manifest.mjs` 扫描所有技能目录，生成全局注册表：

```json
{
  "version": "1.0.0",
  "generatedAt": "2026-11-17T12:00:00Z",
  "skills": [
    {
      "id": "reactos-dev",
      "path": "skills/reactos-dev",
      "version": "1.0.0",
      "name": "ReactOS 开发助手",
      "description": "协助开发 ReactOS 开源操作系统",
      "permissions": ["read", "write", "execute"],
      "category": "dev"
    }
  ]
}
```

### 5.2 验证流程

新增 `npm run verify:skills` 脚本，执行：
1. 扫描所有技能目录
2. 校验 skill.json 格式
3. 校验 SKILL.md 六步流程完整性
4. 检查权限声明合理性
5. 生成/更新 manifest.json

## 六、内置技能池

项目预置以下技能目录骨架（仅 SKILL.md + skill.json，无业务逻辑）：

1. **reactos-dev**：ReactOS 开源操作系统开发助手
2. **esp8266-hardware**：ESP8266 嵌入式硬件开发
3. **miniprogram-cloud-fn**：微信小程序云函数开发
4. **ziwei-physiognomy-backend**：紫微斗数后端服务
5. **cad-viewer**：CAD 文件查看器
6. **meeting-recorder-app**：会议录音转文字应用
7. **image-processing-app**：图像处理应用

这些骨架供开发者快速定制，遵循六步流程文档化。

## 七、扩展阅读

- [产品开发文档](./产品开发文档.md) - 整体升级路线图与设计决策
- [src/skills/skill-loader.ts](../src/skills/skill-loader.ts) - 加载器实现
- [templates/skills/](../templates/skills/) - 模板技能示例
