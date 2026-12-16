export const WINDOWS_VOICE_DAEMON_PS1 = `# Jarvis Local Wake-Word Listener (100% offline via Windows SAPI / .NET System.Speech)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

try {
  Add-Type -AssemblyName System.Speech
} catch {
  Write-Output "STATUS:NO_ASSEMBLY"
  exit 0
}

$recognizers = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
if (-not $recognizers -or $recognizers.Count -eq 0) {
  Write-Output "STATUS:NO_RECOGNIZER"
  exit 0
}

$selected = $recognizers | Where-Object { $_.Culture.Name -eq 'pt-BR' } | Select-Object -First 1
if (-not $selected) {
  $selected = $recognizers | Where-Object { $_.Culture.Name -like 'pt*' } | Select-Object -First 1
}
if (-not $selected) {
  $selected = $recognizers | Where-Object { $_.Culture.Name -eq 'en-US' } | Select-Object -First 1
}
if (-not $selected) {
  $selected = $recognizers | Select-Object -First 1
}

try {
  $engine = New-Object System.Speech.Recognition.SpeechRecognitionEngine($selected.Culture)
  $choices = New-Object System.Speech.Recognition.Choices
  $phrases = @(
    'Jarvis',
    'Oi Jarvis',
    'Ei Jarvis',
    'Ok Jarvis',
    'Jarvis abrir',
    'Jarvis continuar',
    'Jarvis pausa'
  )
  foreach ($p in $phrases) {
    $choices.Add($p)
  }

  $gb = New-Object System.Speech.Recognition.GrammarBuilder
  $gb.Culture = $selected.Culture
  $gb.Append($choices)
  $grammar = New-Object System.Speech.Recognition.Grammar($gb)
  $engine.LoadGrammar($grammar)

  $engine.BabbleTimeout = [TimeSpan]::FromMilliseconds(400)
  $engine.InitialSilenceTimeout = [TimeSpan]::FromSeconds(0)
  $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(220)

  $engine.SetInputToDefaultAudioDevice()

  $lastTrigger = [DateTime]::MinValue
  Register-ObjectEvent -InputObject $engine -EventName SpeechRecognized -SourceIdentifier JarvisWakeHit | Out-Null
  $engine.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)

  Write-Output ("STATUS:ACTIVE:" + $selected.Culture.Name)
  [Console]::Out.Flush()

  while ($true) {
    $evt = Wait-Event -SourceIdentifier JarvisWakeHit -Timeout 2
    if ($evt) {
      $res = $evt.SourceEventArgs.Result
      Remove-Event -EventIdentifier $evt.EventIdentifier -ErrorAction SilentlyContinue
      if ($res -and $res.Confidence -ge 0.62) {
        $now = [DateTime]::UtcNow
        if (($now - $lastTrigger).TotalMilliseconds -gt 2400) {
          $lastTrigger = $now
          $conf = [Math]::Round([double]$res.Confidence, 3)
          Write-Output ("WAKE:" + $res.Text + "|" + $conf)
          [Console]::Out.Flush()
        }
      }
    }
  }
} catch {
  Write-Output ("STATUS:NO_MIC:" + $_.Exception.Message)
  [Console]::Out.Flush()
  exit 0
} finally {
  if ($engine) {
    try { $engine.RecognizeAsyncStop() } catch {}
    try { $engine.Dispose() } catch {}
  }
}
`;

export const HIDDEN_VBS = `Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
baseDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = baseDir
nodeBin = "node"
pfNode = "C:\\Program Files\\nodejs\\node.exe"
pf86Node = "C:\\Program Files (x86)\\nodejs\\node.exe"
If fso.FileExists(pfNode) Then
  nodeBin = """" & pfNode & """"
ElseIf fso.FileExists(pf86Node) Then
  nodeBin = """" & pf86Node & """"
End If
shell.Run nodeBin & " """ & baseDir & "\\agent-watchdog.mjs""", 0, False
`;

export const START_BAT = `@echo off
title Jarvis v6.0.0 - Agente Local Sandbox (Diagnostico)
cd /d "%~dp0"

set "NODE_EXE="
if exist "%ProgramFiles%\\nodejs\\node.exe" set "NODE_EXE=%ProgramFiles%\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "C:\\Program Files\\nodejs\\node.exe" set "NODE_EXE=C:\\Program Files\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "%ProgramFiles(x86)%\\nodejs\\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "%LOCALAPPDATA%\\Programs\\nodejs\\node.exe" set "NODE_EXE=%LOCALAPPDATA%\\Programs\\nodejs\\node.exe"
if "%NODE_EXE%"=="" for %%I in (node.exe) do set "NODE_EXE=%%~$PATH:I"

if "%NODE_EXE%"=="" goto :no_node

"%NODE_EXE%" "%~dp0agent.mjs"
echo.
echo [AVISO] O processo do agente encerrou com codigo %errorlevel%.
pause
exit /b 0

:no_node
echo [ERRO] Node.js nao encontrado! Baixe a versao LTS em https://nodejs.org
pause
exit /b 1
`;

