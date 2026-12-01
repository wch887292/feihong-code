@echo off
rem --- SYSTEM launch wrapper: force profile env back to Administrator profile ---
rem reason: under SYSTEM os.homedir() -> C:\Windows\system32\config\systemprofile,
rem which would relocate token file / keepalive state / logs and break auth.
set "USERPROFILE=C:\Users\Administrator"
set "HOMEDRIVE=C:"
set "HOMEPATH=\Users\Administrator"
set "HOME=C:\Users\Administrator"
set "APPDATA=C:\Users\Administrator\AppData\Roaming"
set "LOCALAPPDATA=C:\Users\Administrator\AppData\Local"
set "TEMP=C:\Users\Administrator\AppData\Local\Temp"
set "TMP=C:\Users\Administrator\AppData\Local\Temp"
set "FH_HOME=C:\Users\Administrator"
set "FH_TUNNEL_KEY=C:\ProgramData\fhcode\ssh\id_ed25519"

rem --- wait up to 60s for H: to be ready at boot ---
set /a HWAIT=0
:waith
if exist "H:\feihong-code\scripts\fh-run-hidden.vbs" goto hready
set /a HWAIT+=1
if %HWAIT% geq 12 goto hready
timeout /t 5 /nobreak >nul
goto waith
:hready

cd /d H:\feihong-code
"C:\Users\Administrator\.workbuddy\binaries\node\versions\22.22.2-6\node.exe" "H:\feihong-code\scripts\fh-direct-8082.js"
