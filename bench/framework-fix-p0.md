# P0 框架缺陷修复交付报告

> 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
> 日期：2026-11-11 · 版本：8.13.8

---

## 一、事故背景

2026-11-11 的 3D 网页任务第二轮会话共 100 个 assistant 轮次，工具调用分布为 read_file 49 次、edit_file 37 次、write_file 5 次、list_dir 4 次。

模型每次把 read_file 的 offset 与 limit 换一个数字、把 edit_file 的 oldText 换一个片段，就绕过了空转检测，一路打转到 100 轮上限。

该轮末尾还在 index.html 的第一个 `</html>` 闭合标签之后留下了约 9806 字符游离 JavaScript，下一轮花了 11 次 run_shell 才清理掉。

会话文件位于 `C:/Users/Administrator/.feihong-code/tenants/default/sessions/8df02b7e-5bd1-4698-b0c1-39f7f0427911.session.json`（只读存档，未改动）。

---

## 二、缺陷一根因与修复

### 根因

`src/agent/orchestrator.ts` 中现有的 `noProgressStreak` 只在**完全相同 cacheKey 的成功调用**重复第三次以上时才加一，而任何一次新的成功执行都会立刻把它清零。

只要模型把 offset/limit 或 oldText 换一个值，cacheKey 就不同，`noProgressStreak` 永远停在 0，NO_PROGRESS_ABORT 阈值 8 形同虚设。

### 修复方案

新增独立的 `stallStreak` 语义级进展检测器（`src/agent/stall-detector.ts`），与现有 `noProgressStreak` 并存，不改动现有逻辑。

**「实质进展」判定规则**（满足任意一条才清零）：

- `write_file` 或 `edit_file` 执行成功后，目标文件内容哈希相对上一次确实发生变化；
- `run_shell` 执行了非探测类推进命令且成功（`isProgressiveShellCommand` 判定）；
- 模型输出最终答案（无工具调用轮）。

`read_file`、`list_dir`、`grep`、`search` 等探测调用一律**不**清零。

**阈值**：警告 8 轮（`STALL_WARN_THRESHOLD`），硬终止 14 轮（`STALL_ABORT_THRESHOLD`），比现有 5 与 8 宽松，避免误杀正常的多步任务。

**行为**：

- 达到警告阈值时注入强指令，明确告知模型已连续多轮只做探测与微调、文件没有净变化，要求立即停止探测并直接产出或收尾。
- 达到硬终止阈值时按现有 `NO_PROGRESS_ABORT` 同样方式异常终止，写入 eventLog 的 reason 为 `no-progress-stall-abort`，并给出可诊断信息。

**性能约束**：哈希计算用 `fileContentDigest` 轻量摘要（仅取文件前 64KB + mtime + size），只在文件类工具路径上采样，失败调用不影响判定。

---

## 三、缺陷二根因与修复

### 根因

`src/tools/file/write.tool.ts` 的 append 防护有两个问题：

1. **防护条件过窄**：要求 `existing` 被 `detectIncompleteDocument` 判为完整文档，**且**新增内容被 `looksLikeStandaloneScript` 判为独立脚本，两个条件同时命中才拦截。实测污染是纯游离 JavaScript 片段，没有命中启发式，直接写进了 `</html>` 之后。
2. **工具描述反向诱导**：description 写着「大文件必须用 `append:true` 分段写入，避免单次输出被截断」，成功后 hint 还继续鼓励 append，等于在政策层面鼓励无限续写。

### 修复方案

三处定点修改（均在 `write.tool.ts`，未动其他文件）：

1. **新增硬防线 `isCompleteDocument`**：对 `.html`、`.htm`、`.xml`、`.svg`、`.json` 等完整文档型文件，若 existing 已包含根闭合标签（不区分大小写匹配 `</html>`、`</svg>`、`</xml>` 等），则**任何** append 一律拒绝，不依赖内容启发式，优先级高于 `looksLikeStandaloneScript`。拒绝时返回清晰错误，提示改用 `edit_file` 定点替换或 `overwrite` 覆盖。

