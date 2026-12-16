export const CHROME_MANIFEST = `{
  "manifest_version": 3,
  "name": "Jarvis Chrome Bridge v6.0",
  "version": "6.0.0",
  "description": "Ponte real e relay local PNA entre o AI Studio/Cockpit e o Jarvis Local Agent: controla abas, YouTube e contorna bloqueios de rede local.",
  "permissions": ["tabs", "activeTab", "scripting", "storage", "alarms"],
  "host_permissions": [
    "*://*.youtube.com/*",
    "https://*.run.app/*",
    "https://aistudio.google.com/*",
    "http://127.0.0.1/*",
    "http://localhost/*"
  ],
  "background": {
    "service_worker": "background.js"
  },
  "content_scripts": [
    {
      "matches": ["*://*.youtube.com/*"],
      "js": ["content.js"],
      "run_at": "document_idle"
    },
    {
      "matches": [
        "https://*.run.app/*",
        "https://aistudio.google.com/*",
        "http://localhost/*",
        "http://127.0.0.1/*"
      ],
      "js": ["cockpit-relay.js"],
      "all_frames": true,
      "run_at": "document_start"
    }
  ]
}
`;

export const CHROME_BRIDGE_CONFIG_JS = `globalThis.JARVIS_BRIDGE_CONFIG = {
  url: 'http://127.0.0.1:8765',
  token: ''
};
`;

export const CHROME_COCKPIT_RELAY_JS = `// Jarvis Cockpit PNA Relay (MV3): ponte transparente quando o Chrome bloqueia fetch HTTPS -> 127.0.0.1
try {
  window.postMessage({ source: 'jarvis-extension-relay', type: 'JARVIS_RELAY_READY' }, '*');
} catch {}

window.addEventListener('message', (event) => {
  if (event.source !== window) return;
  const data = event.data;
  if (!data || data.source !== 'jarvis-cockpit') return;

  if (data.type === 'JARVIS_RELAY_PING') {
    window.postMessage({ source: 'jarvis-extension-relay', type: 'JARVIS_RELAY_READY' }, '*');
    return;
  }

  if (data.type !== 'JARVIS_RELAY_FETCH') return;
  const requestId = String(data.requestId || '');
  if (!requestId) return;

  try {
    chrome.runtime.sendMessage(
      {
        type: 'JARVIS_RELAY_FETCH',
        url: data.url,
        method: data.method || 'GET',
        headers: data.headers || {},
        body: data.body,
      },
      (response) => {
        const err = chrome.runtime.lastError;
        if (err) {
          window.postMessage(
            {
              source: 'jarvis-extension-relay',
              requestId,
              ok: false,
              status: 0,
              error: err.message || 'Falha na comunicacao com service worker da extensao.',
            },
            '*'
          );
          return;
        }
        window.postMessage(
          {
            source: 'jarvis-extension-relay',
            requestId,
            ...(response || { ok: false, status: 0, error: 'Resposta vazia da extensao.' }),
          },
          '*'
        );
      }
    );
  } catch (err) {
    window.postMessage(
      {
        source: 'jarvis-extension-relay',
        requestId,
        ok: false,
        status: 0,
        error: err && err.message ? err.message : 'Erro no content script relay.',
      },
      '*'
    );
  }
});
`;

export const CHROME_CONTENT_JS = `// Jarvis YouTube DOM Controller (auto-pula anuncios + controle direto de player)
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
    void (async () => {
      try {
        if (document.fullscreenElement && typeof document.exitFullscreen === 'function') {
          await document.exitFullscreen().catch(() => {});
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
        if (document.fullscreenElement) {
          const fsBtn = document.querySelector('.ytp-fullscreen-button');
          if (fsBtn instanceof HTMLElement) {
            fsBtn.click();
          }
          await new Promise((resolve) => setTimeout(resolve, 150));
        }
        sendResponse({
          ok: !document.fullscreenElement,
          exited: !document.fullscreenElement,
        });
      } catch (err) {
        sendResponse({
          ok: !document.fullscreenElement,
          error: err && err.message ? err.message : 'Falha ao sair da tela cheia.',
        });
      }
    })();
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

export const CHROME_BG = `importScripts('bridge-config.js');

const AGENT_PORTS = [8765, 8766, 8767, 8768, 8769, 8770];
let activeBaseUrl = '';

function getBridgeCfg() {
  return globalThis.JARVIS_BRIDGE_CONFIG || { url: 'http://127.0.0.1:8765', token: '' };
}

function getCandidateBaseUrls(preferredUrl) {
  const cfg = getBridgeCfg();
  const raw = [preferredUrl, activeBaseUrl, cfg.url, ...AGENT_PORTS.map((p) => 'http://127.0.0.1:' + p)];
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string' || !item.trim()) continue;
    const clean = item.trim().replace(/\\/+$/, '');
    if (!out.includes(clean)) out.push(clean);
  }
  return out;
}

function isAllowedLocalBridgeUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol !== 'http:') return false;
    if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') return false;
    const p = Number(u.port || 80);
    return AGENT_PORTS.includes(p);
  } catch {
    return false;
  }
}

