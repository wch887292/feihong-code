/**
 * 飞虹 Code (对标 Muse Code · 自研内核)
 * 晋江市飞虹智科技企业管理有限公司 · 飞扬企源研发中心 · 负责人：吴赐虹
 *
 * 语义级「碎步空转」检测器（P0 缺陷一新增独立防线，与现有 noProgressStreak 并存）。
 *
 * 背景：2026-11-11 的 3D 网页任务 100 轮里，模型每轮把 read_file 的 offset/limit 或
 * edit_file 的 oldText 换一个值，cacheKey 每次都不同，旧 noProgressStreak 立刻被清零，
 * NO_PROGRESS_ABORT 阈值形同虚设。这里用「实质进展」语义判定：
 *   - write_file / edit_file 成功后且目标文件内容哈希相对上次确实变化；
 *   - run_shell 执行了非探测类命令且成功；
 *   - 模型输出最终答案（无工具调用轮）；
 * 才重置 stallStreak；read_file / list_dir / grep / search 等探测调用一律不重置。
 * 连续探测类调用达到 warn/abort 阈值时，分别注入强指令或按异常终止处理。
 *
 * 2026-11-14 收尾误熔断修复（F5 / F7 / H2 三次复现）：
 *   任务已写出目标产物后，模型反复跑 git status / log / remote 等只读自检，
 *   目标文件本就不会再有净变化，旧逻辑仍逐轮 +1，14 轮后把「已完成的任务」误判为空转并终止。
 *   现引入 everAdvanced：一旦任务取得过实质进展，后续「探测类」调用把连击封顶在 warn 阈值之下，
 *   既不会误触发 warn/abort，又保留「零产出真死循环」与「非探测类失败重试」的完整拦截能力。
 */

import { createHash } from 'crypto';
import { readFileSync, statSync } from 'fs';

export const STALL_WARN_THRESHOLD = 8;
export const STALL_ABORT_THRESHOLD = 14;

export type StallVerdict = 'ok' | 'warn' | 'abort';

export interface StallSample {
  /** 本轮工具名（多个调用可用主调用） */
  toolName: string;
  /** 是否探测类工具（read_file / list_dir / grep / search 等） */
  isProbe: boolean;
  /** 是否发生实质进展（文件哈希变化 / 非探测 shell 成功 / 最终答案） */
  advanced: boolean;
  /** 用于去重计数的轻量 key（可选；仅探测类重复调用时用于识别换参数打转） */
  probeKey?: string;
}

/** 纯函数：根据最近一次采样推进空转连击。
 *  只有 advanced=true 时清零；探测类调用（isProbe=true 且未 advanced）默认递增。
 *  非探测但未进展（如失败）也递增，避免模型靠失败调用骗过计数。
 *
 *  everAdvanced：本次 run 是否曾经取得过实质进展（orchestrator 维护）。
 *  为 true 时，纯只读的收尾自检（git status / log / remote、type、read_file 复核等）
 *  不再累积连击，封顶在 warn 阈值之下——此时没有新文件产出是正常的收尾形态，而非碎步空转。
 *  仅冻结「探测类」调用：写入失败、命令报错等非探测失败仍照常 +1；
 *  everAdvanced=false（从头到尾零产出）的真死循环行为完全不变，第 14 轮照常 abort。
 */
export function advanceStallStreak(current: number, sample: StallSample, everAdvanced = false): number {
  if (sample.advanced) return 0;
  if (everAdvanced && sample.isProbe) return Math.min(current, STALL_WARN_THRESHOLD - 1);
  return current + 1;
}

/** 根据连击值给出判定（阈值可配置） */
export function stallVerdict(stallStreak: number, warn = STALL_WARN_THRESHOLD, abort = STALL_ABORT_THRESHOLD): StallVerdict {
  if (stallStreak >= abort) return 'abort';
  if (stallStreak >= warn) return 'warn';
  return 'ok';
}