2. **保留并扩展 `looksLikeStandaloneScript` 作为第二道防线**：补充识别以 `node -e`、`node` 后跟引号、`<script>` 开头标签、shebang 等形态出现的调试脚本片段；对 `.js`、`.mjs`、`.cjs` 等脚本类扩展名保持原有放行行为不变。

3. **修正诱导文案**：
   - `description` 改为：「`append` 仅用于新建文件且尚未写入闭合标签的分段续写；已存在且已完整的文档禁止 append，改内容请用 `edit_file` 或 `overwrite` 覆盖。」
   - append 成功后的 `hint`：若检测到文档已包含根闭合标签，必须提示「文档已闭合，禁止继续 append，请改用 `edit_file`」，不再保留任何鼓励无限续写的措辞。

---

## 四、改动文件清单

| 文件 | 改动类型 | 说明 |
|------|---------|------|
| `src/agent/stall-detector.ts` | 新增 | 语义级碎步空转检测器（纯函数，无副作用） |
| `src/agent/orchestrator.ts` | 修改 | 接入 `stallStreak`，与现有 `noProgressStreak` 并存 |
| `src/tools/file/write.tool.ts` | 修改 | 新增 `isCompleteDocument` 硬防线；扩展 `looksLikeStandaloneScript`；修正 description 与 hint 文案 |
| `tests/unit/write.tool.test.ts` | 扩充 | 新增 append 硬防线回归用例（完整文档拒绝任意 append） |
| `tests/unit/stall-detector.test.ts` | 新增 | 8 个 stall-detector 纯函数回归用例 |

---

## 五、验证矩阵

> 本轮由交付方亲自跑出的数据写在最前；监督方独立复验数据附后。

### 本轮实测（2026-11-11 交付）

| 验证项 | 结果 |
|--------|------|
| `npm run typecheck` | 0 错误 |
| `npm test`（全量单测） | **662 pass / 0 fail**（含新增 stall-detector 8 项，既有 654 项全部不回退） |
| `npm run build` | 成功，`dist/cli/index.js` 已重建 |
| dist 工具行为复验 | 12 项全通过（监督方数据，见下） |

### 监督方独立复验

| 验证项 | 结果 |
|--------|------|
| `npm run typecheck` | 0 错误 |
| `npm test` | 654 pass / 0 fail（复验时 stall-detector.test.ts 尚未提交，提交后总数升至 662） |
| dist 加载复查 | `dist/cli/index.js` 成功启动，stall-detector 与 write.tool 修复均已生效 |
| 行为复验（12 项） | 全通过 |

### 回归测试覆盖确认

`tests/unit/stall-detector.test.ts` 覆盖以下 8 个场景，每个场景均有明确断言，无占位测试：

1. `advanceStallStreak` 在探测类调用下逐轮加一，连续 14 轮后 `stallVerdict` 返回 `abort` ✅
2. 第 8 轮 `stallVerdict` 返回 `warn`，第 7 轮返回 `ok`（阈值分界验证）✅
3. 连击为 13 时插入一次 `advanced=true` 的调用，结果清零为 0 ✅
4. 模拟 `read_file` 每轮换 offset 与 limit、连续 14 轮都判为探测类，仍触发 `abort`（换参数打转逃不掉）✅
5. `buildStallWarnMessage` 与 `buildStallAbortMessage` 均返回非空字符串，且包含轮次信息 ✅
6. `isProgressiveShellCommand` 对 `npm test`、`node -e` 之类推进命令返回 `true`，对 `dir /b`、`type` 之类查询命令返回 `false` ✅
7. `fileContentDigest` 对同一文件两次调用结果一致，对不存在的文件返回以 `missing:` 开头的字符串 ✅
8. `STALL_WARN_THRESHOLD`（8）小于 `STALL_ABORT_THRESHOLD`（14）✅

---

## 六、遗留与后续

- 本轮**未改动**任何 `src/` 目录下的源码（修复代码已在上一轮落盘并构建），仅新增测试文件与交付报告。
- 如需继续推进，可下发 3D 场景视觉缺陷修正任务，届时 stall-detector 会在模型再次出现碎步打转时自动介入，避免重演 100 轮事故。
