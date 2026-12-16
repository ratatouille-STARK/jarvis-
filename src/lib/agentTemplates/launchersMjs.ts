import {
  AI_STUDIO_APP_URL,
  DEV_COCKPIT_ORIGIN,
  PRE_COCKPIT_ORIGIN,
  resolveExternalCockpitUrl,
} from './constants.ts';

export function buildSetupJarvisMjs(cockpitUrl: string, cockpitOrigin: string): string {
  const cleanUrl = resolveExternalCockpitUrl(cockpitUrl);
  return `import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const tokenFile = path.join(__dirname, '.jarvis-token');
const dadosDir = path.join(__dirname, 'dados');

fs.mkdirSync(dadosDir, { recursive: true });

let token = '';
try {
  token = fs.readFileSync(tokenFile, 'utf8').trim();
} catch {
  token = '';
}
if (token.length < 32) {
  token = crypto.randomBytes(24).toString('hex');
  fs.writeFileSync(tokenFile, token, { mode: 0o600 });
}

let preservedGeminiKey = '';
for (const candidate of [
  path.join(__dirname, '.jarvis-agent-config.json'),
  path.join(os.homedir(), '.jarvis-agent-config.json'),
]) {
  try {
    const existing = JSON.parse(fs.readFileSync(candidate, 'utf8'));
    if (existing && typeof existing.geminiApiKey === 'string' && existing.geminiApiKey.trim()) {
      preservedGeminiKey = existing.geminiApiKey.trim();
      break;
    }
  } catch {}
}

const config = {
  cockpitUrl: ${JSON.stringify(cleanUrl)},
  allowedOrigins: Array.from(
    new Set([
      ${JSON.stringify(DEV_COCKPIT_ORIGIN)},
      ${JSON.stringify(PRE_COCKPIT_ORIGIN)},
      ${JSON.stringify(cockpitOrigin)},
      'http://localhost:3000',
      'http://127.0.0.1:3000',
    ])
  ),
  wakeEnabled: true,
  bootVoiceEnabled: true,
  ...(preservedGeminiKey ? { geminiApiKey: preservedGeminiKey } : {}),
};

fs.writeFileSync(path.join(__dirname, '.jarvis-agent-config.json'), JSON.stringify(config, null, 2));
fs.writeFileSync(path.join(os.homedir(), '.jarvis-agent-config.json'), JSON.stringify(config, null, 2));

const pairWindowFile = path.join(__dirname, '.jarvis-pair-window');
fs.writeFileSync(pairWindowFile, String(Date.now() + 15 * 60 * 1000), 'utf8');

let activePort = 8765;
try {
  const savedPort = Number(fs.readFileSync(path.join(__dirname, '.jarvis-active-port'), 'utf8').trim());
  if (Number.isInteger(savedPort) && savedPort >= 8765 && savedPort <= 8770) {
    activePort = savedPort;
  }
} catch {}

const extDir = path.join(__dirname, 'chrome-extension');
fs.mkdirSync(extDir, { recursive: true });
fs.writeFileSync(
  path.join(extDir, 'bridge-config.js'),
  'globalThis.JARVIS_BRIDGE_CONFIG = ' +
    JSON.stringify({ url: 'http://127.0.0.1:' + activePort, token }) +
    ';\\n'
);

function toVbsLiteral(val) {
  return '"' + String(val || '').replace(/"/g, '""') + '"';
}

// Garante iniciar-oculto.vbs com o caminho exato do Node.js usado neste PC
if (process.platform === 'win32') {
  const hiddenVbsPath = path.join(__dirname, 'iniciar-oculto.vbs');
  const vbsContent = [
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'Set shell = CreateObject("WScript.Shell")',
    'baseDir = fso.GetParentFolderName(WScript.ScriptFullName)',
    'shell.CurrentDirectory = baseDir',
    'nodeBin = ' + toVbsLiteral('"' + process.execPath + '"'),
    'If Not fso.FileExists(' + toVbsLiteral(process.execPath) + ') Then nodeBin = "node"',
    'shell.Run nodeBin & " """ & baseDir & "\\\\agent-watchdog.mjs""", 0, False',
  ].join('\\r\\n') + '\\r\\n';
  fs.writeFileSync(hiddenVbsPath, vbsContent, 'utf8');

  try {
    const promptFlagFile = path.join(__dirname, '.jarvis-autostart-prompted');
    let promptPref = '';
    try { promptPref = fs.readFileSync(promptFlagFile, 'utf8').trim().toLowerCase(); } catch {}
    const shouldConfigureAutostart =
      process.argv.includes('--autostart') ||
      process.env.JARVIS_CONFIGURE_AUTOSTART === '1' ||
      (promptPref === 'enabled' && process.env.JARVIS_CONFIGURE_AUTOSTART !== '0');

    if (promptPref !== 'skipped' && shouldConfigureAutostart) {
      const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
      const startupDir = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
      fs.mkdirSync(startupDir, { recursive: true });
      const startupWrapper = [
        'Set fso = CreateObject("Scripting.FileSystemObject")',
        'Set shell = CreateObject("WScript.Shell")',
        'targetVbs = ' + toVbsLiteral(hiddenVbsPath),
        'If fso.FileExists(targetVbs) Then',
        '  shell.Run "wscript.exe """ & targetVbs & """", 0, False',
        'End If',
      ].join('\\r\\n') + '\\r\\n';
      fs.writeFileSync(path.join(startupDir, 'JarvisLocalAgent.vbs'), startupWrapper, 'utf8');

      const regValue = 'wscript.exe "' + hiddenVbsPath + '"';
      try {
        execFileSync(
          'reg.exe',
          [
            'add',
            'HKCU\\\\Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Run',
            '/v',
            'JarvisLocalAgent',
            '/t',
            'REG_SZ',
            '/d',
            regValue,
            '/f',
          ],
          { stdio: 'ignore' }
        );
      } catch {}
      try {
        execFileSync(
          'schtasks.exe',
          ['/Create', '/TN', 'JarvisLocalAgent', '/TR', regValue, '/SC', 'ONLOGON', '/F'],
          { stdio: 'ignore' }
        );
      } catch {}
    }
  } catch {
    // Opcional se pasta Startup nao existir
  }
}

const launcherBatPath = path.join(__dirname, 'Conectar-Jarvis.bat');

if (process.platform === 'win32') {
  const psScript = [
    "$ErrorActionPreference = 'Stop'",
    '$launcherBat = $env:JARVIS_LAUNCHER_BAT',
    '$agentDir = $env:JARVIS_AGENT_DIR',
    "if (-not $launcherBat) { throw 'JARVIS_LAUNCHER_BAT ausente.' }",
    '$candidates = @(',
    "  (Join-Path $env:LOCALAPPDATA 'Google\\\\Chrome\\\\Application\\\\chrome.exe'),",
    "  'C:\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe',",
    "  'C:\\\\Program Files (x86)\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe',",
    "  'C:\\\\Program Files (x86)\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe',",
    "  'C:\\\\Program Files\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe'",
    ')',
    '$iconExe = $null',
    'foreach ($p in $candidates) {',
    '  if ($p -and (Test-Path -LiteralPath $p)) { $iconExe = $p; break }',
    '}',
    "$desk = [Environment]::GetFolderPath('Desktop')",
    "if (-not $desk -or -not (Test-Path -LiteralPath $desk)) { $desk = Join-Path $env:USERPROFILE 'Desktop' }",
    "if (-not (Test-Path -LiteralPath $desk)) { New-Item -ItemType Directory -Path $desk -Force | Out-Null }",
    "$lnkPath = Join-Path $desk 'Jarvis Central.lnk'",
    '$ws = New-Object -ComObject WScript.Shell',
    '$lnk = $ws.CreateShortcut($lnkPath)',
    '$lnk.TargetPath = $launcherBat',
    '$lnk.Arguments = ""',
    '$lnk.WorkingDirectory = $agentDir',
    '$lnk.WindowStyle = 1',
    'if ($iconExe) { $lnk.IconLocation = "$iconExe,0" }',
    "$lnk.Description = 'Conectar Jarvis v6.0.0 (zero-config multi-conta, fallback 8765-8770 e sync dados/)'",
    '$lnk.Save()',
    'Write-Output ("ATALHO_OK:" + $lnkPath)',
  ].join('\\n');

  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
    {
      stdio: 'inherit',
      env: { ...process.env, JARVIS_LAUNCHER_BAT: launcherBatPath, JARVIS_AGENT_DIR: __dirname },
    }
  );
}
`;
}

