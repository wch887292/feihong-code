# 虹启智 Code VS Code 扩展

> 晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 负责人：吴赐虹
> 版本 8.5.0 ｜ 与主项目 feihong-code 版本号保持一致（check:version 闸门强制）

在 VS Code / Qoder 等 VS Code 兼容 IDE 中直接使用虹启智 Code：侧边栏 AI 对话、选中代码解释/重构、结果一键插入编辑器。

## 功能

- 💬 **侧边栏 AI 对话**：与 Web 控制台同源的任务链路（建任务 → 轮询 → 多轮续接）
- 📝 **右键命令**：选中代码 → 「虹启智 Code: 解释选中代码」/「重构选中代码」
- 🧩 **代码一键插入**：回复中的代码块悬停显示「插入」按钮，直接替换选区或新开文件
- 🤖 **驱动模式（AI 直接改文件）**：开启后虹启智 Code 作为 VS Code 内置编码代理，读当前文件、生成改动并**真实写回工作区**（改已有文件 / 新建文件），无需手动复制
- ⏹️ **任务控制**：状态栏实时显示执行进度（步骤数），支持中途「停止」；「清空(新任务)」重新开任务
- 🔐 **F2 签名协议**：写请求自动携带 HMAC-SHA256 签名（x-fh-ts / x-fh-nonce / x-fh-sig），密钥 = 会话令牌，与服务端防重放闸门对齐

## 驱动模式（核心能力）

虹启智 Code 不只是"聊天"，而是直接**调用 VS Code 能力创作 / 修改 / 优化代码**：

1. 面板顶部点 **🤖 驱动:关** 切到 **🤖 驱动:开**（或按 `Ctrl+Alt+A`）；
2. 在输入框下指令，例如："给当前文件加输入校验""把这个函数抽成独立模块""新建一个 utils/format.ts"；
3. 扩展自动把**当前活动文件的完整内容**作为上下文发给虹启智 Code；
4. 虹启智 Code 用结构化块返回改动：
   - 改已有文件：\`\`\`fh-edit 块（path + SEARCH/REPLACE 差异）
   - 新建文件：\`\`\`fh-newfile 块（path + 完整内容）
5. 扩展解析后**真实写入磁盘**并打开首个改动文件，面板汇总"已应用 N 处改动"。

> 未打开工作区时退化为临时文档打开；SEARCH 片段须能唯一匹配，匹配不到的改动会被跳过并提示。
> 右键「重构选中代码」会**强制走驱动模式**自动改文件。

## 安装

1. 启动虹启智 Code 后端：项目根目录运行 `一键启动Web控制台.bat`（或 `node start-web.js --port=8082`）
2. IDE → 扩展 → `···` → 从 VSIX 安装 → 选择 `feihong-code-8.5.0.vsix`
   （或命令行：`code --install-extension feihong-code-8.5.0.vsix`）
3. 点击左侧活动栏「虹启智 Code」图标，在设置中填好手机号后即可对话

## 配置

IDE 设置中搜索 `feihong-code`：

| 配置项 | 默认值 | 说明 |
|---|---|---|
| `feihong-code.serverUrl` | `http://127.0.0.1:8082` | 后端服务地址（云端可填 `https://api.klai.top/fhrelay` 等） |
| `feihong-code.phone` | 空 | 登录手机号（6-20 位数字，本地服务免验证码；首次发消息时也会弹窗询问） |
| `feihong-code.token` | 空 | 访问令牌（高级：配置后跳过手机号登录） |

## 对话链路（技术说明）

```
POST /api/auth/login {phone}                    → 换取会话令牌（免签）
POST /api/tasks {goal}                          → 创建任务（需 F2 签名）
GET  /api/tasks/:id                             → 轮询状态 queued/running/done/failed（免签读）
POST /api/tasks/:id/messages {message}          → 多轮续接（需 F2 签名，任务运行中返回 409）
POST /api/tasks/:id/stop                        → 中止任务（需 F2 签名）
```

签名规则：`sig = HMAC-SHA256(token, "${ts}|${nonce}|${bodyRaw}")`，头 `x-fh-ts`（毫秒时间戳）/ `x-fh-nonce`（随机 hex）/ `x-fh-sig`；时间窗 ±5 分钟，nonce 防重放。

## 排障

- **连接失败**：确认后端已启动、`serverUrl` 端口与实际一致（curl `http://127.0.0.1:8082/api/health`）
- **401 缺少签名**：扩展版本过旧，重新安装本 vsix
- **409 运行中**：上一任务未结束，等待完成或点「停止」
- **任务不存在**：服务端重启会清空任务队列，点「清空(新任务)」重新发起
