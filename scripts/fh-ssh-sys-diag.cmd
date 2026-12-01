@echo off
set "USERPROFILE=C:\Users\Administrator"
set "HOMEDRIVE=C:"
set "HOMEPATH=\Users\Administrator"
set "HOME=C:\Users\Administrator"
set "FH_TUNNEL_KEY=C:\ProgramData\fhcode\ssh\id_ed25519"
set OUT=C:\Users\Administrator\AppData\Local\Temp\fh-ssh-sys-test.txt
echo === whoami === > "%OUT%"
whoami >> "%OUT%" 2>&1
echo === ssh version === >> "%OUT%"
"C:\Windows\System32\OpenSSH\ssh.exe" -V >> "%OUT%" 2>&1
echo === key listing === >> "%OUT%"
dir "C:\Users\Administrator\.ssh" >> "%OUT%" 2>&1
echo === batch ssh test === >> "%OUT%"
"C:\Windows\System32\OpenSSH\ssh.exe" -i "C:\ProgramData\fhcode\ssh\id_ed25519" -o StrictHostKeyChecking=no -o BatchMode=yes -o ConnectTimeout=10 root@111.229.190.132 "echo SSH_OK" >> "%OUT%" 2>&1
echo === batch exit=%ERRORLEVEL% === >> "%OUT%"
echo === verbose ssh test === >> "%OUT%"
"C:\Windows\System32\OpenSSH\ssh.exe" -v -i "C:\ProgramData\fhcode\ssh\id_ed25519" -o StrictHostKeyChecking=no -o BatchMode=yes -o ConnectTimeout=10 root@111.229.190.132 "echo SSH_OK" >> "%OUT%" 2>&1
echo === verbose exit=%ERRORLEVEL% === >> "%OUT%"
echo === real tunnel via script (SYSTEM) === >> "%OUT%"
"C:\Users\Administrator\.workbuddy\binaries\node\versions\22.22.2-6\node.exe" "H:\feihong-code\scripts\fh-tunnel-8082.js" >> "%OUT%" 2>&1
echo === tunnel script exit=%ERRORLEVEL% === >> "%OUT%"