export const START_SH = `#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js nao encontrado! Instale em https://nodejs.org"
  exit 1
fi
node agent.mjs
`;

export function buildConnectJarvisBat(): string {
  return `@echo off
title Jarvis v6.0.0 - Conectar Agente Local
cd /d "%~dp0"

set "NODE_EXE="
if exist "%ProgramFiles%\\nodejs\\node.exe" set "NODE_EXE=%ProgramFiles%\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "C:\\Program Files\\nodejs\\node.exe" set "NODE_EXE=C:\\Program Files\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "%ProgramFiles(x86)%\\nodejs\\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "%LOCALAPPDATA%\\Programs\\nodejs\\node.exe" set "NODE_EXE=%LOCALAPPDATA%\\Programs\\nodejs\\node.exe"
if "%NODE_EXE%"=="" for %%I in (node.exe) do set "NODE_EXE=%%~$PATH:I"

if "%NODE_EXE%"=="" goto :no_node

if not exist "%~dp0.jarvis-autostart-prompted" (
  echo.
  choice /C SN /N /M "Deseja iniciar o Jarvis automaticamente com o Windows? [S/N]: "
  if errorlevel 2 (
    echo skipped>"%~dp0.jarvis-autostart-prompted"
    echo [OK] Autostart nao sera configurado agora. Voce pode ativar depois em instalar-autostart-windows.bat.
  ) else (
    echo enabled>"%~dp0.jarvis-autostart-prompted"
    reg add "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" /v "JarvisLocalAgent" /t REG_SZ /d "wscript.exe \\"%~dp0iniciar-oculto.vbs\\"" /f >nul 2>&1
    net session >nul 2>&1
    if not errorlevel 1 schtasks /Create /TN "JarvisLocalAgent" /TR "wscript.exe \\"%~dp0iniciar-oculto.vbs\\"" /SC ONLOGON /F >nul 2>&1
    echo [OK] Autostart ativado para iniciar automaticamente no login do Windows.
  )
)

"%NODE_EXE%" "%~dp0connect-jarvis.mjs" %*
if errorlevel 1 goto :failed

echo.
echo [OK] Agente v6.0.0 ativo em segundo plano (portas 8765..8770) e pareamento pronto!
echo Esta janela fechara em 4 segundos...
timeout /t 4 >nul
exit /b 0

:no_node
echo ====================================================================
echo  [ERRO] Node.js nao encontrado neste computador.
echo  Baixe e instale a versao LTS em: https://nodejs.org
echo ====================================================================
pause
exit /b 1

:failed
echo.
echo ====================================================================
echo  [FALHA] Nao foi possivel conectar o Agente Local do Jarvis.
echo  Leia o erro acima ou confira o arquivo: %~dp0jarvis-agent.log
echo ====================================================================
pause
exit /b 1
`;
}

