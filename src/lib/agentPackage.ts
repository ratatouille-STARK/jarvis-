import JSZip from 'jszip';

export const AI_STUDIO_APP_URL =
  'https://aistudio.google.com/apps/6e967b23-a860-4e1e-b060-1b37d44269db?showAssistant=true&showPreview=true&fullscreenApplet=true';
const DEFAULT_COCKPIT_URL = AI_STUDIO_APP_URL;
const DEV_COCKPIT_ORIGIN = 'https://ais-dev-4z3lnrmmv6jzbtepbjjt27-512985079947.us-west2.run.app';
const PRE_COCKPIT_ORIGIN = 'https://ais-pre-4z3lnrmmv6jzbtepbjjt27-512985079947.us-west2.run.app';

export function isValidAiStudioAppUrl(raw: unknown): raw is string {
  if (typeof raw !== 'string') return false;
  try {
    const parsed = new URL(raw.trim().split('#')[0]);
    if (parsed.hostname === 'aistudio.google.com' && parsed.pathname.startsWith('/apps/')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function detectInitialAiStudioAppUrl(): string {
  try {
    if (typeof window !== 'undefined') {
      const saved = window.localStorage.getItem('jarvis_ai_studio_app_url');
      if (isValidAiStudioAppUrl(saved)) return saved.trim().split('#')[0];
      if (typeof document !== 'undefined' && isValidAiStudioAppUrl(document.referrer)) {
        return document.referrer.trim().split('#')[0];
      }
      if (isValidAiStudioAppUrl(window.location.href)) {
        return window.location.href.trim().split('#')[0];
      }
    }
  } catch {
    // Ignora
  }
  return AI_STUDIO_APP_URL;
}

const WINDOWS_VOICE_DAEMON_PS1 = `# Jarvis Local Wake-Word Listener (100% offline via Windows SAPI / .NET System.Speech)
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

function buildAgentMjs(cockpitOriginHint: string): string {
  return `import http from 'node:http';
import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import https from 'node:https';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const HOST = '127.0.0.1';
const PORT = Number(process.env.JARVIS_PORT || 8765);
const TOKEN_FILE = path.join(__dirname, '.jarvis-token');
const CONFIG_FILE = path.join(os.homedir(), '.jarvis-agent-config.json');
const LOCAL_CONFIG_FILE = path.join(__dirname, '.jarvis-agent-config.json');
const BOOT_LOCK_FILE = path.join(os.tmpdir(), 'jarvis_boot_greeted.lock');
const PAIR_WINDOW_FILE = path.join(__dirname, '.jarvis-pair-window');
const AGENT_STARTED_AT = Date.now();
const AGENT_VERSION = '5.6.1';
const AGENT_DIR_HASH = crypto
  .createHash('sha256')
  .update(path.resolve(__dirname).toLowerCase())
  .digest('hex')
  .slice(0, 10);

const DEFAULT_ALLOWED_ORIGINS = new Set([
  '${DEV_COCKPIT_ORIGIN}',
  '${PRE_COCKPIT_ORIGIN}',
  '${cockpitOriginHint}',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'https://localhost:3000',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
]);

let runtimeConfig = {
  cockpitUrl: '${DEFAULT_COCKPIT_URL}',
  allowedOrigins: Array.from(DEFAULT_ALLOWED_ORIGINS),
  wakeEnabled: true,
  bootVoiceEnabled: true,
};

// Telemetry & caches
let cachedBlenderBin = 'blender';
let cachedBlenderInstalled = false;
let cachedGitInstalled = false;
let cachedFfmpegInstalled = false;
let cachedPythonInstalled = false;
let cachedYtDlpInstalled = false;
let cachedAutostartInstalled = false;
let cachedChromeDetected = false;
let cachedGpuName = 'GPU Integrada / Padrão';
let cachedDiskFreeGb = 0;
let cachedDiskTotalGb = 0;
let cachedCpuLoadPct = 0;
let cachedDrives = [];
let lastScreenPeekHash = '';

// Wake-word daemon state
let wakeChild = null;
let wakeListenerSupported = process.platform === 'win32';
let wakeListenerActive = false;
let wakeListenerStatus =
  process.platform === 'win32'
    ? 'Inicializando escuta nativa...'
    : 'Escuta nativa Windows indisponível neste SO (use escuta local do PWA)';
let lastWakeEventId = '';
let lastWakeAt = 0;
let lastWakePhrase = '';
let lastClientPollAt = 0;
let lastPairClaimAt = 0;
let lastBrowserWakeLaunchAt = 0;

// Chrome Extension Bridge state
let chromeBridgeLastPollAt = 0;
const chromeCommandQueue = [];
const chromeAckWaiters = new Map();

async function dispatchChromeCommand(command, extraArgs = {}) {
  const bridgeOnline = Date.now() - chromeBridgeLastPollAt < 9000;
  if (bridgeOnline) {
    const id = 'cb_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    chromeCommandQueue.push({
      id,
      command,
      url: extraArgs.url ? String(extraArgs.url) : undefined,
      createdAt: Date.now(),
    });
    const ackRes = await new Promise((resolve) => {
      const timer = setTimeout(() => {
        chromeAckWaiters.delete(id);
        resolve(null);
      }, 4500);
      chromeAckWaiters.set(id, (payload) => {
        clearTimeout(timer);
        chromeAckWaiters.delete(id);
        resolve(payload);
      });
    });
    if (ackRes && ackRes.ok) {
      return { message: ackRes.message || ('Comando Chrome "' + command + '" executado via Extensão Bridge.') };
    }
  }

  // Fallback real via Windows / navegador quando a extensao Chrome nao esta carregada
  if (command === 'open_tab' && extraArgs.url) {
    const opened = await openUrlInBrowser(String(extraArgs.url));
    return { message: 'Guia aberta no navegador: ' + opened };
  }
  if (process.platform === 'win32') {
    const sendMap = {
      close_tab: '^w',
      exit_fullscreen: '{ESC}',
      enter_fullscreen: 'f',
      toggle_play_pause: 'k',
      next_tab: '^{TAB}',
      prev_tab: '^+{TAB}',
      reopen_tab: '^+t',
      new_tab: '^t',
    };
    const keys = sendMap[command];
    if (keys) {
      const ps = \`
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('\${keys}')
\`;
      await runPowerShellEncoded(ps);
      return {
        message: 'Atalho do navegador (' + command + ') enviado ao Windows. Para controle silencioso de segundo plano e auto-pular anúncios no YouTube, carregue a pasta chrome-extension em chrome://extensions.',
      };
    }
    if (command === 'skip_ad') {
      return {
        message: 'Para pular anúncios do YouTube automaticamente pelo DOM, carregue a pasta chrome-extension em chrome://extensions (Modo do Desenvolvedor) — bridge-config.js já foi pré-pareado pelo instalador.',
      };
    }
  }
  throw new Error('Extensão Chrome Bridge não conectada e fallback não disponível para: ' + command);
}

function isLocalOrigin(origin) {
  return /^https?:\\/\\/(localhost|127\\.0\\.0\\.1)(:\\d+)?$/i.test(String(origin || '').trim());
}

function isAiStudioRuntimeOrigin(origin) {
  return /^https:\\/\\/ais-(dev|pre)-[a-z0-9-]+(?:\\.[a-z0-9-]+)*\\.run\\.app$/i.test(String(origin || '').trim());
}

function isSafeAiStudioOrLocalCockpitUrl(raw) {
  try {
    const u = new URL(String(raw || '').split('#')[0].trim());
    if (u.hostname === 'aistudio.google.com' && u.pathname.startsWith('/apps/')) return true;
    if ((u.hostname === 'localhost' || u.hostname === '127.0.0.1') && (u.protocol === 'http:' || u.protocol === 'https:')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isTrustedOrigin(origin) {
  const clean = String(origin || '').trim();
  if (!clean) return false;
  if (clean.startsWith('chrome-extension://')) return true;
  if (DEFAULT_ALLOWED_ORIGINS.has(clean)) return true;
  if (Array.isArray(runtimeConfig.allowedOrigins) && runtimeConfig.allowedOrigins.includes(clean)) return true;
  if (isLocalOrigin(clean)) return true;
  if (isAiStudioRuntimeOrigin(clean)) return true;
  return false;
}

async function loadRuntimeConfig() {
  for (const candidate of [LOCAL_CONFIG_FILE, CONFIG_FILE]) {
    try {
      const raw = await fs.readFile(candidate, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        if (typeof parsed.cockpitUrl === 'string' && /^https?:\\/\\//i.test(parsed.cockpitUrl)) {
          let nextUrl = parsed.cockpitUrl.trim();
          try {
            const parsedUrl = new URL(nextUrl);
            if (parsedUrl.hostname.endsWith('.run.app')) {
              nextUrl = '${AI_STUDIO_APP_URL}';
            }
            DEFAULT_ALLOWED_ORIGINS.add(parsedUrl.origin);
          } catch {
            // Ignora
          }
          runtimeConfig.cockpitUrl = nextUrl;
          try {
            DEFAULT_ALLOWED_ORIGINS.add(new URL(nextUrl).origin);
          } catch {}
        }
        if (Array.isArray(parsed.allowedOrigins)) {
          for (const orig of parsed.allowedOrigins) {
            if (typeof orig === 'string' && /^https?:\\/\\//i.test(orig)) {
              DEFAULT_ALLOWED_ORIGINS.add(orig.trim());
            }
          }
        }
        if (typeof parsed.wakeEnabled === 'boolean') {
          runtimeConfig.wakeEnabled = parsed.wakeEnabled;
        }
        if (typeof parsed.bootVoiceEnabled === 'boolean') {
          runtimeConfig.bootVoiceEnabled = parsed.bootVoiceEnabled;
        }
      }
    } catch {
      // Config opcional
    }
  }
}

async function saveRuntimeConfig() {
  runtimeConfig.allowedOrigins = Array.from(DEFAULT_ALLOWED_ORIGINS);
  const payload = JSON.stringify(runtimeConfig, null, 2);
  await fs.writeFile(CONFIG_FILE, payload, { mode: 0o600 }).catch(() => {});
  await fs.writeFile(LOCAL_CONFIG_FILE, payload, { mode: 0o600 }).catch(() => {});
}

async function getOrCreateToken() {
  try {
    const existing = (await fs.readFile(TOKEN_FILE, 'utf8')).trim();
    if (existing.length >= 32) return existing;
  } catch {
    // Cria um novo token seguro na primeira execucao
  }
  const token = crypto.randomBytes(24).toString('hex');
  await fs.writeFile(TOKEN_FILE, token, { mode: 0o600 });
  return token;
}

function constantTimeEquals(a, b) {
  const bufA = Buffer.from(String(a || ''), 'utf8');
  const bufB = Buffer.from(String(b || ''), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function assertSafeUserPath(resolvedPath) {
  const normalized = path.resolve(String(resolvedPath || '')).toLowerCase();
  const normalizedTokenFile = path.resolve(TOKEN_FILE).toLowerCase();

  if (normalized === normalizedTokenFile || normalized.endsWith('.jarvis-token')) {
    throw new Error('Acesso bloqueado por seguranca ao arquivo de credenciais do Jarvis.');
  }

  const blockedSegments = [
    path.sep + '.ssh',
    path.sep + '.gnupg',
    path.sep + '.aws',
    path.sep + '.kube',
    path.sep + 'google' + path.sep + 'chrome' + path.sep + 'user data',
  ];
  for (const seg of blockedSegments) {
    if (normalized.includes(seg)) {
      throw new Error('Acesso bloqueado por seguranca: diretorio de credenciais protegido.');
    }
  }

  if (process.platform === 'win32') {
    const blockedWinRoots = [
      'c:\\\\windows',
      'c:\\\\program files',
      'c:\\\\program files (x86)',
      'c:\\\\programdata',
      'c:\\\\system volume information',
    ];
    for (const root of blockedWinRoots) {
      if (normalized === root || normalized.startsWith(root + '\\\\')) {
        throw new Error('Acesso bloqueado por seguranca: pasta critica do sistema Windows.');
      }
    }
  } else {
    const blockedUnixRoots = ['/etc', '/usr', '/bin', '/sbin', '/system'];
    for (const root of blockedUnixRoots) {
      if (normalized === root || normalized.startsWith(root + '/')) {
        throw new Error('Acesso bloqueado por seguranca: pasta critica do sistema.');
      }
    }
  }
}

function resolveUserPath(rawPath) {
  let cleaned = String(rawPath || '').replace(/\\0/g, '').trim();
  if (/^[A-Za-z]:$/.test(cleaned)) {
    cleaned = cleaned.toUpperCase() + '\\\\';
  }
  const home = os.homedir();
  const aliases = {
    home: home,
    desktop: path.join(home, 'Desktop'),
    'area de trabalho': path.join(home, 'Desktop'),
    downloads: path.join(home, 'Downloads'),
    documents: path.join(home, 'Documents'),
    documentos: path.join(home, 'Documents'),
  };

  let resolved;
  const lower = cleaned.toLowerCase();
  for (const [key, base] of Object.entries(aliases)) {
    if (lower === key) {
      resolved = base;
      break;
    }
    if (lower.startsWith(key + '/') || lower.startsWith(key + '\\\\')) {
      resolved = path.resolve(base, cleaned.slice(key.length + 1));
      break;
    }
  }
  if (!resolved) {
    if (!cleaned || cleaned === '.') resolved = home;
    else if (/^[A-Za-z]:[\\\\/]/.test(cleaned)) resolved = path.normalize(cleaned);
    else resolved = path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(home, cleaned);
  }
  assertSafeUserPath(resolved);
  return resolved;
}

function classifyExtensionCategory(fileName) {
  const ext = path.extname(String(fileName || '')).toLowerCase();
  if (['.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.txt', '.md', '.csv', '.rtf'].includes(ext)) {
    return 'documentos';
  }
  if (['.mp4', '.mkv', '.avi', '.mov', '.webm', '.mp3', '.wav', '.flac', '.m4a', '.jpg', '.jpeg', '.png', '.webp', '.svg', '.blend', '.glb'].includes(ext)) {
    return 'midia';
  }
  if (['.exe', '.msi', '.bat', '.cmd', '.zip', '.rar', '.7z', '.iso'].includes(ext)) {
    return 'instaladores';
  }
  if (['.ts', '.tsx', '.js', '.mjs', '.py', '.json', '.html', '.css', '.cpp', '.c', '.rs', '.go'].includes(ext)) {
    return 'projetos';
  }
  return 'outros';
}

function isSkippedDriveEntry(name) {
  const low = String(name || '').toLowerCase();
  return (
    low === 'system volume information' ||
    low === '$recycle.bin' ||
    low === 'windows' ||
    low === 'program files' ||
    low === 'program files (x86)' ||
    low === 'programdata' ||
    low === 'recovery' ||
    low === 'perflogs' ||
    low === 'pagefile.sys' ||
    low === 'hiberfil.sys' ||
    low === 'swapfile.sys'
  );
}

async function scanDrivesFast() {
  const detected = [];
  if (process.platform === 'win32') {
    try {
      const ps = \`
Get-CimInstance Win32_LogicalDisk | ForEach-Object {
  [PSCustomObject]@{
    DeviceID = $_.DeviceID
    VolumeName = if ($_.VolumeName) { $_.VolumeName } else { '' }
    DriveType = [int]$_.DriveType
    FileSystem = if ($_.FileSystem) { $_.FileSystem } else { '' }
    Size = if ($_.Size) { [double]$_.Size } else { 0 }
    FreeSpace = if ($_.FreeSpace) { [double]$_.FreeSpace } else { 0 }
  }
} | ConvertTo-Json -Compress
\`;
      const raw = await runPowerShellEncoded(ps);
      const parsed = raw ? JSON.parse(raw) : [];
      const arr = Array.isArray(parsed) ? parsed : [parsed];
      const mapType = (t) => {
        if (t === 2) return 'removable';
        if (t === 3) return 'fixed';
        if (t === 4) return 'network';
        if (t === 5) return 'optical';
        return 'unknown';
      };
      for (const item of arr) {
        if (!item || !item.DeviceID) continue;
        const letter = String(item.DeviceID).replace(/[:\\\\]/g, '').toUpperCase();
        if (!letter) continue;
        detected.push({
          driveLetter: letter,
          rootPath: letter + ':\\\\',
          label: String(item.VolumeName || (item.DriveType === 2 ? 'Pendrive / USB' : 'Disco Local')).trim(),
          driveType: mapType(Number(item.DriveType)),
          fileSystem: String(item.FileSystem || ''),
          totalGb: Number(((Number(item.Size) || 0) / 1e9).toFixed(1)),
          freeGb: Number(((Number(item.FreeSpace) || 0) / 1e9).toFixed(1)),
        });
      }
    } catch {
      // Fallback via Node fs para todas letras
    }

    if (detected.length === 0) {
      for (let code = 67; code <= 90; code++) {
        const letter = String.fromCharCode(code);
        const root = letter + ':\\\\';
        try {
          if (fsSync.existsSync(root)) {
            let totalGb = 0;
            let freeGb = 0;
            if (typeof fs.statfs === 'function') {
              const st = await fs.statfs(root).catch(() => null);
              if (st) {
                freeGb = Number(((Number(st.bavail) * Number(st.bsize)) / 1e9).toFixed(1));
                totalGb = Number(((Number(st.blocks) * Number(st.bsize)) / 1e9).toFixed(1));
              }
            }
            detected.push({
              driveLetter: letter,
              rootPath: root,
              label: letter === 'C' ? 'Sistema (C:)' : 'Unidade ' + letter + ':',
              driveType: letter === 'C' ? 'fixed' : 'unknown',
              fileSystem: '',
              totalGb,
              freeGb,
            });
          }
        } catch {
          // Ignora unidade inacessivel
        }
      }
    }
  } else {
    let totalGb = 0;
    let freeGb = 0;
    try {
      if (typeof fs.statfs === 'function') {
        const st = await fs.statfs('/');
        freeGb = Number(((Number(st.bavail) * Number(st.bsize)) / 1e9).toFixed(1));
        totalGb = Number(((Number(st.blocks) * Number(st.bsize)) / 1e9).toFixed(1));
      }
    } catch {}
    detected.push({
      driveLetter: '/',
      rootPath: '/',
      label: 'Sistema Principal',
      driveType: 'fixed',
      fileSystem: os.platform(),
      totalGb,
      freeGb,
    });
  }

  const enriched = [];
  for (const vol of detected) {
    const topEntries = [];
    const categoryCounts = { documentos: 0, midia: 0, instaladores: 0, projetos: 0, outros: 0 };
    try {
      const dirents = await fs.readdir(vol.rootPath, { withFileTypes: true });
      for (const entry of dirents) {
        if (isSkippedDriveEntry(entry.name)) continue;
        const full = path.join(vol.rootPath, entry.name);
        if (entry.isDirectory()) {
          if (topEntries.length < 40) {
            topEntries.push({ name: entry.name, kind: 'directory' });
          }
          try {
            const sub = await fs.readdir(full, { withFileTypes: true });
            for (const subEntry of sub.slice(0, 60)) {
              if (subEntry.isFile()) {
                const cat = classifyExtensionCategory(subEntry.name);
                categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
              }
            }
          } catch {
            // Subpasta sem permissao ignorada
          }
        } else if (entry.isFile()) {
          let sizeMb;
          try {
            const st = await fs.stat(full);
            sizeMb = Number((st.size / (1024 * 1024)).toFixed(2));
          } catch {}
          if (topEntries.length < 40) {
            topEntries.push({ name: entry.name, kind: 'file', sizeMb });
          }
          const cat = classifyExtensionCategory(entry.name);
          categoryCounts[cat] = (categoryCounts[cat] || 0) + 1;
        }
      }
    } catch {
      // Unidade nao pronta (ex: leitor de cartao vazio)
    }
    topEntries.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === 'directory' ? -1 : 1));
    enriched.push({
      ...vol,
      topEntries,
      categoryCounts,
    });
  }

  cachedDrives = enriched;
  return enriched;
}

function validateHttpUrl(rawUrl) {
  const parsed = new URL(String(rawUrl || '').trim());
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Apenas URLs http ou https sao permitidas.');
  }
  return parsed.toString();
}

function isPrivateHost(hostname) {
  const h = hostname.toLowerCase();
  if (h === 'localhost' || h === '127.0.0.1' || h === '::1' || h.endsWith('.local')) return true;
  if (/^10\\./.test(h) || /^192\\.168\\./.test(h) || /^169\\.254\\./.test(h)) return true;
  if (/^172\\.(1[6-9]|2\\d|3[0-1])\\./.test(h)) return true;
  return false;
}

async function openUrlInBrowser(urlStr) {
  const safeUrl = validateHttpUrl(urlStr);
  const platform = process.platform;
  if (platform === 'win32') {
    await execFileAsync('rundll32.exe', ['url.dll,FileProtocolHandler', safeUrl]);
  } else if (platform === 'darwin') {
    await execFileAsync('open', [safeUrl]);
  } else {
    await execFileAsync('xdg-open', [safeUrl]);
  }
  return safeUrl;
}

async function openCockpitAppWindow(token, withWake) {
  const now = Date.now();
  if (now - lastBrowserWakeLaunchAt < 5000) return;
  lastBrowserWakeLaunchAt = now;

  let base = runtimeConfig.cockpitUrl.split('#')[0];
  try {
    if (new URL(base).hostname.endsWith('.run.app')) {
      base = '${AI_STUDIO_APP_URL}';
    }
  } catch {}
  try {
    await fs.writeFile(PAIR_WINDOW_FILE, String(Date.now() + 15 * 60 * 1000));
  } catch {}
  const hashParts = [
    'jarvis_pair=' + encodeURIComponent(token),
    'jarvis_url=' + encodeURIComponent('http://' + HOST + ':' + PORT),
  ];
  if (withWake) hashParts.push('jarvis_wake=1');
  const fullUrl = base + '#' + hashParts.join('&');

  if (process.platform === 'win32') {
    try {
      const psCmd = 'Start-Process -FilePath $env:JARVIS_PAIR_URL';
      const encoded = Buffer.from(psCmd, 'utf16le').toString('base64');
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
        {
          timeout: 6000,
          windowsHide: true,
          env: { ...process.env, JARVIS_PAIR_URL: fullUrl },
        }
      );
      return;
    } catch {
      // Fallback via rundll32
    }
  }
  await openUrlInBrowser(fullUrl).catch(() => {});
}

async function findBlenderBinary() {
  if (process.platform === 'win32') {
    const baseDir = 'C:\\\\Program Files\\\\Blender Foundation';
    if (fsSync.existsSync(baseDir)) {
      const dirs = (await fs.readdir(baseDir)).sort().reverse();
      for (const dir of dirs) {
        const candidate = path.join(baseDir, dir, 'blender.exe');
        if (fsSync.existsSync(candidate)) return candidate;
      }
    }
    return 'blender.exe';
  }
  if (process.platform === 'darwin') {
    const macBin = '/Applications/Blender.app/Contents/MacOS/Blender';
    if (fsSync.existsSync(macBin)) return macBin;
  }
  return 'blender';
}

async function checkBinaryInstalled(bin, args = ['--version']) {
  try {
    await execFileAsync(bin, args, { timeout: 3000, windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

async function checkWindowsAutostartInstalled() {
  if (process.platform !== 'win32') return false;
  try {
    await execFileAsync('schtasks', ['/Query', '/TN', 'JarvisLocalAgent'], { timeout: 3000, windowsHide: true });
    return true;
  } catch {
    // Fallback: verifica pasta Inicializar ou registro HKCU Run
  }
  const startupVbs = path.join(
    process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup',
    'JarvisLocalAgent.vbs'
  );
  if (fsSync.existsSync(startupVbs)) return true;
  try {
    await execFileAsync(
      'reg',
      ['query', 'HKCU\\\\Software\\\\Microsoft\\\\Windows\\\\CurrentVersion\\\\Run', '/v', 'JarvisLocalAgent'],
      { timeout: 3000, windowsHide: true }
    );
    return true;
  } catch {
    return false;
  }
}

function computeHardwareGuardStatus() {
  const ramTotalGb = Number((os.totalmem() / 1e9).toFixed(1));
  const ramFreeGb = Number((os.freemem() / 1e9).toFixed(2));
  let hardwareTier = 'green';
  let hardwareGuardReason = \`Hardware estável (\${ramFreeGb} GB livres de \${ramTotalGb} GB). Execução local segura.\`;
  if (ramFreeGb < 1.8) {
    hardwareTier = 'red';
    hardwareGuardReason = \`RAM livre crítica (\${ramFreeGb} GB / \${ramTotalGb} GB). Processos pesados locais (Blender GUI/renders grandes) bloqueados para evitar travamento — use WebGL/nuvem.\`;
  } else if (ramFreeGb < 3.2) {
    hardwareTier = 'yellow';
    hardwareGuardReason = \`RAM livre moderada/baixa (\${ramFreeGb} GB / \${ramTotalGb} GB). Tarefas serão rodadas em prioridade baixa com threads limitadas.\`;
  }
  return { ramTotalGb, ramFreeGb, hardwareTier, hardwareGuardReason };
}

async function refreshSystemProbes() {
  cachedBlenderBin = await findBlenderBinary();
  cachedBlenderInstalled =
    cachedBlenderBin.includes('\\\\') || cachedBlenderBin.startsWith('/')
      ? fsSync.existsSync(cachedBlenderBin)
      : false;
  cachedGitInstalled = await checkBinaryInstalled('git', ['--version']);
  cachedFfmpegInstalled = await checkBinaryInstalled('ffmpeg', ['-version']);
  cachedPythonInstalled =
    (await checkBinaryInstalled(process.platform === 'win32' ? 'python' : 'python3', ['--version'])) ||
    (await checkBinaryInstalled('py', ['--version']));
  cachedYtDlpInstalled = await checkBinaryInstalled('yt-dlp', ['--version']);
  cachedAutostartInstalled = await checkWindowsAutostartInstalled();
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || '';
    cachedChromeDetected = [
      localAppData ? path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') : '',
      'C:\\\\Program Files\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe',
      'C:\\\\Program Files (x86)\\\\Google\\\\Chrome\\\\Application\\\\chrome.exe',
      'C:\\\\Program Files (x86)\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe',
      'C:\\\\Program Files\\\\Microsoft\\\\Edge\\\\Application\\\\msedge.exe',
    ]
      .filter(Boolean)
      .some((p) => fsSync.existsSync(p));
  } else {
    cachedChromeDetected =
      (await checkBinaryInstalled('google-chrome', ['--version'])) ||
      (await checkBinaryInstalled('chromium', ['--version']));
  }

  try {
    if (typeof fs.statfs === 'function') {
      const st = await fs.statfs(os.homedir());
      const freeBytes = Number(st.bavail) * Number(st.bsize);
      const totalBytes = Number(st.blocks) * Number(st.bsize);
      cachedDiskFreeGb = Number((freeBytes / 1e9).toFixed(1));
      cachedDiskTotalGb = Number((totalBytes / 1e9).toFixed(1));
    }
  } catch {
    // Fallback opcional
  }

  if (process.platform === 'win32') {
    try {
      const out = await runPowerShellEncoded(\`
$gpu = (Get-CimInstance Win32_VideoController | Select-Object -First 1 -ExpandProperty Name)
$cpu = (Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average
Write-Output ("$gpu|$cpu")
\`);
      const [gpu, load] = out.split('|');
      if (gpu && gpu.trim()) cachedGpuName = gpu.trim().slice(0, 80);
      const parsedLoad = Number(load);
      if (Number.isFinite(parsedLoad)) cachedCpuLoadPct = Math.round(parsedLoad);
    } catch {
      // Ignora falha WMI
    }
  } else {
    const load1 = os.loadavg()[0] || 0;
    const cores = Math.max(1, os.cpus().length);
    cachedCpuLoadPct = Math.min(100, Math.round((load1 / cores) * 100));
  }
}

async function runPowerShellEncoded(scriptText) {
  if (process.platform !== 'win32') {
    throw new Error('Controle visual Ghost Pilot nativo suporta Windows nesta versao.');
  }
  const encoded = Buffer.from(scriptText, 'utf16le').toString('base64');
  const { stdout } = await execFileAsync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-WindowStyle',
    'Hidden',
    '-EncodedCommand',
    encoded,
  ]);
  return stdout.trim();
}

async function speakWindowsBootGreeting() {
  if (process.platform !== 'win32' || !runtimeConfig.bootVoiceEnabled) return;
  if (process.env.JARVIS_NO_BOOT_VOICE === '1') return;

  try {
    const st = await fs.stat(BOOT_LOCK_FILE);
    if (Date.now() - st.mtimeMs < 90_000) return;
  } catch {
    // Primeiro boot recente
  }
  await fs.writeFile(BOOT_LOCK_FILE, String(Date.now())).catch(() => {});

  const ps = \`
try {
  Add-Type -AssemblyName System.Speech
  $synth = New-Object System.Speech.Synthesis.SpeechSynthesizer
  $pt = $synth.GetInstalledVoices() | Where-Object { $_.Enabled -and $_.VoiceInfo.Culture.Name -like 'pt*' } | Select-Object -First 1
  if ($pt) { $synth.SelectVoice($pt.VoiceInfo.Name) }
  $synth.Rate = 1
  $synth.Volume = 92
  $synth.Speak('Agente local do Jarvis ativo na porta 8765.')
  $synth.Dispose()
} catch {}
\`;
  runPowerShellEncoded(ps).catch(() => {});
}

function stopWindowsWakeDaemon() {
  if (wakeChild) {
    try {
      wakeChild.kill();
    } catch {
      // Ignora
    }
    wakeChild = null;
  }
  wakeListenerActive = false;
  if (wakeListenerSupported) {
    wakeListenerStatus = 'Pausado pelo operador (microfone liberado)';
  }
}

function startWindowsWakeDaemon(token) {
  if (process.platform !== 'win32') {
    wakeListenerSupported = false;
    wakeListenerActive = false;
    wakeListenerStatus = 'Escuta nativa Windows indisponível neste SO (use escuta local do PWA)';
    return;
  }
  const daemonScript = path.join(__dirname, 'windows-voice-daemon.ps1');
  if (!fsSync.existsSync(daemonScript)) {
    wakeListenerSupported = false;
    wakeListenerActive = false;
    wakeListenerStatus = 'Script windows-voice-daemon.ps1 ausente na pasta do agente';
    return;
  }
  if (wakeChild) {
    stopWindowsWakeDaemon();
  }

  wakeListenerStatus = 'Iniciando escuta nativa no Windows...';
  const child = spawn(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-ExecutionPolicy', 'Bypass', '-File', daemonScript],
    {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    }
  );
  wakeChild = child;

  let lineBuf = '';
  child.stdout.on('data', (chunk) => {
    lineBuf += chunk.toString('utf8');
    const lines = lineBuf.split(/\\r?\\n/);
    lineBuf = lines.pop() || '';
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      if (line.startsWith('STATUS:ACTIVE:')) {
        const culture = line.slice('STATUS:ACTIVE:'.length) || 'pt-BR';
        wakeListenerSupported = true;
        wakeListenerActive = true;
        wakeListenerStatus = 'Escuta nativa ativa ("Jarvis" · ' + culture + ')';
      } else if (line === 'STATUS:NO_RECOGNIZER' || line === 'STATUS:NO_ASSEMBLY') {
        wakeListenerSupported = false;
        wakeListenerActive = false;
        wakeListenerStatus = 'Windows sem pacote de fala offline — usando escuta local do PWA';
      } else if (line.startsWith('STATUS:NO_MIC:')) {
        wakeListenerSupported = true;
        wakeListenerActive = false;
        wakeListenerStatus = 'Microfone ocupado ou indisponível no Windows';
      } else if (line.startsWith('WAKE:')) {
        const payload = line.slice('WAKE:'.length);
        const [phraseRaw] = payload.split('|');
        const phrase = (phraseRaw || 'Jarvis').trim();
        lastWakeEventId = 'wk_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        lastWakeAt = Date.now();
        lastWakePhrase = phrase;

        const clientOnlineRecently = Date.now() - lastClientPollAt < 4500;
        if (!clientOnlineRecently && phrase.toLowerCase() !== 'jarvis pausa') {
          void openCockpitAppWindow(token, true);
        }
      }
    }
  });

  child.on('exit', () => {
    if (wakeChild === child) {
      wakeChild = null;
      wakeListenerActive = false;
    }
  });
}

// Ponte JSON-RPC 2.0 para servidores MCP locais via stdio (sem shell: true)
async function runStdioMcpRpc(command, cmdArgs, method, params) {
  const cleanCmd = String(command || '').trim();
  if (!cleanCmd || /[\\r\\n\\0]/.test(cleanCmd)) {
    throw new Error('Comando MCP local invalido.');
  }
  const safeArgs = Array.isArray(cmdArgs)
    ? cmdArgs.slice(0, 12).map((a) => String(a))
    : [];

  return new Promise((resolve, reject) => {
    const child = spawn(cleanCmd, safeArgs, {
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stdoutBuffer = '';
    let stderrText = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error('Tempo limite ao aguardar resposta do servidor MCP local.'));
      }
    }, 12000);

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {
        // Ignora
      }
      if (err) reject(err);
      else resolve(val);
    };

    child.on('error', (err) => {
      finish(new Error('Nao foi possivel iniciar MCP "' + cleanCmd + '": ' + err.message));
    });

    child.stderr.on('data', (d) => {
      stderrText += d.toString();
    });

    child.stdout.on('data', (chunk) => {
      stdoutBuffer += chunk.toString();
      const lines = stdoutBuffer.split('\\n');
      stdoutBuffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const msg = JSON.parse(trimmed);
          if (msg.id === 1 && msg.result) {
            child.stdin.write(
              JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\\n'
            );
            child.stdin.write(
              JSON.stringify({ jsonrpc: '2.0', id: 2, method, params: params || {} }) + '\\n'
            );
          } else if (msg.id === 2) {
            if (msg.error) {
              finish(new Error(msg.error.message || 'Erro JSON-RPC no MCP local.'));
            } else {
              finish(null, msg.result);
            }
          }
        } catch {
          // Ignora linhas nao JSON
        }
      }
    });

    child.on('close', (code) => {
      if (!settled) {
        finish(new Error('Servidor MCP encerrou (codigo ' + code + '): ' + stderrText.slice(0, 300)));
      }
    });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'jarvis-pc-agent', version: AGENT_VERSION },
        },
      }) + '\\n'
    );
  });
}

function getMissionBases() {
  const home = os.homedir();
  return {
    Jarvis_Workspace: path.resolve(home, 'Jarvis_Workspace'),
    Projetos: path.resolve(home, 'Projetos'),
  };
}

function isPathInsideBase(resolvedPath, baseDir) {
  return resolvedPath === baseDir || resolvedPath.startsWith(baseDir + path.sep);
}

async function resolveMissionPath(workspaceFolder, fileName) {
  const bases = getMissionBases();
  const baseDir = workspaceFolder === 'Projetos' ? bases.Projetos : bases.Jarvis_Workspace;
  await fs.mkdir(baseDir, { recursive: true });
  const cleanRel = String(fileName || 'script.txt').replace(/\\0/g, '').replace(/^([/\\\\])+/, '');
  const resolved = path.resolve(baseDir, cleanRel);
  if (!isPathInsideBase(resolved, baseDir)) {
    throw new Error('Acesso bloqueado: o arquivo deve permanecer dentro da pasta whitelist autorizada.');
  }
  await fs.mkdir(path.dirname(resolved), { recursive: true });
  return { baseDir, resolved };
}

async function runBlenderMissionHeadless(workspaceFolder, targetFileName, script) {
  const { baseDir, resolved: scriptFile } = await resolveMissionPath(workspaceFolder, targetFileName);
  await fs.writeFile(scriptFile, String(script || ''), 'utf8');

  const stamp = Date.now();
  const previewPng = path.join(os.tmpdir(), \`jarvis_preview_\${stamp}.png\`);
  const blendName = targetFileName.replace(/\\.[^.]+$/, '') + '.blend';
  const blendOut = path.resolve(baseDir, blendName);
  if (!isPathInsideBase(blendOut, baseDir)) {
    throw new Error('Caminho .blend fora da whitelist bloqueado.');
  }

  const wrapperPath = path.join(os.tmpdir(), \`jarvis_mission_wrap_\${stamp}.py\`);
  const wrapperCode = \`import bpy, sys, traceback

script_path = r"""\${scriptFile.replace(/\\\\/g, '\\\\\\\\')}"""
preview_path = r"""\${previewPng.replace(/\\\\/g, '\\\\\\\\')}"""
blend_path = r"""\${blendOut.replace(/\\\\/g, '\\\\\\\\')}"""

try:
    with open(script_path, 'r', encoding='utf-8') as f:
        code = f.read()
    exec(compile(code, script_path, 'exec'), {'__name__': '__main__'})
except Exception:
    traceback.print_exc()
    sys.exit(1)

scene = bpy.context.scene
if scene.camera is None:
    cams = [obj for obj in bpy.data.objects if obj.type == 'CAMERA']
    if cams:
        scene.camera = cams[0]
    else:
        bpy.ops.object.camera_add(location=(5.5, -5.5, 4.0), rotation=(1.1, 0.0, 0.785))
        scene.camera = bpy.context.active_object

lights = [obj for obj in bpy.data.objects if obj.type == 'LIGHT']
if not lights:
    bpy.ops.object.light_add(type='SUN', location=(4.0, -4.0, 6.0))
    bpy.context.active_object.data.energy = 3.0

scene.render.resolution_x = 480
scene.render.resolution_y = 270
scene.render.resolution_percentage = 100
scene.render.image_settings.file_format = 'PNG'
scene.render.filepath = preview_path
if hasattr(scene, 'cycles') and scene.render.engine == 'CYCLES':
    scene.cycles.samples = 8

bpy.ops.wm.save_as_mainfile(filepath=blend_path)
bpy.ops.render.render(write_still=True)
print('JARVIS_BLENDER_OK')
\`;

  const guard = computeHardwareGuardStatus();
  if (guard.hardwareTier === 'red') {
    return {
      exitCode: 1,
      stdout: '',
      stderr: guard.hardwareGuardReason + ' Libere RAM ou feche abas/programas antes de renderizar no Blender local.',
      previewImageBase64: '',
      blendOutputPath: '',
      scriptFile,
    };
  }

  await fs.writeFile(wrapperPath, wrapperCode, 'utf8');
  const blenderBin = cachedBlenderBin || (await findBlenderBinary());

  let exitCode = 0;
  let stdout = '';
  let stderr = '';
  try {
    const childPromise = execFileAsync(blenderBin, ['--background', '--python', wrapperPath], {
      timeout: 90000,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    if (childPromise.child && typeof childPromise.child.pid === 'number') {
      try {
        os.setPriority(childPromise.child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
      } catch {}
    }
    const res = await childPromise;
    stdout = String(res.stdout || '');
    stderr = String(res.stderr || '');
  } catch (err) {
    exitCode = typeof err?.code === 'number' ? err.code : 1;
    stdout = String(err?.stdout || '');
    stderr = String(err?.stderr || err?.message || '');
  } finally {
    await fs.rm(wrapperPath, { force: true }).catch(() => {});
  }

  let previewImageBase64 = '';
  if (fsSync.existsSync(previewPng)) {
    const buf = await fs.readFile(previewPng);
    previewImageBase64 = buf.toString('base64');
    await fs.rm(previewPng, { force: true }).catch(() => {});
  }

  return {
    exitCode,
    stdout: stdout.slice(-2500),
    stderr: stderr.slice(-2500),
    previewImageBase64,
    blendOutputPath: fsSync.existsSync(blendOut) ? blendOut : '',
    scriptFile,
  };
}

async function runCodeMissionCheck(workspaceFolder, targetFileName, script, verifyCommand) {
  const { baseDir, resolved: targetFile } = await resolveMissionPath(workspaceFolder, targetFileName);
  await fs.writeFile(targetFile, String(script || ''), 'utf8');

  const rawCmd = String(verifyCommand || '').trim();
  if (/\\b(push|rm|del|rmdir|format|shutdown|reg)\\b/i.test(rawCmd)) {
    throw new Error('Comando bloqueado pela politica de seguranca da Missao Sandbox.');
  }

  let bin = '';
  let cmdArgs = [];
  if (rawCmd.startsWith('node --check')) {
    bin = 'node';
    cmdArgs = ['--check', targetFile];
  } else if (rawCmd.startsWith('python -m py_compile')) {
    bin = process.platform === 'win32' ? 'python' : 'python3';
    cmdArgs = ['-m', 'py_compile', targetFile];
  } else if (rawCmd.startsWith('git status')) {
    bin = 'git';
    cmdArgs = ['-C', baseDir, 'status', '--short'];
  } else if (targetFile.endsWith('.js') || targetFile.endsWith('.mjs') || targetFile.endsWith('.cjs')) {
    bin = 'node';
    cmdArgs = ['--check', targetFile];
  } else if (targetFile.endsWith('.py')) {
    bin = process.platform === 'win32' ? 'python' : 'python3';
    cmdArgs = ['-m', 'py_compile', targetFile];
  } else {
    return {
      exitCode: 0,
      stdout: \`Arquivo salvo em \${targetFile} dentro da whitelist.\`,
      stderr: '',
      targetFile,
    };
  }

  let exitCode = 0;
  let stdout = '';
  let stderr = '';
  try {
    const res = await execFileAsync(bin, cmdArgs, {
      cwd: baseDir,
      timeout: 30000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    });
    stdout = String(res.stdout || \`Verificado com sucesso (\${bin}): \${targetFile}\`);
    stderr = String(res.stderr || '');
  } catch (err) {
    exitCode = typeof err?.code === 'number' ? err.code : 1;
    stdout = String(err?.stdout || '');
    stderr = String(err?.stderr || err?.message || '');
  }

  return {
    exitCode,
    stdout: stdout.slice(-2000),
    stderr: stderr.slice(-2000),
    targetFile,
  };
}

async function downloadFileToDownloads(urlStr, suggestedName) {
  const parsed = new URL(validateHttpUrl(urlStr));
  if (parsed.protocol !== 'https:') {
    throw new Error('Por seguranca, downloads exigem URL https://.');
  }
  if (isPrivateHost(parsed.hostname)) {
    throw new Error('Endereco de rede local bloqueado para download.');
  }
  const safeName = path.basename(String(suggestedName || parsed.pathname.split('/').pop() || 'arquivo_jarvis.bin'))
    .replace(/[^a-zA-Z0-9._-]/g, '_');
  const destPath = path.join(os.homedir(), 'Downloads', safeName);

  await new Promise((resolve, reject) => {
    const req = https.get(parsed.toString(), (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        downloadFileToDownloads(res.headers.location, safeName).then(resolve).catch(reject);
        return;
      }
      if (res.statusCode !== 200) {
        reject(new Error('Falha no download. Status HTTP: ' + res.statusCode));
        return;
      }
      const stream = fsSync.createWriteStream(destPath);
      res.pipe(stream);
      stream.on('finish', () => stream.close(resolve));
      stream.on('error', reject);
    });
    req.on('error', reject);
  });

  const stat = await fs.stat(destPath);
  return { destPath, bytes: stat.size };
}

async function handleExecute(toolName, args) {
  switch (toolName) {
    case 'propose_file_action': {
      const op = String(args.operation || 'list');
      const target = resolveUserPath(args.targetPath);

      if (op === 'list') {
        const items = await fs.readdir(target, { withFileTypes: true });
        const list = [];
        for (const d of items.slice(0, 120)) {
          if (isSkippedDriveEntry(d.name)) continue;
          let sizeMb;
          if (!d.isDirectory()) {
            try {
              const st = await fs.stat(path.join(target, d.name));
              sizeMb = Number((st.size / (1024 * 1024)).toFixed(2));
            } catch {}
          }
          list.push({
            name: d.name,
            type: d.isDirectory() ? 'pasta' : 'arquivo',
            ...(sizeMb !== undefined ? { sizeMb } : {}),
          });
        }
        return { message: \`Listados \${list.length} itens em \${target}\`, items: list };
      }
      if (op === 'read') {
        const content = await fs.readFile(target, 'utf8');
        return { message: \`Arquivo lido: \${target}\`, preview: content.slice(0, 4000) };
      }
      if (op === 'write') {
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, String(args.content || ''), 'utf8');
        return { message: \`Arquivo salvo com sucesso em \${target}\` };
      }
      if (op === 'mkdir') {
        await fs.mkdir(target, { recursive: true });
        return { message: \`Pasta criada em \${target}\` };
      }
      if (op === 'delete') {
        await fs.rm(target, { recursive: true, force: false });
        return { message: \`Removido com sua permissao: \${target}\` };
      }
      if (op === 'move') {
        const dest = resolveUserPath(args.destinationPath);
        await fs.mkdir(path.dirname(dest), { recursive: true });
        await fs.rename(target, dest);
        return { message: \`Movido de \${target} para \${dest}\` };
      }
      throw new Error('Operacao de arquivo desconhecida: ' + op);
    }

    case 'scan_pc_drives': {
      const drives = await scanDrivesFast();
      const summaryLines = drives.map((d) => {
        const typeLabel = d.driveType === 'removable' ? 'Pendrive/USB' : d.driveType === 'fixed' ? 'Disco' : d.driveType;
        const sample = (d.topEntries || []).slice(0, 8).map((e) => e.name).join(', ') || 'sem itens visíveis';
        return \`- \${d.rootPath} (\${d.label} · \${typeLabel} · \${d.freeGb} GB livres / \${d.totalGb} GB): \${sample}\`;
      });
      return {
        message: drives.length > 0
          ? \`Unidades encontradas no PC (\${drives.length}):\\n\${summaryLines.join('\\n')}\`
          : 'Nenhuma unidade extra detectada no momento.',
        drives,
      };
    }

    case 'propose_browser_youtube': {
      const url = args.resolvedUrl || args.queryOrUrl;
      const opened = await openUrlInBrowser(url);
      const wantFullscreen = Boolean(args.fullscreen) && /youtube\\.com\\/watch|youtu\\.be/i.test(opened);
      if (wantFullscreen && process.platform === 'win32') {
        setTimeout(() => {
          const ps = \`
Start-Sleep -Milliseconds 2600
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('f')
\`;
          runPowerShellEncoded(ps).catch(() => {});
        }, 50);
      }
      return {
        message: wantFullscreen
          ? \`Reproduzindo direto em tela cheia no navegador: \${opened}\`
          : \`Navegador aberto em: \${opened}\`,
      };
    }

    case 'propose_pc_optimization': {
      const report = [];
      if (args.cleanTempFiles) {
        const tempDir = os.tmpdir();
        let removedCount = 0;
        let freedBytes = 0;
        const entries = await fs.readdir(tempDir, { withFileTypes: true });
        for (const entry of entries.slice(0, 200)) {
          const full = path.join(tempDir, entry.name);
          try {
            const st = await fs.stat(full);
            await fs.rm(full, { recursive: true, force: true });
            removedCount++;
            freedBytes += st.size || 0;
          } catch {
            // Ignora arquivos em uso pelo sistema
          }
        }
        report.push(\`Limpeza TEMP: \${removedCount} itens removidos (~\${(freedBytes / (1024 * 1024)).toFixed(2)} MB).\`);
      }

      if (args.flushDns && process.platform === 'win32') {
        const { stdout } = await execFileAsync('ipconfig', ['/flushdns'], { windowsHide: true });
        report.push('Cache DNS limpo: ' + stdout.trim().split('\\n')[0]);
      }

      if (args.powerPlan && process.platform === 'win32') {
        const guid =
          args.powerPlan === 'high_performance'
            ? '8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c'
            : '381b4222-f694-41f0-9685-ff5bb260df2e';
        await execFileAsync('powercfg', ['/setactive', guid], { windowsHide: true });
        report.push('Plano de energia atualizado para: ' + args.powerPlan);
      }

      if (args.inspectHeavyProcesses && process.platform === 'win32') {
        const { stdout } = await execFileAsync('powershell.exe', [
          '-NoProfile',
          '-WindowStyle',
          'Hidden',
          '-Command',
          'Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 6 Name, @{N="RAM_MB";E={[math]::Round($_.WorkingSet64/1MB,1)}} | ConvertTo-Json -Compress',
        ]);
        report.push('Top processos em RAM: ' + stdout.trim());
      }

      return { message: report.join(' | ') || 'Diagnostico concluido.' };
    }

    case 'propose_blender_modeling': {
      const script = String(args.pythonScript || '');
      if (!script.trim()) throw new Error('Script Python do Blender vazio.');
      const guard = computeHardwareGuardStatus();
      if (guard.hardwareTier === 'red' && args.forceHeavy !== true) {
        throw new Error(
          guard.hardwareGuardReason + ' Use a prévia 3D leve Three.js no painel ou feche programas para liberar RAM.'
        );
      }
      const scriptPath = path.join(os.tmpdir(), \`jarvis_blender_\${Date.now()}.py\`);
      await fs.writeFile(scriptPath, script, 'utf8');
      const blenderBin = cachedBlenderBin || (await findBlenderBinary());
      const cliArgs = args.openGui === false ? ['--background', '--python', scriptPath] : ['--python', scriptPath];
      const child = spawn(blenderBin, cliArgs, { detached: true, stdio: 'ignore' });
      try {
        if (typeof child.pid === 'number') {
          os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
        }
      } catch {}
      child.unref();
      return {
        message: \`Blender iniciado em prioridade baixa (\${blenderBin}) com o script \${scriptPath}.\`,
        scriptPath,
      };
    }

    case 'run_ffmpeg_light': {
      const op = String(args.operation || 'probe');
      const inputPath = resolveUserPath(args.inputPath || '');
      if (!fsSync.existsSync(inputPath)) {
        throw new Error('Arquivo de mídia não encontrado: ' + inputPath);
      }
      if (!cachedFfmpegInstalled && !(await checkBinaryInstalled('ffmpeg', ['-version']))) {
        throw new Error('FFmpeg não encontrado no PATH deste PC. Use a análise multimodal pelo navegador ou instale via winget Gyan.FFmpeg.');
      }
      const bases = getMissionBases();
      await fs.mkdir(bases.Jarvis_Workspace, { recursive: true });

      if (op === 'probe') {
        try {
          const { stderr } = await execFileAsync('ffmpeg', ['-hide_banner', '-i', inputPath], {
            timeout: 15000,
            windowsHide: true,
          });
          return { message: stderr.slice(0, 1800) };
        } catch (err) {
          return { message: String(err?.stderr || err?.message || '').slice(0, 1800) };
        }
      }

      const outName = path
        .basename(String(args.outputName || ('jarvis_media_' + Date.now() + (op === 'extract_audio_mp3' ? '.mp3' : '.mp4'))))
        .replace(/[^a-zA-Z0-9._-]/g, '_');
      const outPath = path.resolve(bases.Jarvis_Workspace, outName);
      if (!isPathInsideBase(outPath, bases.Jarvis_Workspace)) {
        throw new Error('Arquivo de saída bloqueado fora da pasta Jarvis_Workspace.');
      }

      let ffArgs = [];
      if (op === 'extract_audio_mp3') {
        ffArgs = ['-y', '-threads', '2', '-i', inputPath, '-vn', '-ac', '1', '-ar', '16000', '-b:a', '48k', outPath];
      } else if (op === 'trim_compress') {
        const startSec = Math.max(0, Number(args.startSec || 0));
        const durationSec = Math.max(1, Math.min(600, Number(args.durationSec || 30)));
        ffArgs = [
          '-y',
          '-threads',
          '2',
          '-ss',
          String(startSec),
          '-t',
          String(durationSec),
          '-i',
          inputPath,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '24',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          outPath,
        ];
      } else if (op === 'burn_srt') {
        const srtContent = String(args.srtContent || '').trim();
        if (!srtContent) throw new Error('Conteúdo SRT vazio para legendagem.');
        const srtFile = path.resolve(bases.Jarvis_Workspace, 'legenda_' + Date.now() + '.srt');
        await fs.writeFile(srtFile, srtContent, 'utf8');
        const escapedSrt = srtFile.replace(/\\\\/g, '/').replace(/:/g, '\\\\:');
        ffArgs = [
          '-y',
          '-threads',
          '2',
          '-i',
          inputPath,
          '-vf',
          \`subtitles='\${escapedSrt}'\`,
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '23',
          '-c:a',
          'copy',
          outPath,
        ];
      } else {
        throw new Error('Operação FFmpeg desconhecida: ' + op);
      }

      const p = execFileAsync('ffmpeg', ffArgs, {
        timeout: 120000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      });
      if (p.child && typeof p.child.pid === 'number') {
        try {
          os.setPriority(p.child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
        } catch {}
      }
      await p;
      return { message: \`Mídia processada em modo leve (-threads 2): \${outPath}\`, outputPath: outPath };
    }

    case 'propose_download_or_install': {
      const mode = String(args.mode || '');
      if (mode === 'download_file') {
        const result = await downloadFileToDownloads(String(args.packageIdOrUrl), String(args.targetLabel));
        return { message: \`Download salvo em \${result.destPath} (\${(result.bytes / 1024).toFixed(1)} KB).\` };
      }
      if (mode === 'install_winget') {
        if (process.platform !== 'win32') throw new Error('winget esta disponivel apenas no Windows.');
        const pkgId = String(args.packageIdOrUrl || '').trim();
        if (!/^[A-Za-z0-9._-]+$/.test(pkgId)) {
          throw new Error('ID de pacote winget invalido.');
        }
        const { stdout } = await execFileAsync('winget', [
          'install',
          '--id',
          pkgId,
          '-e',
          '--accept-source-agreements',
          '--accept-package-agreements',
        ]);
        return { message: \`Instalacao via winget concluida para \${pkgId}: \${stdout.slice(0, 500)}\` };
      }
      throw new Error('Modo de download/instalacao invalido.');
    }

    case 'propose_git_operation': {
      const repoPath = resolveUserPath(args.repoPath || '.');
      const op = String(args.operation || 'status');
      if (op === 'status') {
        const { stdout } = await execFileAsync('git', ['-C', repoPath, 'status', '--short', '--branch']);
        return { message: stdout.trim() || 'Repositorio limpo (sem alteracoes pendentes).' };
      }
      if (op === 'diff') {
        const { stdout } = await execFileAsync('git', ['-C', repoPath, 'diff', '--stat']);
        return { message: stdout.trim() || 'Nenhuma diferenca nao commitada encontrada.' };
      }
      if (op === 'log') {
        const { stdout } = await execFileAsync('git', ['-C', repoPath, 'log', '-n', '10', '--oneline']);
        return { message: stdout.trim() || 'Nenhum commit encontrado.' };
      }
      if (op === 'branches') {
        const { stdout } = await execFileAsync('git', ['-C', repoPath, 'branch', '-a']);
        return { message: stdout.trim() || 'Nenhuma branch listada.' };
      }
      if (op === 'commit') {
        const commitMsg = String(args.commitMessage || 'Atualizacao via Jarvis').trim().slice(0, 200);
        await execFileAsync('git', ['-C', repoPath, 'add', '-A']);
        const { stdout } = await execFileAsync('git', ['-C', repoPath, 'commit', '-m', commitMsg]);
        return { message: stdout.trim() || 'Commit criado com sucesso.' };
      }
      throw new Error('Operacao Git nao suportada: ' + op);
    }

    case 'propose_screen_vision_action': {
      const action = String(args.action || 'capture_screen');
      if (action === 'capture_screen') {
        const tempPng = path.join(os.tmpdir(), \`jarvis_screen_\${Date.now()}.png\`);
        const escapedPath = tempPng.replace(/'/g, "''");
        const reg = args.region && typeof args.region === 'object' ? args.region : null;
        const rx = reg ? Math.max(0, Math.round(Number(reg.x || 0))) : -1;
        const ry = reg ? Math.max(0, Math.round(Number(reg.y || 0))) : -1;
        const rw = reg ? Math.max(64, Math.round(Number(reg.width || 0))) : 0;
        const rh = reg ? Math.max(64, Math.round(Number(reg.height || 0))) : 0;

        const ps = \`
Add-Type -TypeDefinition '
using System;
using System.Runtime.InteropServices;
public class JarvisDpiCap {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'
[JarvisDpiCap]::SetProcessDPIAware() | Out-Null
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$capX = $bounds.X
$capY = $bounds.Y
$capW = $bounds.Width
$capH = $bounds.Height
if (\${rx} -ge 0 -and \${rw} -ge 64 -and \${rh} -ge 64) {
  $capX = [Math]::Min($bounds.Right - 64, [Math]::Max($bounds.X, \${rx}))
  $capY = [Math]::Min($bounds.Bottom - 64, [Math]::Max($bounds.Y, \${ry}))
  $capW = [Math]::Min($bounds.Right - $capX, \${rw})
  $capH = [Math]::Min($bounds.Bottom - $capY, \${rh})
}
$bmp = New-Object System.Drawing.Bitmap($capW, $capH)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($capX, $capY, 0, 0, (New-Object System.Drawing.Size($capW, $capH)))
$bmp.Save('\${escapedPath}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output "$($capW)x$($capH)"
\`;
        const dims = await runPowerShellEncoded(ps);
        const bytes = await fs.readFile(tempPng);
        await fs.rm(tempPng, { force: true });
        const [wStr, hStr] = dims.split('x');
        return {
          message: rx >= 0
            ? \`Recorte HD 1:1 DPI-Aware capturado (\${dims} em X=\${rx}, Y=\${ry}).\`
            : \`Captura de tela 1:1 DPI-Aware realizada (\${dims}).\`,
          screenshotDataUrl: 'data:image/png;base64,' + bytes.toString('base64'),
          screenWidth: Number(wStr) || 1920,
          screenHeight: Number(hStr) || 1080,
        };
      }

      if (action === 'click_xy' || action === 'double_click_xy' || action === 'right_click_xy') {
        const x = Math.round(Number(args.x || 0));
        const y = Math.round(Number(args.y || 0));
        const clicks = action === 'double_click_xy' ? 2 : 1;
        const downFlag = action === 'right_click_xy' ? '0x0008' : '0x0002';
        const upFlag = action === 'right_click_xy' ? '0x0010' : '0x0004';
        const ps = \`
Add-Type -TypeDefinition '
using System;
using System.Runtime.InteropServices;
public class JarvisMouse {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, int dwExtraInfo);
}
'
[JarvisMouse]::SetProcessDPIAware() | Out-Null
[JarvisMouse]::SetCursorPos(\${x}, \${y})
for ($i = 0; $i -lt \${clicks}; $i++) {
  [JarvisMouse]::mouse_event(\${downFlag}, 0, 0, 0, 0)
  [JarvisMouse]::mouse_event(\${upFlag}, 0, 0, 0, 0)
  Start-Sleep -Milliseconds 60
}
\`;
        await runPowerShellEncoded(ps);
        return { message: \`Clique DPI-Aware executado em X=\${x}, Y=\${y} (\${action}).\` };
      }

      if (action === 'type_text') {
        const rawText = String(args.text || '').slice(0, 500);
        const safeSendKeys = rawText.replace(/([+^%~(){}\\[\\]])/g, '{$1}');
        const ps = \`
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('\${safeSendKeys.replace(/'/g, "''")}')
\`;
        await runPowerShellEncoded(ps);
        return { message: 'Texto digitado na janela ativa.' };
      }

      if (action === 'hotkey') {
        const keyMap = {
          ENTER: '{ENTER}',
          TAB: '{TAB}',
          ESC: '{ESC}',
          SPACE: ' ',
          F: 'f',
          M: 'm',
          K: 'k',
          J: 'j',
          L: 'l',
          UP: '{UP}',
          DOWN: '{DOWN}',
          LEFT: '{LEFT}',
          RIGHT: '{RIGHT}',
          'ALT+TAB': '%{TAB}',
          'ALT+F4': '%{F4}',
          'CTRL+C': '^c',
          'CTRL+V': '^v',
          'CTRL+S': '^s',
          'CTRL+W': '^w',
          'CTRL+T': '^t',
          'CTRL+SHIFT+T': '^+t',
          'CTRL+TAB': '^{TAB}',
          'CTRL+SHIFT+TAB': '^+{TAB}',
          'CTRL+F': '^f',
          'WIN+D': '^{ESC}',
        };
        const upper = String(args.keys || '').toUpperCase().trim();
        const mapped = keyMap[upper];
        if (!mapped) throw new Error('Atalho nao permitido na lista segura: ' + upper);
        const ps = \`
Add-Type -AssemblyName System.Windows.Forms
[System.Windows.Forms.SendKeys]::SendWait('\${mapped}')
\`;
        await runPowerShellEncoded(ps);
        return { message: \`Atalho \${upper} enviado.\` };
      }

      throw new Error('Acao Ghost Pilot desconhecida: ' + action);
    }

    case 'propose_chrome_control': {
      const command = String(args.command || 'toggle_play_pause');
      return await dispatchChromeCommand(command, args);
    }

    case 'propose_system_settings': {
      const actionType = String(args.actionType || 'system_info');
      if (actionType === 'system_info') {
        return {
          message: \`Host: \${os.hostname()} | OS: \${os.platform()} \${os.release()} | RAM Livre: \${(os.freemem() / 1e9).toFixed(2)} GB / \${(os.totalmem() / 1e9).toFixed(2)} GB\`,
        };
      }
      if (actionType === 'open_app' && process.platform === 'win32') {
        const appMap = {
          calculadora: 'calc.exe',
          calc: 'calc.exe',
          bloco: 'notepad.exe',
          notepad: 'notepad.exe',
          explorer: 'explorer.exe',
          arquivos: 'explorer.exe',
          configuracoes: 'ms-settings:',
          settings: 'ms-settings:',
        };
        const key = String(args.parameter || '').toLowerCase().trim();
        const exe = appMap[key];
        if (!exe) {
          throw new Error('Aplicativo nao esta na lista de abertura rapida segura: ' + key);
        }
        if (exe.startsWith('ms-settings:')) {
          await execFileAsync('rundll32.exe', ['url.dll,FileProtocolHandler', exe]);
        } else {
          const child = spawn(exe, [], { detached: true, stdio: 'ignore' });
          child.unref();
        }
        return { message: \`Aplicativo aberto: \${exe}\` };
      }
      throw new Error('Acao de sistema nao suportada nesta versao: ' + actionType);
    }

    case 'propose_mcp_tool': {
      const command = String(args.endpointOrCommand || '');
      const cmdArgs = Array.isArray(args.commandArgs) ? args.commandArgs : [];
      const mcpToolName = String(args.mcpToolName || '');
      const mcpArguments = args.mcpArguments || {};
      const result = await runStdioMcpRpc(command, cmdArgs, 'tools/call', {
        name: mcpToolName,
        arguments: mcpArguments,
      });
      const content = Array.isArray(result?.content) ? result.content : [];
      const text = content
        .map((c) => (c && typeof c.text === 'string' ? c.text : JSON.stringify(c)))
        .join('\\n');
      return { message: text || JSON.stringify(result) };
    }

    default:
      throw new Error('Ferramenta desconhecida: ' + toolName);
  }
}

async function readJsonBody(req) {
  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 5 * 1024 * 1024) throw new Error('Payload excedeu 5 MB.');
  }
  return JSON.parse(body || '{}');
}

function isAllowedHostHeader(hostHeader) {
  const h = String(hostHeader || '').toLowerCase().trim();
  return h === \`127.0.0.1:\${PORT}\` || h === \`localhost:\${PORT}\`;
}

async function main() {
  await loadRuntimeConfig();
  const token = await getOrCreateToken();

  const server = http.createServer(async (req, res) => {
    if (!isAllowedHostHeader(req.headers.host)) {
      res.writeHead(403, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Host header bloqueado (protecao DNS Rebinding).' }));
      return;
    }

    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.trim() : '';
    if (origin) {
      if (!isTrustedOrigin(origin)) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Origem nao autorizada na allowlist do Agente Local.' }));
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      res.setHeader('Access-Control-Max-Age', '600');
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url || '/', \`http://127.0.0.1:\${PORT}\`);

    if (req.method === 'GET' && urlObj.pathname === '/health') {
      const clientActive = Date.now() - Math.max(lastClientPollAt, lastPairClaimAt) < 12000;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          service: 'jarvis-pc-agent',
          version: AGENT_VERSION,
          pid: process.pid,
          dirHash: AGENT_DIR_HASH,
          clientActive,
          callerOriginAllowed: origin ? isTrustedOrigin(origin) : true,
        })
      );
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/pair/claim') {
      const originAllowed = Boolean(origin) && !origin.startsWith('chrome-extension://') && isTrustedOrigin(origin);
      if (!originAllowed) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Origem nao autorizada para pareamento automatico.' }));
        return;
      }
      let windowValid = Date.now() - AGENT_STARTED_AT < 10 * 60 * 1000;
      try {
        const until = Number(fsSync.readFileSync(PAIR_WINDOW_FILE, 'utf8').trim());
        if (Number.isFinite(until) && until > Date.now()) {
          windowValid = true;
        }
      } catch {}
      if (!windowValid) {
        res.writeHead(403, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'Janela de pareamento expirada. Execute Conectar-Jarvis.bat para reabrir.' }));
        return;
      }

      let configChanged = false;
      if (!DEFAULT_ALLOWED_ORIGINS.has(origin)) {
        DEFAULT_ALLOWED_ORIGINS.add(origin);
        configChanged = true;
      }
      try {
        const parsed = await readJsonBody(req);
        if (typeof parsed?.cockpitUrl === 'string' && isSafeAiStudioOrLocalCockpitUrl(parsed.cockpitUrl)) {
          const cleanNewUrl = parsed.cockpitUrl.trim().split('#')[0];
          if (cleanNewUrl !== runtimeConfig.cockpitUrl) {
            runtimeConfig.cockpitUrl = cleanNewUrl;
            configChanged = true;
          }
        }
      } catch {
        // Corpo JSON opcional
      }
      if (configChanged) {
        void saveRuntimeConfig();
      }
      lastPairClaimAt = Date.now();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          token,
          url: 'http://' + HOST + ':' + PORT,
          version: AGENT_VERSION,
          cockpitUrl: runtimeConfig.cockpitUrl,
        })
      );
      return;
    }

    const authHeader = req.headers.authorization || '';
    const supplied = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!constantTimeEquals(supplied, token)) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'Token de pareamento invalido ou ausente.' }));
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/pair/config') {
      try {
        const parsed = await readJsonBody(req);
        let updated = false;
        if (typeof parsed?.cockpitUrl === 'string' && isSafeAiStudioOrLocalCockpitUrl(parsed.cockpitUrl)) {
          runtimeConfig.cockpitUrl = parsed.cockpitUrl.trim().split('#')[0];
          updated = true;
        }
        if (origin && isTrustedOrigin(origin) && !DEFAULT_ALLOWED_ORIGINS.has(origin)) {
          DEFAULT_ALLOWED_ORIGINS.add(origin);
          updated = true;
        }
        if (updated) {
          await saveRuntimeConfig();
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, cockpitUrl: runtimeConfig.cockpitUrl }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (req.method === 'GET' && urlObj.pathname === '/status') {
      if (origin && urlObj.searchParams.get('cli') !== '1') {
        lastClientPollAt = Date.now();
      }
      if (urlObj.searchParams.get('refresh') === '1') {
        await refreshSystemProbes();
      }
      const bases = getMissionBases();
      const guard = computeHardwareGuardStatus();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          version: AGENT_VERSION,
          platform: \`\${os.platform()} (\${os.arch()})\`,
          hostname: os.hostname(),
          username: os.userInfo().username,
          cpuModel: os.cpus()[0]?.model || 'CPU',
          cpuCores: os.cpus().length,
          cpuLoadPct: cachedCpuLoadPct,
          ramTotalGb: guard.ramTotalGb,
          ramFreeGb: guard.ramFreeGb,
          diskFreeGb: cachedDiskFreeGb,
          diskTotalGb: cachedDiskTotalGb,
          gpuName: cachedGpuName,
          hardwareTier: guard.hardwareTier,
          hardwareGuardReason: guard.hardwareGuardReason,
          blenderInstalled: cachedBlenderInstalled,
          ffmpegInstalled: cachedFfmpegInstalled,
          pythonInstalled: cachedPythonInstalled,
          ytDlpInstalled: cachedYtDlpInstalled,
          gitInstalled: cachedGitInstalled,
          chromeDetected: cachedChromeDetected || Date.now() - chromeBridgeLastPollAt < 9000,
          chromeBridgeConnected: Date.now() - chromeBridgeLastPollAt < 9000,
          mcpStdioSupported: true,
          missionWhitelist: [bases.Jarvis_Workspace, bases.Projetos],
          wakeListenerSupported,
          wakeListenerActive,
          wakeListenerStatus,
          autostartInstalled: cachedAutostartInstalled,
          lastWakeEventId,
          lastWakeAt,
          lastWakePhrase,
          drives: cachedDrives,
        })
      );
      return;
    }

    if (req.method === 'GET' && urlObj.pathname === '/chrome-bridge/next') {
      chromeBridgeLastPollAt = Date.now();
      const now = Date.now();
      while (chromeCommandQueue.length > 0 && now - chromeCommandQueue[0].createdAt > 20000) {
        chromeCommandQueue.shift();
      }
      const nextCmd = chromeCommandQueue.shift() || null;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, command: nextCmd }));
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/chrome-bridge/ack') {
      try {
        const parsed = await readJsonBody(req);
        const waiter = parsed.id ? chromeAckWaiters.get(String(parsed.id)) : null;
        if (waiter) {
          waiter({ ok: Boolean(parsed.ok), message: String(parsed.message || '') });
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (req.method === 'GET' && urlObj.pathname === '/drives') {
      try {
        const drives = await scanDrivesFast();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            scannedAt: new Date().toISOString(),
            drives,
            blockedNotice:
              'Pastas críticas do sistema (Windows, Program Files, .ssh, .jarvis-token) permanecem protegidas.',
          })
        );
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (req.method === 'GET' && urlObj.pathname === '/screen-peek') {
      try {
        const tempJpg = path.join(os.tmpdir(), \`jarvis_peek_\${Date.now()}.jpg\`);
        const escapedPath = tempJpg.replace(/'/g, "''");
        const ps = \`
Add-Type -TypeDefinition '
using System;
using System.Runtime.InteropServices;
public class JarvisPeekCap {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
}
'
[JarvisPeekCap]::SetProcessDPIAware() | Out-Null
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$bmp = New-Object System.Drawing.Bitmap($bounds.Width, $bounds.Height)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($bounds.Location, [System.Drawing.Point]::Empty, $bounds.Size)
$targetW = [Math]::Min(1280, $bounds.Width)
$targetH = [Math]::Max(1, [int]($bounds.Height * ($targetW / [double]$bounds.Width)))
$scaled = New-Object System.Drawing.Bitmap($targetW, $targetH)
$g2 = [System.Drawing.Graphics]::FromImage($scaled)
$g2.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g2.DrawImage($bmp, 0, 0, $targetW, $targetH)
$scaled.Save('\${escapedPath}', [System.Drawing.Imaging.ImageFormat]::Jpeg)
$g2.Dispose()
$scaled.Dispose()
$g.Dispose()
$bmp.Dispose()
Write-Output "$($targetW)x$($targetH)"
\`;
        const dims = await runPowerShellEncoded(ps);
        const bytes = await fs.readFile(tempJpg);
        await fs.rm(tempJpg, { force: true });
        const hash = crypto.createHash('sha256').update(bytes).digest('hex');
        const changed = hash !== lastScreenPeekHash;
        lastScreenPeekHash = hash;
        const [wStr, hStr] = dims.split('x');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            changed,
            hash,
            screenshotDataUrl: changed ? 'data:image/jpeg;base64,' + bytes.toString('base64') : undefined,
            screenWidth: Number(wStr) || 1280,
            screenHeight: Number(hStr) || 720,
          })
        );
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/wake-control') {
      try {
        const parsed = await readJsonBody(req);
        if (typeof parsed.cockpitUrl === 'string' && isSafeAiStudioOrLocalCockpitUrl(parsed.cockpitUrl)) {
          runtimeConfig.cockpitUrl = parsed.cockpitUrl.trim().split('#')[0];
        }
        if (origin && isTrustedOrigin(origin)) {
          DEFAULT_ALLOWED_ORIGINS.add(origin);
        }
        if (typeof parsed.enabled === 'boolean') {
          runtimeConfig.wakeEnabled = parsed.enabled;
          if (parsed.enabled) {
            startWindowsWakeDaemon(token);
          } else {
            stopWindowsWakeDaemon();
          }
        }
        await saveRuntimeConfig();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            ok: true,
            wakeListenerSupported,
            wakeListenerActive,
            wakeListenerStatus,
          })
        );
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/mcp/discover') {
      try {
        const parsed = await readJsonBody(req);
        const result = await runStdioMcpRpc(parsed.command, parsed.args, 'tools/list', {});
        const tools = Array.isArray(result?.tools)
          ? result.tools.map((t) => ({
              name: String(t.name),
              description: String(t.description || 'Ferramenta MCP local.'),
            }))
          : [];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, tools }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/mission/run-blender') {
      try {
        const parsed = await readJsonBody(req);
        const out = await runBlenderMissionHeadless(
          parsed.workspaceFolder || 'Jarvis_Workspace',
          parsed.targetFileName || 'modelo_3d.py',
          parsed.script || ''
        );
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ...out }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/mission/open-blender-gui') {
      try {
        const parsed = await readJsonBody(req);
        const guard = computeHardwareGuardStatus();
        if (guard.hardwareTier === 'red' && !parsed.forceHeavy) {
          throw new Error(guard.hardwareGuardReason + ' Abertura da GUI bloqueada pelo Hardware Guard.');
        }
        const blendPath = path.resolve(String(parsed.blendPath || ''));
        const bases = getMissionBases();
        if (!isPathInsideBase(blendPath, bases.Jarvis_Workspace) && !isPathInsideBase(blendPath, bases.Projetos)) {
          throw new Error('Arquivo .blend fora da whitelist autorizada.');
        }
        const blenderBin = cachedBlenderBin || (await findBlenderBinary());
        const child = spawn(blenderBin, [blendPath], { detached: true, stdio: 'ignore' });
        try {
          if (typeof child.pid === 'number') {
            os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL);
          }
        } catch {}
        child.unref();
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, message: 'Blender aberto com o modelo validado.' }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/mission/run-check') {
      try {
        const parsed = await readJsonBody(req);
        const out = await runCodeMissionCheck(
          parsed.workspaceFolder || 'Jarvis_Workspace',
          parsed.targetFileName || 'script.mjs',
          parsed.script || '',
          parsed.verifyCommand
        );
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, ...out }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/execute') {
      try {
        const parsed = await readJsonBody(req);
        const result = await handleExecute(parsed.toolName, parsed.args || {});
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: true, result }));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: 'Rota nao encontrada.' }));
  });

  server.on('error', (err) => {
    const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : '';
    if (code === 'EADDRINUSE') {
      console.error('ERRO FATAL: A porta ' + PORT + ' em ' + HOST + ' ja esta ocupada por outro processo.');
      console.error('Execute Conectar-Jarvis.bat para encerrar o processo travado e liberar a porta.');
    } else {
      console.error('ERRO FATAL no servidor HTTP local:', err);
    }
    process.exit(1);
  });

  server.listen(PORT, HOST, () => {
    console.log('======================================================');
    console.log('  JARVIS v' + AGENT_VERSION + ' - AGENTE LOCAL SANDBOX + VOZ NATIVA');
    console.log(\`  Escutando em: http://\${HOST}:\${PORT}\`);
    console.log('  Whitelist de Missoes: ~/Jarvis_Workspace e ~/Projetos');
    console.log('  Token de Pareamento:');
    console.log('  ' + token);
    console.log('======================================================');

    void refreshSystemProbes().catch((err) => {
      console.warn('Aviso ao sondar hardware em segundo plano:', err instanceof Error ? err.message : String(err));
    });
    if (runtimeConfig.wakeEnabled) {
      startWindowsWakeDaemon(token);
    }
    void speakWindowsBootGreeting();
  });

  process.on('uncaughtException', (err) => {
    console.error('Excecao nao tratada no agente:', err);
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    console.error('Promise rejeitada no agente:', reason);
  });
  process.on('SIGINT', () => {
    stopWindowsWakeDaemon();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    stopWindowsWakeDaemon();
    process.exit(0);
  });
}

main().catch((err) => {
  console.error('Erro fatal ao iniciar agente:', err);
  process.exit(1);
});
`;
}

const WATCHDOG_MJS = `import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const AGENT_PATH = path.join(__dirname, 'agent.mjs');
const STOP_FLAG = path.join(__dirname, '.jarvis-stop');
const LOG_PATH = path.join(__dirname, 'jarvis-agent.log');
const PORT = Number(process.env.JARVIS_PORT || 8765);

let backoffMs = 2000;
let activeChild = null;

function appendLog(line) {
  try {
    const stamp = new Date().toISOString();
    fs.appendFileSync(LOG_PATH, \`[\${stamp}] \${line}\\n\`);
  } catch {
    // Ignora falha de log
  }
}

function isAgentHealthy() {
  return new Promise((resolve) => {
    const req = http.get(\`http://127.0.0.1:\${PORT}/health\`, { timeout: 1500 }, (res) => {
      resolve(res.statusCode === 200);
      res.resume();
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function launchLoop() {
  if (fs.existsSync(STOP_FLAG)) {
    fs.rmSync(STOP_FLAG, { force: true });
  }

  if (await isAgentHealthy()) {
    appendLog('Agente ja estava ativo em 127.0.0.1:' + PORT + '. Encerrando watchdog duplicado.');
    process.exit(0);
  }

  const startChild = () => {
    if (fs.existsSync(STOP_FLAG)) {
      appendLog('Flag .jarvis-stop detectada. Encerrando watchdog.');
      process.exit(0);
    }

    const startedAt = Date.now();
    const outFd = fs.openSync(LOG_PATH, 'a');
    const child = spawn(process.execPath, [AGENT_PATH], {
      cwd: __dirname,
      windowsHide: true,
      stdio: ['ignore', outFd, outFd],
    });
    activeChild = child;

    child.on('exit', (code) => {
      activeChild = null;
      try { fs.closeSync(outFd); } catch {}
      if (fs.existsSync(STOP_FLAG)) {
        process.exit(0);
      }
      if (Date.now() - startedAt > 30_000) {
        backoffMs = 2000;
      }
      appendLog(\`Agente encerrou (codigo \${code}). Reiniciando em \${backoffMs}ms...\`);
      setTimeout(startChild, backoffMs);
      backoffMs = Math.min(30_000, backoffMs * 2);
    });
  };

  startChild();
}

process.on('SIGTERM', () => {
  if (activeChild) activeChild.kill();
  process.exit(0);
});

launchLoop().catch((err) => {
  appendLog('Falha no watchdog: ' + String(err));
  process.exit(1);
});
`;

const HIDDEN_VBS = `Set fso = CreateObject("Scripting.FileSystemObject")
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

const START_BAT = `@echo off
title Jarvis v5.6 - Agente Local Sandbox (Diagnostico)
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

const START_SH = `#!/usr/bin/env bash
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js nao encontrado! Instale em https://nodejs.org"
  exit 1
fi
node agent.mjs
`;

function resolveExternalCockpitUrl(cockpitUrl?: string): string {
  if (!cockpitUrl || !/^https?:\/\//i.test(cockpitUrl)) return AI_STUDIO_APP_URL;
  try {
    const parsed = new URL(cockpitUrl.split('#')[0]);
    if (parsed.hostname.endsWith('.run.app')) {
      return AI_STUDIO_APP_URL;
    }
    if (parsed.hostname === 'aistudio.google.com') {
      if (parsed.pathname.startsWith('/apps/')) {
        return parsed.toString();
      }
      return AI_STUDIO_APP_URL;
    }
    return parsed.origin + (parsed.pathname === '/' ? '' : parsed.pathname);
  } catch {
    return AI_STUDIO_APP_URL;
  }
}

function buildSetupJarvisMjs(cockpitUrl: string, cockpitOrigin: string): string {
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
};

fs.writeFileSync(path.join(__dirname, '.jarvis-agent-config.json'), JSON.stringify(config, null, 2));
fs.writeFileSync(path.join(os.homedir(), '.jarvis-agent-config.json'), JSON.stringify(config, null, 2));

const pairWindowFile = path.join(__dirname, '.jarvis-pair-window');
fs.writeFileSync(pairWindowFile, String(Date.now() + 15 * 60 * 1000), 'utf8');

const extDir = path.join(__dirname, 'chrome-extension');
fs.mkdirSync(extDir, { recursive: true });
fs.writeFileSync(
  path.join(extDir, 'bridge-config.js'),
  'globalThis.JARVIS_BRIDGE_CONFIG = ' +
    JSON.stringify({ url: 'http://127.0.0.1:8765', token }) +
    ';\\n'
);

// Garante iniciar-oculto.vbs com o caminho exato do Node.js usado neste PC
if (process.platform === 'win32') {
  const vbsContent = [
    'Set fso = CreateObject("Scripting.FileSystemObject")',
    'Set shell = CreateObject("WScript.Shell")',
    'baseDir = fso.GetParentFolderName(WScript.ScriptFullName)',
    'shell.CurrentDirectory = baseDir',
    'nodeBin = ' + JSON.stringify('"' + process.execPath + '"'),
    'If Not fso.FileExists(' + JSON.stringify(process.execPath) + ') Then nodeBin = "node"',
    'shell.Run nodeBin & " """ & baseDir & "\\\\agent-watchdog.mjs""", 0, False',
  ].join('\\r\\n') + '\\r\\n';
  fs.writeFileSync(path.join(__dirname, 'iniciar-oculto.vbs'), vbsContent, 'utf8');

  try {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    const startupDir = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
    fs.mkdirSync(startupDir, { recursive: true });
    const startupWrapper = [
      'Set fso = CreateObject("Scripting.FileSystemObject")',
      'Set shell = CreateObject("WScript.Shell")',
      'targetVbs = ' + JSON.stringify(path.join(__dirname, 'iniciar-oculto.vbs')),
      'If fso.FileExists(targetVbs) Then',
      '  shell.Run "wscript.exe """ & targetVbs & """", 0, False',
      'End If',
    ].join('\\r\\n') + '\\r\\n';
    fs.writeFileSync(path.join(startupDir, 'JarvisLocalAgent.vbs'), startupWrapper, 'utf8');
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
    "$lnk.Description = 'Conectar Jarvis v5.6.1 (inicia agente 8765 e conecta sua aba ou abre AI Studio)'",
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

function buildConnectJarvisMjs(cockpitUrl: string): string {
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
const PORT = Number(process.env.JARVIS_PORT || 8765);
const EXPECTED_DIR_HASH = crypto
  .createHash('sha256')
  .update(path.resolve(__dirname).toLowerCase())
  .digest('hex')
  .slice(0, 10);
const STOP_FLAG = path.join(__dirname, '.jarvis-stop');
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

function getHealthInfo() {
  return new Promise((resolve) => {
    const req = http.get('http://127.0.0.1:' + PORT + '/health', { timeout: 1200 }, (res) => {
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
          });
        }
      });
    });
    req.on('error', () =>
      resolve({ ok: false, status: 0, error: '', clientActive: false, version: '', dirHash: '', pid: 0 })
    );
    req.on('timeout', () => {
      req.destroy();
      resolve({ ok: false, status: 0, error: 'timeout', clientActive: false, version: '', dirHash: '', pid: 0 });
    });
  });
}

function checkAuthenticatedStatus(token) {
  return new Promise((resolve) => {
    const req = http.get(
      'http://127.0.0.1:' + PORT + '/status?cli=1',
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
    '$port = [int]$env:JARVIS_PORT_NUM',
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
    'try {',
    '  $conns = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction Stop',
    '  foreach ($c in $conns) {',
    '    if ($c.OwningProcess -gt 0 -and $c.OwningProcess -ne $selfPid -and $c.OwningProcess -ne $parentPid) {',
    '      [void]$targetPids.Add([int]$c.OwningProcess)',
    '    }',
    '  }',
    '} catch {',
    '  $lines = netstat -ano | Select-String -SimpleMatch (":" + $port + " ") | Select-String -SimpleMatch "LISTENING"',
    '  foreach ($l in $lines) {',
    '    $parts = ($l.ToString().Trim() -split " " | Where-Object { $_ -ne "" })',
    '    $pidNum = 0',
    '    if ($parts.Length -gt 0 -and [int]::TryParse($parts[$parts.Length - 1], [ref]$pidNum)) {',
    '      if ($pidNum -gt 0 -and $pidNum -ne $selfPid -and $pidNum -ne $parentPid) {',
    '        [void]$targetPids.Add($pidNum)',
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
          JARVIS_PORT_NUM: String(PORT),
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

async function main() {
  console.log('==================================================================');
  console.log('  JARVIS v5.6.1 - CONEXAO MULTI-CONTA E DIAGNOSTICO EM TEMPO REAL');
  console.log('==================================================================');
  console.log('[1/4] Encerrando processos antigos/travados e liberando porta ' + PORT + '...');
  killOldProcessesOnWindows();
  for (let i = 0; i < 12; i++) {
    if (!(await isTcpPortListening(PORT))) break;
    await sleep(250);
  }

  if (await isTcpPortListening(PORT)) {
    const owners = inspectPortOwnersWindows(PORT);
    console.warn('');
    console.warn('[AVISO] Um processo antigo ainda esta segurando a porta ' + PORT + ' (possivelmente rodando como Administrador):');
    for (const o of owners) {
      console.warn('  - PID ' + o.pid + ' (' + o.name + '): ' + (o.commandLine || o.executablePath || 'sem detalhes'));
    }
    console.warn('Solicitando permissao do Windows para encerrar o processo antigo...');
    if (tryElevatedCleanupWindows(owners)) {
      for (let i = 0; i < 12; i++) {
        if (!(await isTcpPortListening(PORT))) break;
        await sleep(250);
      }
    }
  }

  if (await isTcpPortListening(PORT)) {
    const ownersAfter = inspectPortOwnersWindows(PORT);
    console.error('');
    console.error('[ERRO CRITICO] A porta ' + PORT + ' CONTINUA ocupada por um processo antigo que nao foi encerrado!');
    for (const o of ownersAfter) {
      console.error('  - PID ' + o.pid + ' (' + o.name + '): ' + (o.commandLine || o.executablePath || 'sem detalhes'));
    }
    console.error('');
    console.error('COMO RESOLVER EM 5 SEGUNDOS:');
    console.error('  Clique com o botao direito em Conectar-Jarvis.bat -> "Executar como Administrador"');
    console.error('  para encerrar o agente antigo de versao anterior e liberar a porta ' + PORT + '.');
    process.exit(1);
  }

  try { fs.rmSync(STOP_FLAG, { force: true }); } catch {}

  console.log('[2/4] Validando token, config, Chrome Bridge e atalho na Area de Trabalho...');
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

  console.log('[3/4] Iniciando Agente Local v5.6.1 na porta ' + PORT + ' e validando resposta...');
  try {
    fs.writeFileSync(
      LOG_PATH,
      '[' + new Date().toISOString() + '] === Novo boot via Conectar-Jarvis v5.6.1 ===\\n',
      'utf8'
    );
  } catch {}

  let earlyExitCode = null;
  const child = spawn(process.execPath, [path.join(__dirname, 'agent-watchdog.mjs')], {
    cwd: __dirname,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.on('exit', (code) => {
    earlyExitCode = code;
  });
  child.unref();

  let healthInfo = null;
  for (let attempt = 0; attempt < 60; attempt++) {
    const info = await getHealthInfo();
    if (info.status === 401) {
      console.error('');
      console.error('[ERRO CRITICO] /health retornou HTTP 401 (' + (info.error || 'Token invalido') + ').');
      console.error('Uma versao ANTIGA do agente ainda assumiu a porta ' + PORT + '. Execute Conectar-Jarvis.bat como Administrador.');
      process.exit(1);
    }
    if (info.ok) {
      healthInfo = info;
      break;
    }
    if (earlyExitCode !== null && attempt > 4) {
      break;
    }
    await sleep(250);
  }

  if (!healthInfo) {
    console.error('');
    console.error('[ERRO CRITICO] O Agente Local NAO respondeu em http://127.0.0.1:' + PORT + '/health.');
    if (earlyExitCode !== null) {
      console.error('O watchdog encerrou imediatamente com codigo: ' + earlyExitCode);
    }
    console.error('');
    printRecentLogs();
    console.error('');
    console.error('DICA: Rode iniciar-jarvis-agente.bat para ver a saida ao vivo.');
    process.exit(1);
  }

  if (healthInfo.dirHash && healthInfo.dirHash !== EXPECTED_DIR_HASH) {
    console.error('');
    console.error('[ERRO CRITICO] A porta ' + PORT + ' foi respondida por um agente de OUTRA PASTA (dirHash ' + healthInfo.dirHash + ' != ' + EXPECTED_DIR_HASH + ').');
    console.error('Rode Conectar-Jarvis.bat como Administrador para encerrar o agente duplicado.');
    process.exit(1);
  }

  const statusCheck = await checkAuthenticatedStatus(token);
  if (statusCheck.status !== 200) {
    console.error('');
    console.error('[ERRO CRITICO] Porta ' + PORT + ' respondeu /health, mas /status falhou (HTTP ' + statusCheck.status + ').');
    console.error('Detalhe: ' + statusCheck.body);
    printRecentLogs();
    process.exit(1);
  }

  const pairUrl = cockpitUrl;

  console.log('[4/4] Agente v5.6.1 ONLINE em http://127.0.0.1:' + PORT + ' (PID ' + (healthInfo.pid || '?') + ')!');
  console.log('      Painel AI Studio: ' + pairUrl);
  if (!noOpenBrowser) {
    let connectedOpenTab = false;
    if (!forceOpenBrowser) {
      console.log('      Verificando se voce ja esta com o Jarvis aberto no Chrome (aguardando ate 2,5s)...');
      for (let w = 0; w < 10; w++) {
        const info = await getHealthInfo();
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
      console.log('      Nenhuma aba aberta respondeu ainda. Abrindo Google AI Studio no navegador...');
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

function buildConnectJarvisBat(): string {
  return `@echo off
title Jarvis v5.6.1 - Conectar Agente Local
cd /d "%~dp0"

set "NODE_EXE="
if exist "%ProgramFiles%\\nodejs\\node.exe" set "NODE_EXE=%ProgramFiles%\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "C:\\Program Files\\nodejs\\node.exe" set "NODE_EXE=C:\\Program Files\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "%ProgramFiles(x86)%\\nodejs\\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "%LOCALAPPDATA%\\Programs\\nodejs\\node.exe" set "NODE_EXE=%LOCALAPPDATA%\\Programs\\nodejs\\node.exe"
if "%NODE_EXE%"=="" for %%I in (node.exe) do set "NODE_EXE=%%~$PATH:I"

if "%NODE_EXE%"=="" goto :no_node

"%NODE_EXE%" "%~dp0connect-jarvis.mjs" %*
if errorlevel 1 goto :failed

echo.
echo [OK] Agente v5.6.1 ativo em segundo plano na porta 8765 e pareamento pronto!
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

function buildPairBrowserMjs(cockpitUrl: string): string {
  const cleanUrl = resolveExternalCockpitUrl(cockpitUrl);
  return `import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
fs.writeFileSync(path.join(__dirname, '.jarvis-pair-window'), String(Date.now() + 15 * 60 * 1000), 'utf8');
const pairUrl = ${JSON.stringify(cleanUrl)};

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

function buildInstallAutostartBat(): string {
  return `@echo off
title Jarvis v5.6 - Instalador Oficial e Autostart Windows
cd /d "%~dp0"

set "NODE_EXE="
if exist "%ProgramFiles%\\nodejs\\node.exe" set "NODE_EXE=%ProgramFiles%\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "C:\\Program Files\\nodejs\\node.exe" set "NODE_EXE=C:\\Program Files\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "%ProgramFiles(x86)%\\nodejs\\node.exe" set "NODE_EXE=%ProgramFiles(x86)%\\nodejs\\node.exe"
if "%NODE_EXE%"=="" if exist "%LOCALAPPDATA%\\Programs\\nodejs\\node.exe" set "NODE_EXE=%LOCALAPPDATA%\\Programs\\nodejs\\node.exe"
if "%NODE_EXE%"=="" for %%I in (node.exe) do set "NODE_EXE=%%~$PATH:I"

if "%NODE_EXE%"=="" goto :no_node

echo [1/4] Configurando token, iniciar-oculto.vbs, Chrome Bridge e atalho "Jarvis Central"...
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

echo [3/4] Subindo agente na porta 8765, validando conexao e pareamento automatico...
"%NODE_EXE%" "%~dp0connect-jarvis.mjs"
if errorlevel 1 goto :connect_err

echo [4/4] Tudo pronto!
echo.
echo ====================================================================
echo  JARVIS v5.6 INSTALADO E CONECTADO!
echo  - Atalho "Jarvis Central" na Area de Trabalho pronto
echo  - Porta 8765 liberada para qualquer conta Google / perfil no AI Studio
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
echo [FALHA] O agente encontrou um erro ao subir na porta 8765. Veja os logs acima.
pause
exit /b 1
`;
}

function buildPairBrowserBat(): string {
  return `@echo off
cd /d "%~dp0"
call "%~dp0Conectar-Jarvis.bat"
`;
}

const REMOVE_AUTOSTART_BAT = `@echo off
title Remover Autostart - Jarvis Agente Local
cd /d "%~dp0"
echo [1/3] Removendo tarefa agendada e registros de autostart...
schtasks /Delete /TN "JarvisLocalAgent" /F >nul 2>&1
reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run" /v "JarvisLocalAgent" /f >nul 2>&1
if exist "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\JarvisLocalAgent.vbs" del /f /q "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Startup\\JarvisLocalAgent.vbs" >nul 2>&1
echo.>"%cd%\\.jarvis-stop"

echo [2/3] Encerrando processos do Agente Local e porta 8765...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$dir = (Get-Location).Path.ToLower(); Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'node.exe' -or $_.Name -eq 'powershell.exe') -and $_.CommandLine -and ($_.CommandLine.ToLower().Contains($dir) -or $_.CommandLine -match 'agent-watchdog\\.mjs|agent\\.mjs') } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }; try { Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction Stop | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force -ErrorAction SilentlyContinue } } catch {}"

echo [3/3] Autostart e processo em segundo plano encerrados com sucesso.
pause
exit /b 0
`;

const CHROME_MANIFEST = `{
  "manifest_version": 3,
  "name": "Jarvis Chrome Bridge v5.6",
  "version": "5.6.0",
  "description": "Ponte real entre o Jarvis Local Agent e o Chrome: controla abas, YouTube, tela cheia e pula anúncios automaticamente.",
  "permissions": ["tabs", "activeTab", "scripting", "storage", "alarms"],
  "host_permissions": ["*://*.youtube.com/*", "http://127.0.0.1/*", "http://localhost/*"],
  "background": {
    "service_worker": "background.js"
  },
  "content_scripts": [
    {
      "matches": ["*://*.youtube.com/*"],
      "js": ["content.js"],
      "run_at": "document_idle"
    }
  ]
}
`;

const CHROME_BRIDGE_CONFIG_JS = `globalThis.JARVIS_BRIDGE_CONFIG = {
  url: 'http://127.0.0.1:8765',
  token: ''
};
`;

const CHROME_CONTENT_JS = `// Jarvis YouTube DOM Controller (auto-pula anuncios + controle direto de player)
function trySkipYouTubeAd() {
  const selectors = [
    '.ytp-ad-skip-button',
    '.ytp-skip-ad-button',
    '.ytp-ad-skip-button-modern',
    '.ytp-ad-skip-button-container button',
    'button[id^="skip-button"]',
  ];
  for (const sel of selectors) {
    const btn = document.querySelector(sel);
    if (btn && btn instanceof HTMLElement && btn.offsetParent !== null) {
      btn.click();
      return true;
    }
  }
  return false;
}

let skipInterval = null;
function startAdWatcher() {
  if (skipInterval) return;
  trySkipYouTubeAd();
  const obs = new MutationObserver(() => {
    trySkipYouTubeAd();
  });
  obs.observe(document.documentElement, { childList: true, subtree: true });
  skipInterval = setInterval(trySkipYouTubeAd, 900);
}

startAdWatcher();

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.command) return false;
  if (msg.command === 'skip_ad') {
    const skipped = trySkipYouTubeAd();
    sendResponse({ ok: true, skipped });
    return true;
  }
  if (msg.command === 'toggle_play_pause') {
    const video = document.querySelector('video');
    if (video) {
      if (video.paused) void video.play();
      else video.pause();
      sendResponse({ ok: true, paused: video.paused });
      return true;
    }
  }
  if (msg.command === 'exit_fullscreen') {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    const fsBtn = document.querySelector('.ytp-fullscreen-button');
    if (fsBtn instanceof HTMLElement && document.fullscreenElement) {
      fsBtn.click();
    }
    sendResponse({ ok: true });
    return true;
  }
  if (msg.command === 'enter_fullscreen') {
    const fsBtn = document.querySelector('.ytp-fullscreen-button');
    if (fsBtn instanceof HTMLElement && !document.fullscreenElement) {
      fsBtn.click();
    }
    sendResponse({ ok: true });
    return true;
  }
  sendResponse({ ok: false });
  return false;
});
`;

const CHROME_BG = `importScripts('bridge-config.js');

function getBridgeCfg() {
  return globalThis.JARVIS_BRIDGE_CONFIG || { url: 'http://127.0.0.1:8765', token: '' };
}

async function ackCommand(id, ok, message) {
  const cfg = getBridgeCfg();
  if (!cfg.token) return;
  try {
    await fetch(cfg.url + '/chrome-bridge/ack', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + cfg.token,
      },
      body: JSON.stringify({ id, ok, message }),
    });
  } catch {
    // Silencioso
  }
}

async function handleBridgeCommand(cmd) {
  const command = cmd.command;
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const activeTab = tabs[0];

  if (command === 'open_tab' && cmd.url) {
    const created = await chrome.tabs.create({ url: cmd.url });
    return { ok: true, message: 'Aba aberta: ' + (created.url || cmd.url) };
  }
  if (command === 'close_tab' && activeTab && activeTab.id) {
    await chrome.tabs.remove(activeTab.id);
    return { ok: true, message: 'Aba ativa fechada pelo Jarvis.' };
  }
  if (command === 'next_tab' || command === 'prev_tab') {
    const all = await chrome.tabs.query({ currentWindow: true });
    if (all.length > 0 && activeTab) {
      const idx = all.findIndex((t) => t.id === activeTab.id);
      const nextIdx =
        command === 'next_tab'
          ? (idx + 1) % all.length
          : (idx - 1 + all.length) % all.length;
      if (all[nextIdx] && all[nextIdx].id) {
        await chrome.tabs.update(all[nextIdx].id, { active: true });
      }
    }
    return { ok: true, message: command === 'next_tab' ? 'Avançou para a próxima aba.' : 'Voltou para a aba anterior.' };
  }
  if (activeTab && activeTab.id) {
    try {
      const resp = await chrome.tabs.sendMessage(activeTab.id, { command });
      return { ok: Boolean(resp?.ok !== false), message: 'Comando "' + command + '" aplicado na aba ativa.' };
    } catch {
      if (command === 'exit_fullscreen') {
        const win = await chrome.windows.getLastFocused();
        if (win && win.id && win.state === 'fullscreen') {
          await chrome.windows.update(win.id, { state: 'normal' });
          return { ok: true, message: 'Tela cheia encerrada na janela do Chrome.' };
        }
      }
      return { ok: false, message: 'Aba ativa não respondeu ao script (abra uma guia do YouTube).' };
    }
  }
  return { ok: false, message: 'Nenhuma aba ativa detectada.' };
}

async function pollBridgeOnce() {
  const cfg = getBridgeCfg();
  if (!cfg.token) return;
  try {
    const res = await fetch(cfg.url + '/chrome-bridge/next', {
      headers: { Authorization: 'Bearer ' + cfg.token },
    });
    if (!res.ok) return;
    const data = await res.json();
    if (data && data.command) {
      const result = await handleBridgeCommand(data.command);
      await ackCommand(data.command.id, result.ok, result.message);
    }
  } catch {
    // Agente offline ou reiniciando
  }
}

chrome.runtime.onInstalled.addListener(() => {
  console.log('Jarvis Chrome Bridge v5.6 pronta.');
  chrome.alarms.create('jarvis_bridge_keepalive', { periodInMinutes: 0.5 });
  void pollBridgeOnce();
});

chrome.runtime.onStartup.addListener(() => {
  chrome.alarms.create('jarvis_bridge_keepalive', { periodInMinutes: 0.5 });
  void pollBridgeOnce();
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === 'jarvis_bridge_keepalive') {
    void pollBridgeOnce();
  }
});

void pollBridgeOnce();
setInterval(() => {
  void pollBridgeOnce();
}, 2200);
`;

const README_TXT = `JARVIS v5.6 - CONEXAO EM 3 CLIQUES + PAREAMENTO MULTI-CONTA NO AI STUDIO
=============================================================================

COMO CONECTAR EM NO MAXIMO 3 CLIQUES:
1. Extraia este ZIP para uma pasta fixa (ex: C:\\JarvisAgente).
2. De duplo clique em: Conectar-Jarvis.bat
   (Ou execute instalar-autostart-windows.bat se quiser inicio automatico no Windows.)
3. Pronto! O launcher localiza o node.exe, encerra processos antigos na porta 8765
   e libera a conexao automatica na sua aba do Google AI Studio sem pedir token na mao.
   - Se voce ja estiver com o painel aberto no perfil certo do Chrome, ele conecta
     nessa mesma aba em segundos (evitando abrir outro perfil com Erro 403).
   - Se trocar de conta do Google ou perfil no futuro, basta estar logado no AI Studio
     e rodar Conectar-Jarvis.bat uma vez: o pareamento se adapta sozinho.
   - Se ocorrer qualquer erro, a janela NAO fecha sozinha: mostra o erro e jarvis-agent.log.

OPCIONAL (Controle completo do YouTube / Chrome Bridge):
Abra chrome://extensions -> ative "Modo do desenvolvedor" -> "Carregar sem compactacao" -> escolha a pasta chrome-extension.
`;

function toWindowsCrlf(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
}

export function buildLocalAgentPackageFiles(
  cockpitUrl?: string,
  customAiStudioUrl?: string
): Record<string, string> {
  // Extrai primeiro a origem real do runtime atual (ex: https://ais-dev-NEW_ID.run.app)
  // ANTES de resolver para a URL externa do AI Studio, evitando prender o ZIP na conta antiga.
  let cockpitOrigin = DEV_COCKPIT_ORIGIN;
  if (cockpitUrl && /^https?:\/\//i.test(cockpitUrl)) {
    try {
      const rawParsed = new URL(cockpitUrl.split('#')[0]);
      if (
        rawParsed.hostname.endsWith('.run.app') ||
        rawParsed.hostname === 'localhost' ||
        rawParsed.hostname === '127.0.0.1'
      ) {
        cockpitOrigin = rawParsed.origin;
      }
    } catch {
      cockpitOrigin = DEV_COCKPIT_ORIGIN;
    }
  }

  const cleanCockpitUrl = isValidAiStudioAppUrl(customAiStudioUrl)
    ? customAiStudioUrl.trim().split('#')[0]
    : resolveExternalCockpitUrl(cockpitUrl);

  const rawFiles: Record<string, string> = {
    'agent.mjs': buildAgentMjs(cockpitOrigin),
    'agent-watchdog.mjs': WATCHDOG_MJS,
    'setup-jarvis.mjs': buildSetupJarvisMjs(cleanCockpitUrl, cockpitOrigin),
    'connect-jarvis.mjs': buildConnectJarvisMjs(cleanCockpitUrl),
    'Conectar-Jarvis.bat': buildConnectJarvisBat(),
    'pair-browser.mjs': buildPairBrowserMjs(cleanCockpitUrl),
    'windows-voice-daemon.ps1': WINDOWS_VOICE_DAEMON_PS1,
    'iniciar-oculto.vbs': HIDDEN_VBS,
    'instalar-autostart-windows.bat': buildInstallAutostartBat(),
    'remover-autostart-windows.bat': REMOVE_AUTOSTART_BAT,
    'parear-no-navegador.bat': buildPairBrowserBat(),
    'iniciar-jarvis-agente.bat': START_BAT,
    'iniciar-jarvis-agente.sh': START_SH,
    'LEIA-ME.txt': README_TXT,
    'chrome-extension/manifest.json': CHROME_MANIFEST,
    'chrome-extension/bridge-config.js': CHROME_BRIDGE_CONFIG_JS,
    'chrome-extension/content.js': CHROME_CONTENT_JS,
    'chrome-extension/background.js': CHROME_BG,
  };

  for (const [key, val] of Object.entries(rawFiles)) {
    if (key.endsWith('.bat') || key.endsWith('.vbs') || key.endsWith('.ps1')) {
      rawFiles[key] = toWindowsCrlf(val);
    }
  }
  return rawFiles;
}

export async function downloadLocalAgentZip(
  cockpitUrl?: string,
  customAiStudioUrl?: string
): Promise<void> {
  const files = buildLocalAgentPackageFiles(cockpitUrl, customAiStudioUrl);
  const zip = new JSZip();
  for (const [filePath, content] of Object.entries(files)) {
    zip.file(filePath, content);
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'jarvis-pc-agent.zip';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
