' fh-run-hidden.vbs —— 用隐藏窗口方式启动 node 服务
' 用法: wscript.exe //nologo fh-run-hidden.vbs "<node.exe 路径>" "<脚本路径>"
'
' 关键点：
'   窗口样式 0 = 完全隐藏（不出现任何控制台窗口）
'   等待模式 True = 计划任务会一直跟踪这个 node 进程到退出，
'                   保留任务计划器「Running / 已在运行就不再重复启动」的原有语义，
'                   进程异常退出后任务回到 Ready，下次触发自动拉起
Dim sh, exe, script, cmd
Set sh = CreateObject("WScript.Shell")
exe = WScript.Arguments(0)
script = WScript.Arguments(1)
cmd = """" & exe & """ """ & script & """"
sh.Run cmd, 0, True