export function buildConnectJarvisMjs(cockpitUrl: string): string {
  const cleanUrl = resolveExternalCockpitUrl(cockpitUrl);
  return `import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import crypto from 'node:crypto';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const AGENT_PORTS = [8765, 8766, 8767, 8768, 8769, 8770];
const PRIMARY_PORT = Number(process.env.JARVIS_PORT || 8765);
const EXPECTED_DIR_HASH = crypto
  .createHash('sha256')
  .update(path.resolve(__dirname).toLowerCase())
  .digest('hex')
  .slice(0, 10);
const STOP_FLAG = path.join(__dirname, '.jarvis-stop');
const ACTIVE_PORT_FILE = path.join(__dirname, '.jarvis-active-port');
const LOG_PATH = path.join(__dirname, 'jarvis-agent.log');
const noOpenBrowser = process.argv.includes('--no-open');
const forceOpenBrowser = process.argv.includes('--force-open');

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isTcpPortListening(port) {
  return new Promise((resolve) => {
    const socket = net.createConnection({ host: '127.0.0.1', port });
    const done = (busy) => {
      try { socket.destroy(); } catch {}
      resolve(busy);
    };
    socket.setTimeout(600);
    socket.once('connect', () => done(true));
    socket.once('timeout', () => done(false));
    socket.once('error', () => done(false));
  });
}

function getHealthInfo(port) {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:' + port + '/health', { timeout: 1200 }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        try {
          const json = JSON.parse(body || '{}');
          resolve({
            ok: res.statusCode === 200 && Boolean(json.ok),
            status: res.statusCode || 0,
            error: json.error ? String(json.error) : '',
            clientActive: Boolean(json.clientActive),
            version: json.version ? String(json.version) : '',
            dirHash: json.dirHash ? String(json.dirHash) : '',
            pid: typeof json.pid === 'number' ? json.pid : 0,
            port: typeof json.port === 'number' ? json.port : port,
            acaoOrigin: String(res.headers['access-control-allow-origin'] || ''),
            acaoPna: String(res.headers['access-control-allow-private-network'] || ''),
          });
        } catch {
          resolve({
            ok: false,
            status: res.statusCode || 0,
            error: body.slice(0, 180),
            clientActive: false,
            version: '',
            dirHash: '',
            pid: 0,
            port,
            acaoOrigin: '',
            acaoPna: '',
          });
        }
      });
    });
    req.on('error', () =>
      resolve({ ok: false, status: 0, error: '', clientActive: false, version: '', dirHash: '', pid: 0, port, acaoOrigin: '', acaoPna: '' })
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, error: 'timeout', clientActive: false, version: '', dirHash: '', pid: 0, port, acaoOrigin: '', acaoPna: '' });
    });
  });
}

function checkAuthenticatedStatus(port, token) {
  return new Promise((resolve) => {
    const req = http.get(
      'http://127.0.0.1:' + port + '/status?cli=1',
      { timeout: 2500, headers: { Authorization: 'Bearer ' + token } },
      (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => {
          resolve({ status: res.statusCode || 0, body });
        });
      }
    );
    req.on('error', (err) => resolve({ status: 0, body: err.message }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ status: 0, body: 'timeout' });
    });
  });
}

function checkCorsPreflight(port) {
  return new Promise((resolve) => {
    const probeOrigin = 'https://ais-dev-probe.us-east1.run.app';
    const req = http.request(
      'http://127.0.0.1:' + port + '/health',
      {
        method: 'OPTIONS',
        timeout: 1500,
        headers: {
          Origin: probeOrigin,
          'Access-Control-Request-Method': 'GET',
          'Access-Control-Request-Headers': 'authorization,content-type',
          'Access-Control-Request-Private-Network': 'true',
        },
      },
      (res) => {
        res.resume();
        const allowOrigin = String(res.headers['access-control-allow-origin'] || '');
        const allowPna = String(res.headers['access-control-allow-private-network'] || '');
        resolve({
          ok: (res.statusCode === 204 || res.statusCode === 200) && allowOrigin === probeOrigin && allowPna.toLowerCase() === 'true',
          status: res.statusCode || 0,
          allowOrigin,
          allowPna,
        });
      }
    );
    req.on('error', () => resolve({ ok: false, status: 0, allowOrigin: '', allowPna: '' }));
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, allowOrigin: '', allowPna: '' });
    });
    req.end();
  });
}

function printRecentLogs() {
  if (!fs.existsSync(LOG_PATH)) {
    console.log('(Nenhum arquivo jarvis-agent.log encontrado ainda.)');
    return;
  }
  const raw = fs.readFileSync(LOG_PATH, 'utf8');
  const lines = raw.trim().split(/\\r?\\n/).slice(-35);
  console.log('--- ULTIMAS LINHAS DO LOG (jarvis-agent.log) ---');
  for (const line of lines) {
    console.log('  ' + line);
  }
  console.log('------------------------------------------------');
}

function inspectPortOwnersWindows(port) {
  if (process.platform !== 'win32') return [];
  const psScript = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    '$port = [int]$env:JARVIS_PORT_NUM',
    '$pids = New-Object System.Collections.Generic.HashSet[int]',
    'try {',
    '  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop',
    '  foreach ($c in $conns) { if ($c.OwningProcess -gt 0) { [void]$pids.Add([int]$c.OwningProcess) } }',
    '} catch {',
    '  $lines = netstat -ano | Select-String -SimpleMatch (":" + $port + " ") | Select-String -SimpleMatch "LISTENING"',
    '  foreach ($l in $lines) {',
    '    $parts = ($l.ToString().Trim() -split " " | Where-Object { $_ -ne "" })',
    '    $pidNum = 0',
    '    if ($parts.Length -gt 0 -and [int]::TryParse($parts[$parts.Length - 1], [ref]$pidNum)) {',
    '      if ($pidNum -gt 0) { [void]$pids.Add($pidNum) }',
    '    }',
    '  }',
    '}',
    '$out = @()',
    'foreach ($pidVal in $pids) {',
    '  $proc = Get-CimInstance Win32_Process -Filter ("ProcessId = " + $pidVal)',
    '  $out += [PSCustomObject]@{',
    '    pid = $pidVal',
    '    name = if ($proc -and $proc.Name) { $proc.Name } else { "desconhecido" }',
    '    executablePath = if ($proc -and $proc.ExecutablePath) { $proc.ExecutablePath } else { "" }',
    '    commandLine = if ($proc -and $proc.CommandLine) { $proc.CommandLine } else { "" }',
    '  }',
    '}',
    '$out | ConvertTo-Json -Compress',
  ].join('\\n');

  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  try {
    const raw = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        encoding: 'utf8',
        env: { ...process.env, JARVIS_PORT_NUM: String(port) },
      }
    ).trim();
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return [];
  }
}

function killOldProcessesOnWindows() {
  if (process.platform !== 'win32') return;
  try { fs.writeFileSync(STOP_FLAG, String(Date.now())); } catch {}
  const psScript = [
    "$ErrorActionPreference = 'SilentlyContinue'",
    '$dir = $env:JARVIS_AGENT_DIR.ToLower()',
    '$selfPid = [int]$env:JARVIS_SELF_PID',
    '$parentPid = [int]$env:JARVIS_PARENT_PID',
    '$ports = @(8765, 8766, 8767, 8768, 8769, 8770)',
    '$targetPids = New-Object System.Collections.Generic.HashSet[int]',
    '$procs = Get-CimInstance Win32_Process | Where-Object {',
    '  ($_.ProcessId -ne $selfPid) -and ($_.ProcessId -ne $parentPid) -and',
    "  ($_.Name -eq 'node.exe' -or $_.Name -eq 'powershell.exe' -or $_.Name -eq 'wscript.exe') -and",
    '  $_.CommandLine -and (',
    '    $_.CommandLine.ToLower().Contains($dir) -or',
    "    $_.CommandLine -match 'agent-watchdog\\.mjs|agent\\.mjs|windows-voice-daemon\\.ps1|iniciar-oculto\\.vbs'",
    '  )',
    '}',
    'foreach ($p in $procs) { [void]$targetPids.Add([int]$p.ProcessId) }',
    'foreach ($port in $ports) {',
    '  try {',
    '    $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop',
    '    foreach ($c in $conns) {',
    '      if ($c.OwningProcess -gt 0 -and $c.OwningProcess -ne $selfPid -and $c.OwningProcess -ne $parentPid) {',
    '        [void]$targetPids.Add([int]$c.OwningProcess)',
    '      }',
    '    }',
    '  } catch {',
    '    $lines = netstat -ano | Select-String -SimpleMatch (":" + $port + " ") | Select-String -SimpleMatch "LISTENING"',
    '    foreach ($l in $lines) {',
    '      $parts = ($l.ToString().Trim() -split " " | Where-Object { $_ -ne "" })',
    '      $pidNum = 0',
    '      if ($parts.Length -gt 0 -and [int]::TryParse($parts[$parts.Length - 1], [ref]$pidNum)) {',
    '        if ($pidNum -gt 0 -and $pidNum -ne $selfPid -and $pidNum -ne $parentPid) {',
    '          [void]$targetPids.Add($pidNum)',
    '        }',
    '      }',
    '    }',
    '  }',
    '}',
    'foreach ($tpid in $targetPids) {',
    '  Stop-Process -Id $tpid -Force -ErrorAction SilentlyContinue',
    '  & taskkill.exe /F /PID $tpid /T 2>$null | Out-Null',
    '}',
  ].join('\\n');

  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  try {
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        stdio: 'ignore',
        env: {
          ...process.env,
          JARVIS_AGENT_DIR: __dirname,
          JARVIS_SELF_PID: String(process.pid),
          JARVIS_PARENT_PID: String(process.ppid || 0),
        },
      }
    );
  } catch {}
}

function tryElevatedCleanupWindows(owners) {
  if (process.platform !== 'win32' || owners.length === 0) return false;
  const pidList = owners
    .map((o) => Number(o.pid || 0))
    .filter((n) => Number.isInteger(n) && n > 0 && n !== process.pid && n !== (process.ppid || 0));
  if (pidList.length === 0) return false;

  const killCmds = pidList.map((id) => 'taskkill /F /PID ' + id + ' /T').join(' & ');
  const fullCmd = '/c schtasks /End /TN "JarvisLocalAgent" >nul 2>&1 & ' + killCmds;
  const psScript = [
    "$ErrorActionPreference = 'Stop'",
    'Start-Process -FilePath "cmd.exe" -ArgumentList $env:JARVIS_ELEVATED_ARGS -Verb RunAs -Wait -WindowStyle Hidden',
  ].join('\\n');
  const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
  try {
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      {
        stdio: 'ignore',
        env: { ...process.env, JARVIS_ELEVATED_ARGS: fullCmd },
      }
    );
    return true;
  } catch {
    return false;
  }
}

function openUrlInDefaultBrowser(targetUrl) {
  if (process.platform === 'win32') {
    const ps = 'Start-Process -FilePath $env:JARVIS_PAIR_URL';
    const encoded = Buffer.from(ps, 'utf16le').toString('base64');
    execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      {
        stdio: 'ignore',
        env: { ...process.env, JARVIS_PAIR_URL: targetUrl },
      }
    );
    return;
  }
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(opener, [targetUrl], { detached: true, stdio: 'ignore' });
  child.unref();
}

async function selectAvailablePort() {
  const candidates = PRIMARY_PORT >= 8765 && PRIMARY_PORT <= 8770
    ? [PRIMARY_PORT, ...AGENT_PORTS.filter((p) => p !== PRIMARY_PORT)]
    : [PRIMARY_PORT, ...AGENT_PORTS];
  for (const p of candidates) {
    if (!(await isTcpPortListening(p))) return p;
  }
  return null;
}

async function main() {
  console.log('==================================================================');
  console.log('  JARVIS v6.0.0 - PONTE INDESTRUTIVEL & ZERO-CONFIG MULTI-CONTA');
  console.log('==================================================================');
  console.log('[1/5] Limpeza de processos antigos nas portas 8765..8770...');
  killOldProcessesOnWindows();
  for (let i = 0; i < 12; i++) {
    if (!(await isTcpPortListening(PRIMARY_PORT))) break;
    await sleep(250);
  }

  if (await isTcpPortListening(PRIMARY_PORT)) {
    const owners = inspectPortOwnersWindows(PRIMARY_PORT);
    console.warn('');
    console.warn('[AVISO] Porta ' + PRIMARY_PORT + ' ainda ocupada por processo antigo:');
    for (const o of owners) {
      console.warn('  - PID ' + o.pid + ' (' + o.name + '): ' + (o.commandLine || o.executablePath || 'sem detalhes'));
    }
    console.warn('Tentando encerrar processo antigo com elevacao UAC...');
    if (tryElevatedCleanupWindows(owners)) {
      for (let i = 0; i < 12; i++) {
        if (!(await isTcpPortListening(PRIMARY_PORT))) break;
        await sleep(250);
      }
    }
  }

  let selectedPort = await selectAvailablePort();
  if (selectedPort === null) {
    console.error('');
    console.error('[ERRO CRITICO] Todas as portas 8765..8770 estao ocupadas e nao responderam a limpeza!');
    console.error('Clique com o botao direito em Conectar-Jarvis.bat -> "Executar como Administrador".');
    process.exit(1);
  }
  if (selectedPort !== PRIMARY_PORT) {
    console.warn('[FALLBACK] Porta ' + PRIMARY_PORT + ' bloqueada pelo Windows; assumindo automaticamente porta ' + selectedPort + '!');
  }

  try { fs.rmSync(STOP_FLAG, { force: true }); } catch {}
  try { fs.writeFileSync(ACTIVE_PORT_FILE, String(selectedPort), 'utf8'); } catch {}

  console.log('[2/5] Configurando token, pasta dados/, Chrome Bridge MV3 e atalho...');
  execFileSync(process.execPath, [path.join(__dirname, 'setup-jarvis.mjs')], {
    cwd: __dirname,
    stdio: 'inherit',
  });

  const token = fs.readFileSync(path.join(__dirname, '.jarvis-token'), 'utf8').trim();
  let cockpitUrl = ${JSON.stringify(cleanUrl)};
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(__dirname, '.jarvis-agent-config.json'), 'utf8'));
    if (cfg && typeof cfg.cockpitUrl === 'string' && /^https?:\\/\\//i.test(cfg.cockpitUrl)) {
      const parsed = new URL(cfg.cockpitUrl);
      cockpitUrl = parsed.hostname.endsWith('.run.app') ? ${JSON.stringify(AI_STUDIO_APP_URL)} : cfg.cockpitUrl;
    }
  } catch {}

  try {
    fs.writeFileSync(path.join(__dirname, '.jarvis-pair-window'), String(Date.now() + 15 * 60 * 1000), 'utf8');
  } catch {}

  console.log('[3/5] Subindo Agente v6.0.0 em 127.0.0.1:' + selectedPort + ' (aguardando ate 45s para boot em PCs com disco/antivirus)...');
  try {
    fs.writeFileSync(
      LOG_PATH,
      '[' + new Date().toISOString() + '] === Novo boot via Conectar-Jarvis v6.0.0 (porta ' + selectedPort + ') ===\\n',
      'utf8'
    );
  } catch {}

  let earlyExitCode = null;
  const spawnWatchdog = (strictPortFlag) => {
    earlyExitCode = null;
    const child = spawn(process.execPath, [path.join(__dirname, 'agent-watchdog.mjs')], {
      cwd: __dirname,
      env: { ...process.env, JARVIS_PORT: String(selectedPort), JARVIS_STRICT_PORT: strictPortFlag ? '1' : '0' },
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    child.on('exit', (code) => {
      earlyExitCode = code;
    });
    child.unref();
  };
  spawnWatchdog(true);

  let healthInfo = null;
  let retriedWatchdog = false;
  const MAX_BOOT_ATTEMPTS = 180; // 180 x 250ms = 45 segundos
  for (let attempt = 0; attempt < MAX_BOOT_ATTEMPTS; attempt++) {
    const portsToProbe = Array.from(new Set([selectedPort, ...AGENT_PORTS]));
    for (const p of portsToProbe) {
      const info = await getHealthInfo(p);
      if (info.status === 401) {
        console.error('');
        console.error('[ERRO CRITICO] /health retornou HTTP 401 (' + (info.error || 'Token invalido') + ').');
        process.exit(1);
      }
      if (info.ok && (!info.dirHash || info.dirHash === EXPECTED_DIR_HASH)) {
        healthInfo = info;
        selectedPort = info.port || p;
        break;
      }
    }
    if (healthInfo) break;

    if (!retriedWatchdog && ((earlyExitCode !== null && attempt > 4) || attempt === 80)) {
      retriedWatchdog = true;
      console.warn('[AVISO] Boot demorando mais que o normal; tentando reiniciar watchdog com fallback de porta...');
      killOldProcessesOnWindows();
      await sleep(500);
      spawnWatchdog(false);
    }
    await sleep(250);
  }

  if (!healthInfo) {
    console.error('');
    console.error('[ERRO CRITICO] O Agente Local NAO respondeu em http://127.0.0.1:' + selectedPort + '/health apos 45 segundos.');
    if (earlyExitCode !== null) {
      console.error('O watchdog encerrou com codigo: ' + earlyExitCode);
    }
    printRecentLogs();
    process.exit(1);
  }

  if (healthInfo.dirHash && healthInfo.dirHash !== EXPECTED_DIR_HASH) {
    console.error('');
    console.error('[ERRO CRITICO] A porta ' + selectedPort + ' foi respondida por outro diretorio (' + healthInfo.dirHash + ' != ' + EXPECTED_DIR_HASH + ').');
    process.exit(1);
  }

  console.log('[4/5] Validando /status autenticado + preflight CORS/Private-Network...');
  const statusCheck = await checkAuthenticatedStatus(selectedPort, token);
  if (statusCheck.status !== 200) {
    console.error('');
    console.error('[ERRO CRITICO] Porta ' + selectedPort + ' respondeu /health, mas /status falhou (HTTP ' + statusCheck.status + ').');
    console.error('Detalhe: ' + statusCheck.body);
    printRecentLogs();
    process.exit(1);
  }
  const corsCheck = await checkCorsPreflight(selectedPort);
  console.log('      [OK] Processo/PID: ' + (healthInfo.pid || '?') + ' | Porta TCP: ' + selectedPort + ' | /health: 200 | /status: 200');
  console.log('      [OK] CORS/PNA *.run.app: ' + (corsCheck.ok ? 'LIBERADO (Origin + Private-Network=true)' : 'HTTP ' + corsCheck.status));

  const pairHash =
    'jarvis_pair=' +
    encodeURIComponent(token) +
    '&jarvis_url=' +
    encodeURIComponent('http://127.0.0.1:' + selectedPort);
  const pairUrl = cockpitUrl.split('#')[0] + '#' + pairHash;

  console.log('[5/5] Agente v6.0.0 ONLINE em http://127.0.0.1:' + selectedPort + '!');
  console.log('      Painel AI Studio: ' + cockpitUrl);
  if (!noOpenBrowser) {
    let connectedOpenTab = false;
    if (!forceOpenBrowser) {
      console.log('      Verificando se voce ja esta com o Jarvis aberto no Chrome (aguardando ate 2,5s)...');
      for (let w = 0; w < 10; w++) {
        const info = await getHealthInfo(selectedPort);
        if (info.clientActive) {
          connectedOpenTab = true;
          break;
        }
        await sleep(250);
      }
    }
    if (connectedOpenTab) {
      console.log('      [OK] Painel ja conectado automaticamente na sua aba aberta (perfil Chrome preservado)!');
    } else {
      console.log('      Nenhuma aba aberta respondeu ainda. Abrindo Google AI Studio com pareamento na URL...');
      openUrlInDefaultBrowser(pairUrl);
    }
  }
  console.log('==================================================================');
}

main().catch((err) => {
  console.error('');
  console.error('[ERRO INESPERADO NO LAUNCHER]:', err instanceof Error ? err.stack || err.message : String(err));
  printRecentLogs();
  process.exit(1);
});
`;
}