export function buildInstallAutostartBat(): string {
  return `@echo off
title Jarvis v6.0.0 - Instalador Oficial e Autostart Windows
cd /d "%~dp0"

set "NODE_EXE="
if exist "%ProgramFiles%\\nodejs\\node.exe" set "NODE_EXE=%ProgramFiles%\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "C:\\Program Files\\nodejs\\node.exe" set "NODE_EXE=C:\\Program Files\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "%ProgramFiles(x86)%\\nodejs\\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "%LOCALAPPDATA%\\Programs\\nodejs\\node.exe" set "NODE_EXE=%LOCALAPPDATA%\\Programs\\nodejs\\node.exe"
if "%NODE_EXE%"=="" for %%I in (node.exe) do set "NODE_EXE=%%~$PATH:I"

if "%NODE_EXE%"=="" goto :no_node

echo enabled>"%~dp0.jarvis-autostart-prompted"
echo [1/4] Configurando token, pasta dados/, Chrome Bridge MV3 e atalho "Jarvis Central"...
"%NODE_EXE%" "%~dp0setup-jarvis.mjs"
if errorlevel 1 goto :setup_err

echo [2/4] Registrando inicio automatico silencioso no Windows...
set "AUTOSTART_OK=0"
set "JARVIS_VBS=%~dp0iniciar-oculto.vbs"
net session >nul 2>&1
if errorlevel 1 goto :user_autostart

schtasks /Create /TN "JarvisLocalAgent" /TR "wscript.exe \\"%~dp0iniciar-oculto.vbs\\"" /SC ONLOGON /F >nul 2>&1
if not errorlevel 1 (
  echo [OK] Tarefa Agendada "JarvisLocalAgent" registrada como Administrador.
  set "AUTOSTART_OK=1"
)

:user_autostart
reg add "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" /v "JarvisLocalAgent" /t REG_SZ /d "wscript.exe \\"%~dp0iniciar-oculto.vbs\\"" /f >nul 2>&1
if not errorlevel 1 set "AUTOSTART_OK=1"
if exist "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\JarvisLocalAgent.vbs" set "AUTOSTART_OK=1"

if "%AUTOSTART_OK%"=="1" echo [OK] Autostart ativo no login do Windows.
if not "%AUTOSTART_OK%"=="1" echo [AVISO] Autostart nao registrado; use o atalho "Jarvis Central" ou Conectar-Jarvis.bat.

echo [3/4] Subindo agente (portas 8765..8770), validando CORS e pareamento automatico...
"%NODE_EXE%" "%~dp0connect-jarvis.mjs"
if errorlevel 1 goto :connect_err

echo [4/4] Tudo pronto!
echo.
echo ====================================================================
echo  JARVIS v6.0.0 INSTALADO E CONECTADO!
echo  - Atalho "Jarvis Central" na Area de Trabalho pronto
echo  - Portas 8765..8770 com fallback automatico e sync em dados/
echo ====================================================================
pause
exit /b 0

:no_node
echo [ERRO] Node.js nao encontrado neste PC. Instale em https://nodejs.org e execute novamente.
pause
exit /b 1

:setup_err
echo [ERRO] Falha ao executar setup-jarvis.mjs. Veja os detalhes acima.
pause
exit /b 1

:connect_err
echo.
echo [FALHA] O agente encontrou um erro ao subir. Veja os logs acima.
pause
exit /b 1
`;
}

export function buildPairBrowserBat(): string {
  return `@echo off
cd /d "%~dp0"
call "%~dp0Conectar-Jarvis.bat"
`;
}

export const REMOVE_AUTOSTART_BAT = `@echo off
title Remover Autostart - Jarvis Agente Local
cd /d "%~dp0"
echo [1/3] Removendo tarefa agendada e registros de autostart...
schtasks /Delete /TN "JarvisLocalAgent" /F >nul 2>&1
reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" /v "JarvisLocalAgent" /f >nul 2>&1
if exist "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\JarvisLocalAgent.vbs" del /f /q "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\JarvisLocalAgent.vbs" >nul 2>&1
echo.>"%cd%\\.jarvis-stop"

echo [2/3] Encerrando processos do Agente Local (portas 8765..8770)...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$dir = (Get-Location).Path.ToLower(); Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'node.exe' -or $_.Name -eq 'powershell.exe') -and $_.CommandLine -and ($_.CommandLine.ToLower().Contains($dir) -or $_.CommandLine -match 'agent-watchdog\\.mjs|agent\\.mjs') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; foreach ($p in @(8765,8766,8767,8768,8769,8770)) { try { Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction Stop | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } } catch {} }"

echo [3/3] Autostart e processo em segundo plano encerrados com sucesso.
pause
exit /b 0
`;

export const README_TXT = `JARVIS v6.0.0 - PONTE LOCAL INDESTRUTIVEL + ZERO-CONFIG MULTI-CONTA
=============================================================================

COMO CONECTAR EM NO MAXIMO 3 CLIQUES:
1. Extraia este ZIP para uma pasta fixa (ex: C:\\JarvisAgente).
2. De duplo clique em: Conectar-Jarvis.bat
   (Ou execute instalar-autostart-windows.bat se quiser inicio automatico no Windows.)
3. Pronto! O launcher:
   - Encerra processos antigos nas portas 8765..8770 e usa fallback automatico se 8765 estiver bloqueada.
   - Emite headers CORS e Private-Network para qualquer nova conta/dominio do AI Studio (*.run.app).
   - Salva suas memorias, skills, episodios, permissoes e historico localmente na pasta dados\\
     para nunca depender do login Google na nuvem ao trocar de conta/perfil!

RECOMENDADO (Ponte PNA + Controle YouTube / Chrome Bridge v6.0):
Abra chrome://extensions -> ative "Modo do desenvolvedor" -> "Carregar sem compactacao" -> escolha a pasta chrome-extension.
`;
