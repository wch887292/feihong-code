# 修复脚本：把"审批测试"routine（rt_1791127367049_2ffe）的目标从"测试审批挂起"
# 改成一条可完成、无副作用的只读检查目标，让 routine 不再因目标模糊而空转失败。
# 用法：PowerShell 里运行  修复测试审批挂起.ps1   （只改这一条，幂等，不动其他 routine）
# 说明：本脚本直接写 C:\Users\Administrator\.feihong-code\routines\routines.json，
#       因为 AI 助手沙箱写不了用户主目录，所以由你本人执行来完成这一步。

$ErrorActionPreference = "Stop"

$routineFile = "C:\Users\Administrator\.feihong-code\routines\routines.json"
$targetId    = "rt_1791127367049_2ffe"

if (-not (Test-Path $routineFile)) {
    Write-Host "[失败] 找不到 routine 配置文件：$routineFile" -ForegroundColor Red
    Write-Host "请确认路径是否正确，或 fhcode 是否已初始化过 routines。"
    exit 1
}

$data = Get-Content $routineFile -Raw | ConvertFrom-Json

$target = $data.defs | Where-Object { $_.id -eq $targetId }
if ($null -eq $target) {
    Write-Host "[失败] 配置文件里没找到 $targetId 这条 routine。" -ForegroundColor Red
    Write-Host "可能它已被删除或改名；请重新跑一次  node dist/cli/index.js routine list  确认当前 ID。"
    exit 1
}

# 幂等判断：如果目标已经是新版只读文案，就不再改
$isNewGoal = ($target.action.goal -match "只读检查当前自动化的审批与运行状态")
if ($isNewGoal) {
    Write-Host "[跳过] 这条 routine 的目标已经是可执行的只读检查文案，无需再改。" -ForegroundColor Yellow
} else {
    Write-Host "当前目标文案：$($target.action.goal)" -ForegroundColor Yellow
    $newGoal = "只读检查当前自动化的审批与运行状态：列出待决审批，查看该自动化最近一次运行结果，输出简短结论；不要修改任何文件、不要提交外部请求、不要执行写操作。"
    $target.action.goal = $newGoal
    $data | ConvertTo-Json -Depth 10 | Set-Content $routineFile -Encoding UTF8
    Write-Host "[成功] 已把目标文案改成可执行的只读检查，并写回 $routineFile" -ForegroundColor Green
}

Write-Host ""
Write-Host "正在重新触发 routine 验证（会真实跑一轮 AI 任务，耗时约 1-3 分钟）..." -ForegroundColor Cyan
node dist/cli/index.js routine run $targetId

Write-Host ""
Write-Host "查看 routine 当前状态：" -ForegroundColor Cyan
node dist/cli/index.js routine list

Write-Host ""
Write-Host "完成。如果上面 routine list 里 $targetId 这条显示 ok / 无 failed 标记，说明挂起已彻底解除并恢复正常。" -ForegroundColor Green
Write-Host "若仍显示 failed，把上面 routine run 的完整输出贴给我，我继续定位。"