function isTrustedCockpitSender(sender) {
  const rawUrl = String((sender && (sender.origin || sender.url || (sender.tab && sender.tab.url))) || '').trim();
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol === 'https:' && (u.hostname.endsWith('.run.app') || u.hostname === 'aistudio.google.com')) {
      return true;
    }
    if ((u.protocol === 'http:' || u.protocol === 'https:') && (u.hostname === '127.0.0.1' || u.hostname === 'localhost')) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

async function fetchWithShortTimeout(url, options, timeoutMs) {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs || 2200) : null;
  try {
    return await fetch(url, {
      ...options,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function relayFetchLocalAgent(msg, sender) {
  const rawTarget = String(msg.url || '');
  if (!isAllowedLocalBridgeUrl(rawTarget)) {
    return { ok: false, status: 403, error: 'URL de relay bloqueada por seguranca.' };
  }
  const parsed = new URL(rawTarget);
  const pathAndQuery = parsed.pathname + parsed.search;
  const bases = getCandidateBaseUrls(parsed.origin);
  const shouldSweep =
    pathAndQuery.startsWith('/health') ||
    pathAndQuery.startsWith('/pair/claim') ||
    pathAndQuery.startsWith('/status');

  // Quando Chrome bloqueia HTTPS -> 127.0.0.1, permite que o cockpit confiavel recupere
  // o token pre-pareado do bridge-config.js apos validar /status vivo no agente local.
  if (parsed.pathname === '/pair/claim' && isTrustedCockpitSender(sender)) {
    const cfg = getBridgeCfg();
    if (cfg && typeof cfg.token === 'string' && cfg.token.trim().length >= 16) {
      for (const base of bases) {
        try {
          const checkRes = await fetchWithShortTimeout(
            base + '/status?cli=1',
            {
              method: 'GET',
              headers: { Authorization: 'Bearer ' + cfg.token.trim() },
            },
            1800
          );
          if (checkRes.ok) {
            const statusData = await checkRes.json().catch(() => ({}));
            activeBaseUrl = base;
            return {
              ok: true,
              status: 200,
              data: {
                ok: true,
                token: cfg.token.trim(),
                url: base,
                port: statusData && typeof statusData.port === 'number' ? statusData.port : undefined,
                version: statusData && statusData.version ? String(statusData.version) : '6.0.0',
              },
              resolvedUrl: base,
            };
          }
        } catch {
          // Tenta proxima porta candidata
        }
      }
    }
  }

  const tryList = shouldSweep ? bases : [parsed.origin];
  let lastError = 'Agente local offline.';
  let lastNonOk = null;

  for (const base of tryList) {
    const fullUrl = base + pathAndQuery;
    try {
      const res = await fetchWithShortTimeout(
        fullUrl,
        {
          method: String(msg.method || 'GET').toUpperCase(),
          headers: msg.headers && typeof msg.headers === 'object' ? msg.headers : {},
          ...(msg.body !== undefined ? { body: String(msg.body) } : {}),
        },
        shouldSweep ? 2200 : 12000
      );
      const text = await res.text();
      let data = {};
      try {
        data = text ? JSON.parse(text) : {};
      } catch {
        data = { raw: text };
      }
      if (res.ok) {
        activeBaseUrl = base;
        return {
          ok: true,
          status: res.status,
          data,
          resolvedUrl: base,
        };
      }
      if (!lastNonOk) {
        lastNonOk = {
          ok: false,
          status: res.status,
          data,
          resolvedUrl: base,
        };
      }
      if (!shouldSweep) {
        return lastNonOk;
      }
    } catch (err) {
      lastError = err && err.message ? err.message : 'Falha de conexao';
    }
  }

  if (lastNonOk) {
    return lastNonOk;
  }
  return { ok: false, status: 0, error: lastError };
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'JARVIS_RELAY_FETCH') return false;
  void relayFetchLocalAgent(msg, sender)
    .then((result) => sendResponse(result))
    .catch((err) =>
      sendResponse({ ok: false, status: 0, error: err && err.message ? err.message : 'Erro interno no relay' })
    );
  return true;
});

async function ackCommand(id, ok, message) {
  const cfg = getBridgeCfg();
  if (!cfg.token) return;
  const base = activeBaseUrl || cfg.url;
  try {
    await fetch(base + '/chrome-bridge/ack', {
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
      if (command === 'exit_fullscreen' && resp && resp.ok === false) {
        const win = await chrome.windows.getLastFocused();
        if (win && win.id && win.state === 'fullscreen') {
          await chrome.windows.update(win.id, { state: 'normal' });
          return { ok: true, message: 'Tela cheia encerrada na janela do Chrome.' };
        }
      }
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
  for (const base of getCandidateBaseUrls(cfg.url)) {
    try {
      const res = await fetch(base + '/chrome-bridge/next', {
        headers: { Authorization: 'Bearer ' + cfg.token },
      });
      if (!res.ok) continue;
      activeBaseUrl = base;
      const data = await res.json();
      if (data && data.command) {
        const result = await handleBridgeCommand(data.command);
        await ackCommand(data.command.id, result.ok, result.message);
      }
      return;
    } catch {
      // Tenta proxima porta candidata
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  console.log('Jarvis Chrome Bridge v6.0 pronta.');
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