/** 警告文案：明确要求停止探测，直接产出或收尾 */
export function buildStallWarnMessage(stallStreak: number): string {
  return `【语义级空转警告】你已连续 ${stallStreak} 轮只做探测与微调（read_file/list_dir/grep/换 offset/换 oldText 等），目标文件没有净变化，任务没有任何实质进展。\n\n`
    + `请**立即停止一切探测**，基于会话中已收集的信息直接推进：\n`
    + `1) 若已具备足够信息，直接输出以 FINAL: 开头的最终答案收尾；\n`
    + `2) 若还差关键信息，只补一次 read_file（带 offset/limit 读真正需要的片段）后必须写文件或执行命令；\n`
    + `3) 禁止再换参数重复探测同一路径。\n\n再空转 ${STALL_ABORT_THRESHOLD - STALL_WARN_THRESHOLD} 轮任务将被强制终止。`;
}

/** 终止文案：与现有 NO_PROGRESS_ABORT 同样方式异常终止，reason 为 no-progress-stall-abort */
export function buildStallAbortMessage(stallStreak: number): string {
  return `检测到语义级碎步空转（连续 ${stallStreak} 轮探测/微调，目标文件哈希无净变化），已自动终止以避免无限打转。已采集信息保留在会话中，请细化 goal、减少探测、一次性读全所需片段后重新发起。`;
}

/** 轻量文件内容哈希（仅取前 64KB，避免每轮读超大文件造成性能压力） */
export function fileContentDigest(filePath: string): string {
  try {
    const st = statSync(filePath);
    const buf = Buffer.alloc(Math.min(st.size, 65536));
    // readFileSync 整文件会读超大内容；这里用 readFileSync 限制读前 64KB 需要 fs.open 更稳，但保持轻量：
    const full = readFileSync(filePath);
    const sample = full.length > 65536 ? Buffer.concat([full.subarray(0, 32768), full.subarray(full.length - 32768)]) : full;
    void buf;
    return createHash('sha256').update(`${st.mtimeMs}:${st.size}`).update(sample).digest('hex');
  } catch {
    return `missing:${filePath}`;
  }
}

/** 判断 run_shell 命令是否为「非探测类」（写文件/安装/构建/测试/执行等推进动作），
 *  探测类（dir / type / findstr / echo / 单纯查询）不算实质进展。 */
export function isProgressiveShellCommand(command: string): boolean {
  const c = (command || '').trim().toLowerCase();
  if (!c) return false;
  // 明确的推进类命令前缀
  const progressive = [
    'npm ', 'npx ', 'node ', 'powershell', 'cmd /c', 'cmd.exe', 'git add', 'git commit',
    'mkdir ', 'copy ', 'move ', 'ren ', 'del ', 'erase ', 'new-item', 'out-file', 'set-content',
    'add-content', 'start ', 'taskkill', 'net ', 'sc ', 'wmic ', 'docker', 'dotnet',
  ];
  if (progressive.some((p) => c.startsWith(p))) return true;
  // 含重定向写文件/管道执行等动作。
  // 2026-11-14 修复：旧正则用 $ 锚定到行尾，遇到真实命令链
  // 「echo ok > file && type file」会漏判，导致该轮 advanced=false，
  // 进而 everAdvanced 永不置位、收尾自检仍被误熔断。这里只要求 > 后紧跟目标路径即可。
  if (/(^|\s)(>|>>)\s*[\w.\\/:]+/.test(c)) return true;
  if (/(^|\s)2>&1\s*$/i.test(c) === false && /[^|&\n]\|/.test(c) && !/^\s*(dir|type|findstr)/.test(c)) {
    // 管道里含实际执行（非纯查看）保守判定；这里仅对明显命令链放行
    if (/\b(npm|node|npx|powershell|git|taskkill|docker|dotnet|python|pip)\b/.test(c)) return true;
  }
  return false;
}
