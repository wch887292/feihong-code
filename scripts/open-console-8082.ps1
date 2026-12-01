# 打开 fhcode 控制台（8082 唯一端口，只开浏览器、不起服务）
# 用法：open-console-8082.ps1            → 打开常规控制台
#       open-console-8082.ps1 -View codex → 打开 Codex 视图
#       open-console-8082.ps1 -PrintOnly  → 只打印 URL 前 20 位（自检用）
param([string]$View = "", [switch]$PrintOnly)

$ErrorActionPreference = "Stop"
$TokenFile = "C:\Users\Administrator\.feihong-code\web-token.json"

if (-not (Test-Path -LiteralPath $TokenFile)) { Write-Host "找不到 $TokenFile"; exit 1 }

# 显式按 UTF-8 读，避免 powershell 5.1 按 ANSI 解码导致中文乱码、JSON 解析失败
$raw = Get-Content -LiteralPath $TokenFile -Raw -Encoding UTF8
$m = [regex]::Match($raw, '"bridgeToken"\s*:\s*"([^"]+)"')
if (-not $m.Success) { Write-Host "web-token.json 里没有 bridgeToken"; exit 1 }
$t = $m.Groups[1].Value

$url = "http://localhost:8082/?token=$t"
if ($View) { $url = $url + "&view=" + $View }

if ($PrintOnly) { Write-Host ("URL_OK len=" + $url.Length + " head=" + $url.Substring(0, 28) + "..."); exit 0 }

Start-Process -FilePath $url