export function buildPairBrowserMjs(cockpitUrl: string): string {
  const cleanUrl = resolveExternalCockpitUrl(cockpitUrl);
  return `import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
fs.writeFileSync(path.join(__dirname, '.jarvis-pair-window'), String(Date.now() + 15 * 60 * 1000), 'utf8');
let token = '';
try { token = fs.readFileSync(path.join(__dirname, '.jarvis-token'), 'utf8').trim(); } catch {}
let activePort = 8765;
try {
  const saved = Number(fs.readFileSync(path.join(__dirname, '.jarvis-active-port'), 'utf8').trim());
  if (Number.isInteger(saved) && saved >= 8765 && saved <= 8770) activePort = saved;
} catch {}
const baseUrl = ${JSON.stringify(cleanUrl)}.split('#')[0];
const pairUrl = token
  ? baseUrl + '#jarvis_pair=' + encodeURIComponent(token) + '&jarvis_url=' + encodeURIComponent('http://127.0.0.1:' + activePort)
  : baseUrl;

if (process.platform === 'win32') {
  const ps = 'Start-Process -FilePath $env:JARVIS_PAIR_URL';
  const encoded = Buffer.from(ps, 'utf16le').toString('base64');
  execFileSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
    {
      stdio: 'ignore',
      env: { ...process.env, JARVIS_PAIR_URL: pairUrl },
    }
  );
} else {
  const opener = process.platform === 'darwin' ? 'open' : 'xdg-open';
  const child = spawn(opener, [pairUrl], { detached: true, stdio: 'ignore' });
  child.unref();
}
`;
}
