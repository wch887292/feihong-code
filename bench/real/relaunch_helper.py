#!/usr/bin/env python3
"""
relaunch_helper.py — run_swebench.sh 的自动接力助手。

由 run_swebench.sh 在「未跑完 + 时间帽触发」时调用（见脚本末尾），
用 DETACHED_PROCESS | NEW_PROCESS_GROUP 方式把 run_swebench.sh 重新拉起为
独立后台进程，避免被外部工具调用连带杀死。

调用签名（与 run_swebench.sh 末尾调用处保持一致）：
    python relaunch_helper.py <script> <start> <max> [KEY=VALUE ...]

其中 KEY=VALUE 为透传环境变量（如 REAL=... SILICON_MODEL=... GH_TOKEN=...
REPORT_FILE=... RUNLOG=...）。本脚本把它们注入子进程环境后脱离拉起。
"""
import os
import shutil
import subprocess
import sys

DETACHED = 0x00000008      # CREATE_NEW_PROCESS_GROUP 的等价语义：完全脱离控制台
NEW_PROCESS_GROUP = 0x00000200


def find_bash():
    """定位 Git Bash：直接 Popen 一个 .sh 在 Windows 上会 WinError 193。"""
    candidates = [
        os.environ.get("GIT_BASH", ""),
        r"C:\Program Files\Git\bin\bash.exe",
        r"C:\Program Files (x86)\Git\bin\bash.exe",
    ]
    for c in candidates:
        if c and os.path.isfile(c):
            return c
    return shutil.which("bash.exe") or shutil.which("bash") or ""


def main():
    if len(sys.argv) < 4:
        sys.stderr.write(
            "usage: relaunch_helper.py <script> <start> <max> [KEY=VALUE ...]\n"
        )
        sys.exit(2)

    script = sys.argv[1]
    start = sys.argv[2]
    max_n = sys.argv[3]
    extra_env = {}
    for kv in sys.argv[4:]:
        if "=" in kv:
            k, v = kv.split("=", 1)
            extra_env[k] = v

    env = os.environ.copy()
    env.update(extra_env)

    # 子进程完全脱离父进程组与控制台：父进程退出/被杀时不连带杀死接力进程
    creationflags = DETACHED | NEW_PROCESS_GROUP

    log_path = extra_env.get("RUNLOG", "")
    log_file = None
    if log_path:
        try:
            log_file = open(log_path, "a", encoding="utf-8")
        except OSError:
            log_file = None

    # .sh 必须经 Git Bash 解释器拉起，否则 WinError 193
    if script.lower().endswith(".sh"):
        bash = find_bash()
        if not bash:
            sys.stderr.write("[relaunch] Git Bash not found; cannot launch .sh\n")
            sys.exit(1)
        cmd = [bash, "--noprofile", "--norc", script, start, max_n]
    else:
        cmd = [script, start, max_n]

    try:
        proc = subprocess.Popen(
            cmd,
            env=env,
            creationflags=creationflags,
            stdin=subprocess.DEVNULL,
            stdout=log_file if log_file else subprocess.DEVNULL,
            stderr=subprocess.STDOUT if log_file else subprocess.DEVNULL,
            close_fds=True,
        )
    except OSError as e:
        sys.stderr.write(f"[relaunch] failed to spawn {cmd}: {e}\n")
        sys.exit(1)

    print(
        f"[relaunch] spawned pid={proc.pid} script={script} start={start} max={max_n} "
        f"flags=DETACHED|NEW_PROCESS_GROUP"
    )
    # 父进程立即返回（不等待子进程），由子进程自行接力续跑
    return 0


# 署名：晋江市飞虹智科技企业管理有限公司 · 飞虹智研发中心 · 吴赐虹

if __name__ == "__main__":
    sys.exit(main())
