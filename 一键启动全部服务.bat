@echo off
chcp 65001 >nul
cd /d "%~dp0"
title 虹启智 Code 全套服务启动器
echo ============================================================
echo   虹启智 Code · 全套服务启动
echo   晋江市虹启智信息咨询工作室 · 飞扬研发中心 · 吴赐虹
echo ============================================================
echo.

set "NODE_EXE=C:\Users\Administrator\.workbuddy\binaries\node\versions\22.23.4-6\node.exe"
if not exist "%NODE_EXE%" set "NODE_EXE=node"

set "FH_BRIDGE_URL=https://api.klai.top/fhcode"
set "FH_BRIDGE_NAME=本机-KLZX"
set "FH_ENTERPRISE=true"
set "FHCODE_SYNC_PORT=8790"
set "HF_ENDPOINT=https://hf-mirror.com"
set "HF_HUB_DISABLE_XET=1"

REM 语音后端配置（云端 SenseVoice，零下载）
if exist ".voice.env" (
  for /f "usebackq tokens=1,* delims==" %%a in (".voice.env") do set "%%a=%%b"
)

echo [1/4] Web 控制台 (8080) ...
start "" /b "%NODE_EXE%" dist\cli\index.js serve --port 8080 > _serve.log 2>&1
timeout /t 6 >nul

echo [2/4] 云端桥接 (api.klai.top/fhcode) ...
start "" /b "%NODE_EXE%" dist\cli\index.js bridge start > _bridge.log 2>&1
timeout /t 3 >nul

echo [3/4] 跨端同步中继 (8790) ...
start "" /b "%NODE_EXE%" sync-server\server.js > _sync8790.log 2>&1
timeout /t 3 >nul

echo [4/4] 本地语音识别 (8082) ...
if exist "funasr-server\venv\Scripts\python.exe" (
  start "" /b "funasr-server\venv\Scripts\python.exe" funasr-server\app.py > _voice.log 2>&1
) else (
  echo    [跳过] 语音服务虚拟环境不存在
)

echo.
echo 启动完成，正在自检 ...
timeout /t 8 >nul
echo.
echo --- 8080 Web 控制台 ---
curl -s -m 5 http://127.0.0.1:8080/api/health
echo.
echo --- 8790 跨端同步 ---
curl -s -m 5 http://127.0.0.1:8790/health
echo.
echo --- 8082 语音识别 ---
curl -s -m 5 http://127.0.0.1:8082/health
echo.
echo ============================================================
echo   浏览器打开: http://localhost:8080
echo   手机端同步: https://sync.klai.top  (Bearer 见 .feihong-code\web-token.json)
echo ============================================================
pause
