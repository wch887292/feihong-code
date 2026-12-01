# 虹启智 Code VS Code 插件

AI 编程助手，支持对话、代码解释、代码重构，与虹启智 Code 后端联动。

## 功能

- 💬 侧边栏 AI 对话
- 📝 选中代码右键 → 解释代码 / 重构代码
- 🔌 代码一键插入编辑器
- ⚙️ 可配置后端地址和令牌

## 安装

1. 确保虹启智 Code 后端已启动（默认 http://127.0.0.1:8082）
2. VS Code → 扩展 → ... → 从 VSIX 安装 → 选择 feihong-code-0.1.0.vsix
3. 点击左侧活动栏「虹启智 Code」图标开始对话

## 配置

在 VS Code 设置中搜索 `feihong-code`：
- `feihong-code.serverUrl`：后端服务地址（默认 http://127.0.0.1:8082）
- `feihong-code.token`：访问令牌（可选）