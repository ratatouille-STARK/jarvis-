import type {
  AgentConnectionDiagnostics,
  BrowserFolderEntry,
  DriveScanResult,
  DriveVolumeInfo,
  LocalAgentStatus,
  McpToolSchema,
  ProposedAction,
} from '../types/jarvis';

export const AGENT_PORT_CANDIDATES = [8765, 8766, 8767, 8768, 8769, 8770] as const;

export interface LocalDadosSyncPayload {
  memories?: unknown[];
  skills?: unknown[];
  episodes?: unknown[];
  permissions?: unknown;
  history?: unknown[];
  settings?: Record<string, unknown>;
  mcpServers?: unknown[];
  evolutionProposals?: unknown[];
}

export interface AutoCerebroBackupSnapshot {
  schemaVersion?: string;
  exportedAt?: string;
  settings?: Record<string, unknown>;
  permissionPolicy?: Record<string, unknown>;
  memories?: unknown[];
  episodes?: unknown[];
  skills?: unknown[];
  workspaces?: unknown[];
  mcpServers?: unknown[];
  evolutionProposals?: unknown[];
  chatThreads?: unknown[];
}

interface AgentJsonResponse {
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
  viaExtension: boolean;
  resolvedUrl: string;
  networkError?: string;
}

function buildCandidateAgentUrls(preferredUrl?: string): string[] {
  const rawList: string[] = [];
  if (preferredUrl && preferredUrl.trim()) {
    rawList.push(preferredUrl.trim().replace(/\/+$/, ''));
  }
  for (const port of AGENT_PORT_CANDIDATES) {
    rawList.push(`http://127.0.0.1:${port}`);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of rawList) {
    if (!seen.has(u)) {
      seen.add(u);
      out.push(u);
    }
  }
  return out;
}

let extensionRelayDetected = false;
let extensionListenerAttached = false;

function ensureExtensionRelayListener() {
  if (typeof window === 'undefined' || extensionListenerAttached) return;
  extensionListenerAttached = true;
  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const msg = event.data as Record<string, unknown> | null;
    if (msg && msg.source === 'jarvis-extension-relay') {
      extensionRelayDetected = true;
    }
  });
  try {
    window.postMessage({ source: 'jarvis-cockpit', type: 'JARVIS_RELAY_PING' }, '*');
  } catch {
    // Ignora
  }
}

export async function requestViaChromeExtensionRelay(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  } = {}
): Promise<{
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
  resolvedUrl?: string;
  error?: string;
}> {
  if (typeof window === 'undefined') {
    return { ok: false, status: 0, data: {}, error: 'Sem ambiente window' };
  }
  ensureExtensionRelayListener();

  const requestId = `jrelay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const timeoutMs = init.timeoutMs ?? (extensionRelayDetected ? 2400 : 450);

  return new Promise((resolve) => {
    let settled = false;
    const finish = (res: {
      ok: boolean;
      status: number;
      data: Record<string, unknown>;
      resolvedUrl?: string;
      error?: string;
    }) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      clearTimeout(timer);
      resolve(res);
    };

    const timer = window.setTimeout(() => {
      finish({ ok: false, status: 0, data: {}, error: 'Extensão Jarvis Chrome Bridge não respondeu no relay.' });
    }, timeoutMs);

    const onMessage = (event: MessageEvent) => {
      if (event.source !== window) return;
      const msg = event.data as Record<string, unknown> | null;
      if (!msg || msg.source !== 'jarvis-extension-relay' || msg.requestId !== requestId) return;
      extensionRelayDetected = true;
      finish({
        ok: Boolean(msg.ok),
        status: Number(msg.status || 0),
        data:
          msg.data && typeof msg.data === 'object' && !Array.isArray(msg.data)
            ? (msg.data as Record<string, unknown>)
            : {},
        resolvedUrl: typeof msg.resolvedUrl === 'string' ? msg.resolvedUrl : undefined,
        error: typeof msg.error === 'string' ? msg.error : undefined,
      });
    };

    window.addEventListener('message', onMessage);
    window.postMessage(
      {
        source: 'jarvis-cockpit',
        type: 'JARVIS_RELAY_FETCH',
        requestId,
        url,
        method: init.method || 'GET',
        headers: init.headers || {},
        ...(init.body !== undefined ? { body: init.body } : {}),
      },
      '*'
    );
  });
}

async function agentFetchJson(
  url: string,
  init: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeoutMs?: number;
  } = {}
): Promise<AgentJsonResponse> {
  const baseOrigin = (() => {
    try {
      return new URL(url).origin;
    } catch {
      return url;
    }
  })();

  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeout = init.timeoutMs ?? 4500;
  const timer = controller ? window.setTimeout(() => controller.abort(), timeout) : null;

  try {
    const res = await fetch(url, {
      method: init.method || 'GET',
      headers: init.headers,
      body: init.body,
      signal: controller?.signal,
    });
    if (timer !== null) clearTimeout(timer);
    let data: Record<string, unknown> = {};
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      data = {};
    }
    return {
      ok: res.ok,
      status: res.status,
      data,
      viaExtension: false,
      resolvedUrl: baseOrigin,
    };
  } catch (err) {
    if (timer !== null) clearTimeout(timer);
    const errMsg = err instanceof Error ? err.message : String(err);

    // Fallback automático via Extensão Chrome Bridge MV3 (contorna bloqueio PNA do Chrome)
    const relay = await requestViaChromeExtensionRelay(url, {
      method: init.method,
      headers: init.headers,
      body: init.body,
      timeoutMs: extensionRelayDetected ? Math.max(1800, timeout) : 550,
    });
    if (relay.status > 0 || relay.ok) {
      return {
        ok: relay.ok,
        status: relay.status,
        data: relay.data,
        viaExtension: true,
        resolvedUrl: relay.resolvedUrl || baseOrigin,
      };
    }

    return {
      ok: false,
      status: 0,
      data: {},
      viaExtension: false,
      resolvedUrl: baseOrigin,
      networkError: errMsg,
    };
  }
}

export interface HealthProbeResult {
  ok: boolean;
  status?: number;
  error?: string;
  version?: string;
  pid?: number;
  port?: number;
  dirHash?: string;
  clientActive?: boolean;
  dadosSyncReady?: boolean;
  callerOriginAllowed?: boolean;
  viaExtension?: boolean;
  resolvedUrl?: string;
}

export async function probeLocalAgentHealth(
  agentUrl: string,
  timeoutMs = 1300
): Promise<HealthProbeResult> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/health`, { method: 'GET', timeoutMs });
  if (res.status === 0) {
    return { ok: false, error: res.networkError || 'Sem resposta TCP/CORS' };
  }
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      error: res.data.error ? String(res.data.error) : `HTTP ${res.status}`,
      viaExtension: res.viaExtension,
      resolvedUrl: res.resolvedUrl,
    };
  }
  return {
    ok: Boolean(res.data.ok),
    status: res.status,
    version: res.data.version ? String(res.data.version) : undefined,
    pid: typeof res.data.pid === 'number' ? res.data.pid : undefined,
    port: typeof res.data.port === 'number' ? res.data.port : undefined,
    dirHash: res.data.dirHash ? String(res.data.dirHash) : undefined,
    clientActive: Boolean(res.data.clientActive),
    dadosSyncReady: Boolean(res.data.dadosSyncReady),
    callerOriginAllowed:
      typeof res.data.callerOriginAllowed === 'boolean' ? res.data.callerOriginAllowed : undefined,
    viaExtension: res.viaExtension,
    resolvedUrl: res.resolvedUrl || cleanUrl,
  };
}

export async function discoverLocalAgentUrl(preferredUrl?: string): Promise<{
  url: string;
  health: HealthProbeResult;
} | null> {
  const candidates = buildCandidateAgentUrls(preferredUrl);
  // Tenta URL preferencial primeiro com timeout enxuto se ja conhecida; se falhar, varre 8765..8770 em paralelo
  if (preferredUrl && candidates[0]) {
    const firstHealth = await probeLocalAgentHealth(candidates[0], 900);
    if (firstHealth.ok) {
      return {
        url: firstHealth.resolvedUrl || candidates[0],
        health: firstHealth,
      };
    }
  }

  const results = await Promise.all(
    candidates.map(async (candidate) => ({
      candidate,
      health: await probeLocalAgentHealth(candidate, 1200),
    }))
  );

  const healthy = results.find((r) => r.health.ok);
  if (healthy) {
    return {
      url: healthy.health.resolvedUrl || healthy.candidate,
      health: healthy.health,
    };
  }

  const legacy401 = results.find((r) => r.health.status === 401);
  if (legacy401) {
    return {
      url: legacy401.health.resolvedUrl || legacy401.candidate,
      health: legacy401.health,
    };
  }

  return null;
}

function buildFailureDiagnostics(params: {
  portNum: number;
  health?: HealthProbeResult;
  statusCode?: number;
  originHint: string;
}): AgentConnectionDiagnostics {
  const { portNum, health, statusCode, originHint } = params;
  const legacy401 = health?.status === 401 || statusCode === 401;
  const tcpAlive = Boolean(health && (health.status || 0) > 0);
  const healthOk = Boolean(health?.ok);

  return {
    processPid: {
      status: health?.pid ? 'ok' : tcpAlive ? 'warn' : 'fail',
      detail: health?.pid
        ? `PID ${health.pid}${health.dirHash ? ` · hash ${health.dirHash}` : ''}`
        : tcpAlive
          ? 'Processo ativo sem PID exposto (versão antiga)'
          : 'Nenhum processo Jarvis respondeu em 8765..8770',
    },
    tcpPort: {
      status: tcpAlive ? 'ok' : 'fail',
      detail: tcpAlive ? `127.0.0.1:${health?.port || portNum} aberta` : `Portas 8765..8770 sem escuta TCP`,
    },
    healthCheck: {
      status: healthOk ? 'ok' : legacy401 ? 'fail' : 'fail',
      detail: healthOk
        ? `HTTP 200 (v${health?.version || '?'})`
        : legacy401
          ? 'HTTP 401 (processo zumbi de versão antiga)'
          : health?.error || 'Sem resposta em /health',
    },
    statusAuth: {
      status: statusCode === 200 ? 'ok' : statusCode === 401 ? 'warn' : 'fail',
      detail:
        statusCode === 200
          ? 'HTTP 200 autenticado'
          : statusCode === 401
            ? 'Token divergente ou ausente (HTTP 401)'
            : 'Não alcançou /status',
    },
    corsPna: {
      status: health?.viaExtension ? 'ok' : healthOk && !statusCode ? 'fail' : tcpAlive ? 'ok' : 'warn',
      detail: health?.viaExtension
        ? 'Relay via Extensão Chrome Bridge MV3 ativo'
        : healthOk && !statusCode
          ? `Chrome bloqueou fetch direto (${originHint || 'rede local'})`
          : tcpAlive
            ? 'Headers CORS + Private-Network liberados'
            : 'Aguardando resposta HTTP',
    },
    dadosSync: {
      status: health?.dadosSyncReady ? 'ok' : 'warn',
      detail: health?.dadosSyncReady
        ? 'Pasta local dados/ pronta para sync cross-conta'
        : 'Disponível na v6.0.0',
    },
  };
}

export async function checkLocalAgentStatus(
  agentUrl: string,
  token: string,
  forceRefresh = false
): Promise<LocalAgentStatus> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const originHint = typeof window !== 'undefined' ? window.location.origin : '';
  const initialPort = (() => {
    try {
      return Number(new URL(cleanUrl).port || 8765);
    } catch {
      return 8765;
    }
  })();

  if (!token.trim()) {
    const discovered = await discoverLocalAgentUrl(cleanUrl);
    return {
      connected: false,
      url: discovered?.url || cleanUrl,
      port: discovered?.health.port || initialPort,
      pid: discovered?.health.pid,
      version: discovered?.health.version,
      dirHash: discovered?.health.dirHash,
      viaExtension: discovered?.health.viaExtension,
      dadosSyncReady: discovered?.health.dadosSyncReady,
      diagnostics: buildFailureDiagnostics({
        portNum: initialPort,
        health: discovered?.health,
        originHint,
      }),
      error: discovered?.health.ok
        ? `Agente v${discovered.health.version || '?'} detectado na porta ${discovered.health.port || initialPort}, aguardando pareamento (.jarvis-token).`
        : 'Informe o Token de Pareamento ou execute Conectar-Jarvis.bat no seu PC.',
      lastCheckedAt: new Date().toISOString(),
    };
  }

  // Primeiro tenta URL informada; se falhar na rede, varre 8765..8770
  let targetUrl = cleanUrl;
  let statusRes = await agentFetchJson(`${targetUrl}/status${forceRefresh ? '?refresh=1' : ''}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token.trim()}`,
    },
    timeoutMs: 3500,
  });

  if (statusRes.status === 0) {
    const discovered = await discoverLocalAgentUrl(cleanUrl);
    if (discovered && discovered.url !== targetUrl) {
      targetUrl = discovered.url;
      statusRes = await agentFetchJson(`${targetUrl}/status${forceRefresh ? '?refresh=1' : ''}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token.trim()}`,
        },
        timeoutMs: 3500,
      });
    }
  }

  if (statusRes.resolvedUrl) {
    targetUrl = statusRes.resolvedUrl;
  }

  if (statusRes.status === 0) {
    const health = await probeLocalAgentHealth(targetUrl);
    const diagnostic =
      health.status === 401
        ? 'Uma versão ANTIGA do agente ainda está ocupando a porta (/health devolveu HTTP 401). Baixe o ZIP v6.0.0 e execute Conectar-Jarvis.bat.'
        : health.ok
          ? `Agente ativo em ${targetUrl} (v${health.version || '?'}), mas o Chrome bloqueou /status (${originHint}). Ative "Acesso à rede local" ou carregue a extensão chrome-extension v6.0.`
          : 'Agente local não respondeu nas portas 8765..8770. Execute Conectar-Jarvis.bat no PC.';
    return {
      connected: false,
      url: targetUrl,
      port: health.port || initialPort,
      pid: health.pid,
      version: health.version,
      dirHash: health.dirHash,
      viaExtension: health.viaExtension,
      dadosSyncReady: health.dadosSyncReady,
      diagnostics: buildFailureDiagnostics({
        portNum: initialPort,
        health,
        originHint,
      }),
      error: diagnostic,
      lastCheckedAt: new Date().toISOString(),
    };
  }

  const data = statusRes.data;
  if (!statusRes.ok || !data.ok) {
    const health = await probeLocalAgentHealth(targetUrl);
    if (statusRes.status === 401 && health.status === 401) {
      return {
        connected: false,
        url: targetUrl,
        port: health.port || initialPort,
        diagnostics: buildFailureDiagnostics({
          portNum: initialPort,
          health,
          statusCode: 401,
          originHint,
        }),
        error:
          'Uma versão ANTIGA do agente ainda está travada na porta (até /health retornou HTTP 401). Baixe o ZIP v6.0.0 e execute Conectar-Jarvis.bat.',
        lastCheckedAt: new Date().toISOString(),
      };
    }
    return {
      connected: false,
      url: targetUrl,
      port: health.port || initialPort,
      pid: health.pid,
      version: health.version,
      dirHash: health.dirHash,
      viaExtension: statusRes.viaExtension,
      diagnostics: buildFailureDiagnostics({
        portNum: initialPort,
        health,
        statusCode: statusRes.status,
        originHint,
      }),
      error: String(data.error || `Erro HTTP ${statusRes.status}`),
      lastCheckedAt: new Date().toISOString(),
    };
  }

  const resolvedPort = typeof data.port === 'number' ? data.port : initialPort;
  const resolvedPid = typeof data.pid === 'number' ? data.pid : undefined;
  const resolvedVersion = String(data.version || '6.0.0');
  const resolvedDirHash = data.dirHash ? String(data.dirHash) : undefined;
  const dadosSyncReady = Boolean(data.dadosSyncReady);

  return {
    connected: true,
    url: targetUrl,
    version: resolvedVersion,
    pid: resolvedPid,
    port: resolvedPort,
    dirHash: resolvedDirHash,
    viaExtension: statusRes.viaExtension,
    dadosSyncReady,
    diagnostics: {
      processPid: {
        status: 'ok',
        detail: `PID ${resolvedPid ?? '?'} ativo${resolvedDirHash ? ` · hash ${resolvedDirHash}` : ''}`,
      },
      tcpPort: {
        status: 'ok',
        detail: `127.0.0.1:${resolvedPort}${resolvedPort !== 8765 ? ' (fallback automático)' : ''}`,
      },
      healthCheck: {
        status: 'ok',
        detail: `HTTP 200 · v${resolvedVersion}`,
      },
      statusAuth: {
        status: 'ok',
        detail: 'HTTP 200 · Token autenticado',
      },
      corsPna: {
        status: 'ok',
        detail: statusRes.viaExtension
          ? 'Ponte via Extensão Chrome MV3'
          : 'CORS dinâmico + Private-Network=true',
      },
      dadosSync: {
        status: dadosSyncReady ? 'ok' : 'warn',
        detail: dadosSyncReady
          ? 'Pasta dados/ sincronizada (memórias, skills, histórico)'
          : 'Atualize para v6.0.0 para sync na pasta dados/',
      },
    },
    platform: String(data.platform || ''),
    hostname: String(data.hostname || ''),
    username: String(data.username || ''),
    cpuModel: String(data.cpuModel || ''),
    cpuCores: typeof data.cpuCores === 'number' ? data.cpuCores : undefined,
    cpuLoadPct: typeof data.cpuLoadPct === 'number' ? data.cpuLoadPct : undefined,
    ramTotalGb: Number(data.ramTotalGb || 0),
    ramFreeGb: Number(data.ramFreeGb || 0),
    diskFreeGb: typeof data.diskFreeGb === 'number' ? data.diskFreeGb : undefined,
    diskTotalGb: typeof data.diskTotalGb === 'number' ? data.diskTotalGb : undefined,
    gpuName: data.gpuName ? String(data.gpuName) : undefined,
    hardwareTier:
      data.hardwareTier === 'green' || data.hardwareTier === 'yellow' || data.hardwareTier === 'red'
        ? data.hardwareTier
        : undefined,
    hardwareGuardReason: data.hardwareGuardReason ? String(data.hardwareGuardReason) : undefined,
    blenderInstalled: Boolean(data.blenderInstalled),
    ffmpegInstalled: Boolean(data.ffmpegInstalled),
    pythonInstalled: Boolean(data.pythonInstalled),
    ytDlpInstalled: Boolean(data.ytDlpInstalled),
    gitInstalled: Boolean(data.gitInstalled),
    chromeDetected: Boolean(data.chromeDetected) || Boolean(data.chromeBridgeConnected),
    chromeBridgeConnected: Boolean(data.chromeBridgeConnected),
    mcpStdioSupported: Boolean(data.mcpStdioSupported),
    missionWhitelist: Array.isArray(data.missionWhitelist)
      ? data.missionWhitelist.map((w) => String(w))
      : undefined,
    wakeListenerSupported: Boolean(data.wakeListenerSupported),
    wakeListenerActive: Boolean(data.wakeListenerActive),
    wakeListenerStatus: data.wakeListenerStatus ? String(data.wakeListenerStatus) : undefined,
    autostartInstalled: Boolean(data.autostartInstalled),
    lastWakeEventId: data.lastWakeEventId ? String(data.lastWakeEventId) : undefined,
    lastWakeAt: typeof data.lastWakeAt === 'number' ? data.lastWakeAt : undefined,
    lastWakePhrase: data.lastWakePhrase ? String(data.lastWakePhrase) : undefined,
    drives: Array.isArray(data.drives) ? (data.drives as DriveVolumeInfo[]) : undefined,
    lastCheckedAt: new Date().toISOString(),
  };
}

export async function claimLocalAgentPair(
  agentUrl: string,
  cockpitUrl?: string
): Promise<{
  ok: boolean;
  token?: string;
  url?: string;
  viaExtension?: boolean;
  error?: string;
}> {
  const discovered = await discoverLocalAgentUrl(agentUrl);
  const prioritized = buildCandidateAgentUrls(discovered?.url || agentUrl);
  const candidates = discovered?.health.ok
    ? prioritized.slice(0, 2)
    : prioritized;

  const tryClaimOne = async (base: string) =>
    agentFetchJson(`${base}/pair/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client: 'jarvis-cockpit',
        ...(cockpitUrl ? { cockpitUrl } : {}),
      }),
      timeoutMs: 2000,
    });

  let lastError = 'Agente local offline ou bloqueado nas portas 8765..8770.';

  if (discovered?.health.ok) {
    for (const base of candidates) {
      const res = await tryClaimOne(base);
      if (res.status === 0) continue;
      if (res.ok && res.data.ok && res.data.token) {
        return {
          ok: true,
          token: String(res.data.token).trim(),
          url: res.data.url ? String(res.data.url).trim() : res.resolvedUrl || base,
          viaExtension: res.viaExtension,
        };
      }
      lastError = res.data.error ? String(res.data.error) : `HTTP ${res.status}`;
      if (res.status === 403 || res.status === 401) {
        return { ok: false, error: lastError };
      }
    }
  } else {
    const settled = await Promise.all(
      candidates.map(async (base) => ({
        base,
        res: await tryClaimOne(base),
      }))
    );
    const success = settled.find((s) => s.res.ok && s.res.data.ok && s.res.data.token);
    if (success) {
      return {
        ok: true,
        token: String(success.res.data.token).trim(),
        url: success.res.data.url
          ? String(success.res.data.url).trim()
          : success.res.resolvedUrl || success.base,
        viaExtension: success.res.viaExtension,
      };
    }
    const authErr = settled.find((s) => s.res.status === 403 || s.res.status === 401);
    if (authErr) {
      lastError = authErr.res.data.error ? String(authErr.res.data.error) : `HTTP ${authErr.res.status}`;
    }
  }

  return { ok: false, error: lastError };
}

export async function syncDadosToLocalAgent(
  agentUrl: string,
  token: string,
  payload: LocalDadosSyncPayload
): Promise<{ ok: boolean; savedKeys?: string[]; error?: string }> {
  if (!token.trim()) return { ok: false, error: 'Sem token' };
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/dados/sync`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify({ data: payload }),
    timeoutMs: 4000,
  });
  if (!res.ok || !res.data.ok) {
    return {
      ok: false,
      error: res.data.error ? String(res.data.error) : res.networkError || `HTTP ${res.status}`,
    };
  }
  return {
    ok: true,
    savedKeys: Array.isArray(res.data.savedKeys) ? res.data.savedKeys.map(String) : [],
  };
}

export async function loadDadosFromLocalAgent(
  agentUrl: string,
  token: string
): Promise<{
  ok: boolean;
  data?: LocalDadosSyncPayload;
  loadedKeys?: string[];
  error?: string;
}> {
  if (!token.trim()) return { ok: false, error: 'Sem token' };
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/dados/load`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token.trim()}`,
    },
    timeoutMs: 4000,
  });
  if (!res.ok || !res.data.ok) {
    return {
      ok: false,
      error: res.data.error ? String(res.data.error) : res.networkError || `HTTP ${res.status}`,
    };
  }
  return {
    ok: true,
    data:
      res.data.data && typeof res.data.data === 'object'
        ? (res.data.data as LocalDadosSyncPayload)
        : {},
    loadedKeys: Array.isArray(res.data.loadedKeys) ? res.data.loadedKeys.map(String) : [],
  };
}

export async function saveAutoBackupToLocalAgent(
  agentUrl: string,
  token: string,
  snapshot: AutoCerebroBackupSnapshot
): Promise<{ ok: boolean; updatedAt?: string; file?: string; error?: string }> {
  if (!token.trim()) return { ok: false, error: 'Sem token' };
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/dados/backup-auto`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify({ snapshot }),
    timeoutMs: 4500,
  });
  if (!res.ok || !res.data.ok) {
    return {
      ok: false,
      error: res.data.error ? String(res.data.error) : res.networkError || `HTTP ${res.status}`,
    };
  }
  return {
    ok: true,
    updatedAt: typeof res.data.updatedAt === 'string' ? res.data.updatedAt : undefined,
    file: typeof res.data.file === 'string' ? res.data.file : 'dados/jarvis-cerebro-auto.json',
  };
}

export async function loadAutoBackupFromLocalAgent(
  agentUrl: string,
  token: string
): Promise<{
  ok: boolean;
  exists?: boolean;
  updatedAt?: string;
  snapshot?: AutoCerebroBackupSnapshot | null;
  error?: string;
}> {
  if (!token.trim()) return { ok: false, error: 'Sem token' };
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/dados/backup-auto`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token.trim()}`,
    },
    timeoutMs: 4500,
  });
  if (!res.ok || !res.data.ok) {
    return {
      ok: false,
      error: res.data.error ? String(res.data.error) : res.networkError || `HTTP ${res.status}`,
    };
  }
  return {
    ok: true,
    exists: Boolean(res.data.exists),
    updatedAt: typeof res.data.updatedAt === 'string' ? res.data.updatedAt : undefined,
    snapshot:
      res.data.snapshot && typeof res.data.snapshot === 'object'
        ? (res.data.snapshot as AutoCerebroBackupSnapshot)
        : null,
  };
}

export async function syncLocalAgentAppUrl(
  agentUrl: string,
  token: string,
  cockpitUrl: string
): Promise<{ ok: boolean; cockpitUrl?: string; shortcutUpdated?: boolean; error?: string }> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  if (!token.trim()) {
    return { ok: false, error: 'Agente não pareado.' };
  }
  const headers = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token.trim()}`,
  };
  let res = await agentFetchJson(`${cleanUrl}/config/app-url`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ cockpitUrl }),
  });
  if (res.status === 404) {
    res = await agentFetchJson(`${cleanUrl}/pair/config`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ cockpitUrl }),
    });
  }
  if (!res.ok || !res.data.ok) {
    return {
      ok: false,
      error: res.data.error
        ? String(res.data.error)
        : res.networkError || `Não foi possível sincronizar a URL com ${cleanUrl}.`,
    };
  }
  return {
    ok: true,
    cockpitUrl: typeof res.data.cockpitUrl === 'string' ? res.data.cockpitUrl : undefined,
    shortcutUpdated: Boolean(res.data.shortcutUpdated),
  };
}

export async function syncLocalAgentCockpitUrl(
  agentUrl: string,
  token: string,
  cockpitUrl: string
): Promise<{ ok: boolean; cockpitUrl?: string; shortcutUpdated?: boolean; error?: string }> {
  return syncLocalAgentAppUrl(agentUrl, token, cockpitUrl);
}

export async function setLocalAgentWakeControl(
  agentUrl: string,
  token: string,
  params: { enabled?: boolean; cockpitUrl?: string }
): Promise<{
  wakeListenerSupported: boolean;
  wakeListenerActive: boolean;
  wakeListenerStatus: string;
}> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/wake-control`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok || !res.data.ok) {
    throw new Error(
      res.data.error ? String(res.data.error) : 'Falha ao controlar a escuta nativa no Windows.'
    );
  }
  return {
    wakeListenerSupported: Boolean(res.data.wakeListenerSupported),
    wakeListenerActive: Boolean(res.data.wakeListenerActive),
    wakeListenerStatus: String(res.data.wakeListenerStatus || ''),
  };
}

export async function captureScreenPeekClient(
  agentUrl: string,
  token: string
): Promise<{
  changed: boolean;
  hash?: string;
  screenshotDataUrl?: string;
  screenWidth?: number;
  screenHeight?: number;
}> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/screen-peek`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token.trim()}`,
    },
    timeoutMs: 8000,
  });
  if (!res.ok || !res.data.ok) {
    throw new Error(
      res.data.error ? String(res.data.error) : 'Falha na leitura leve de tela (/screen-peek).'
    );
  }
  return {
    changed: Boolean(res.data.changed),
    hash: typeof res.data.hash === 'string' ? res.data.hash : undefined,
    screenshotDataUrl:
      typeof res.data.screenshotDataUrl === 'string' ? res.data.screenshotDataUrl : undefined,
    screenWidth: typeof res.data.screenWidth === 'number' ? res.data.screenWidth : undefined,
    screenHeight: typeof res.data.screenHeight === 'number' ? res.data.screenHeight : undefined,
  };
}

export async function scanLocalDrives(
  agentUrl: string,
  token: string
): Promise<DriveScanResult> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/drives`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token.trim()}`,
    },
    timeoutMs: 12000,
  });
  if (!res.ok || !res.data.ok) {
    throw new Error(
      res.data.error ? String(res.data.error) : 'Falha ao ler unidades e discos locais (/drives).'
    );
  }
  return {
    scannedAt: typeof res.data.scannedAt === 'string' ? res.data.scannedAt : new Date().toISOString(),
    drives: Array.isArray(res.data.drives) ? (res.data.drives as DriveVolumeInfo[]) : [],
    blockedNotice: typeof res.data.blockedNotice === 'string' ? res.data.blockedNotice : undefined,
  };
}

export async function executeViaLocalAgent(
  agentUrl: string,
  token: string,
  action: ProposedAction
): Promise<{
  ok: boolean;
  output: string;
  screenshotDataUrl?: string;
  screenWidth?: number;
  screenHeight?: number;
  drives?: DriveVolumeInfo[];
}> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/execute`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify({
      toolName: action.toolName,
      args: action.args,
    }),
    timeoutMs: 30000,
  });

  if (!res.ok || !res.data.ok) {
    throw new Error(res.data.error ? String(res.data.error) : `Falha HTTP ${res.status}`);
  }

  const resultObj =
    res.data.result && typeof res.data.result === 'object'
      ? (res.data.result as {
          message?: string;
          items?: unknown[];
          preview?: string;
          screenshotDataUrl?: string;
          screenWidth?: number;
          screenHeight?: number;
          drives?: DriveVolumeInfo[];
        })
      : {};

  const parts: string[] = [];
  if (resultObj.message) parts.push(resultObj.message);
  if (Array.isArray(resultObj.items)) {
    parts.push(JSON.stringify(resultObj.items, null, 2));
  }
  if (resultObj.preview) {
    parts.push(resultObj.preview);
  }
  return {
    ok: true,
    output: parts.join('\n') || 'Ação executada no computador.',
    screenshotDataUrl: resultObj.screenshotDataUrl,
    screenWidth: resultObj.screenWidth,
    screenHeight: resultObj.screenHeight,
    drives: Array.isArray(resultObj.drives) ? resultObj.drives : undefined,
  };
}

export async function discoverRemoteMcpToolsClient(url: string): Promise<McpToolSchema[]> {
  const res = await fetch('/api/jarvis/mcp/discover', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });
  const data = (await res.json()) as { ok?: boolean; tools?: McpToolSchema[]; error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Falha ao listar ferramentas MCP remotas.');
  }
  return Array.isArray(data.tools) ? data.tools : [];
}

export async function executeRemoteMcpToolClient(
  url: string,
  toolName: string,
  args: Record<string, unknown>
): Promise<string> {
  const res = await fetch('/api/jarvis/mcp/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url, toolName, arguments: args }),
  });
  const data = (await res.json()) as { ok?: boolean; output?: string; error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Falha ao executar ferramenta MCP remota.');
  }
  return data.output || 'Ferramenta MCP concluída.';
}

export async function discoverLocalMcpToolsClient(
  agentUrl: string,
  token: string,
  command: string,
  args: string[]
): Promise<McpToolSchema[]> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/mcp/discover`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify({ command, args }),
    timeoutMs: 15000,
  });
  if (!res.ok || !res.data.ok) {
    throw new Error(
      res.data.error ? String(res.data.error) : 'Falha ao conectar ao MCP local via Agente PC.'
    );
  }
  return Array.isArray(res.data.tools) ? (res.data.tools as McpToolSchema[]) : [];
}

export async function runLocalMissionBlender(
  agentUrl: string,
  token: string,
  params: {
    workspaceFolder: 'Jarvis_Workspace' | 'Projetos';
    targetFileName: string;
    script: string;
  }
): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
  previewImageBase64?: string;
  blendOutputPath?: string;
}> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/mission/run-blender`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify(params),
    timeoutMs: 95000,
  });
  if (!res.ok || !res.data.ok) {
    throw new Error(
      res.data.error ? String(res.data.error) : 'Falha ao executar Blender headless no Agente Local.'
    );
  }
  return {
    exitCode: Number(res.data.exitCode ?? 1),
    stdout: String(res.data.stdout || ''),
    stderr: String(res.data.stderr || ''),
    previewImageBase64:
      typeof res.data.previewImageBase64 === 'string' && res.data.previewImageBase64
        ? res.data.previewImageBase64
        : undefined,
    blendOutputPath:
      typeof res.data.blendOutputPath === 'string' && res.data.blendOutputPath
        ? res.data.blendOutputPath
        : undefined,
  };
}

export async function openBlenderGui(
  agentUrl: string,
  token: string,
  blendPath: string
): Promise<void> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/mission/open-blender-gui`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify({ blendPath }),
    timeoutMs: 8000,
  });
  if (!res.ok || !res.data.ok) {
    throw new Error(res.data.error ? String(res.data.error) : 'Não foi possível abrir o Blender GUI.');
  }
}

export async function runLocalMissionCheck(
  agentUrl: string,
  token: string,
  params: {
    workspaceFolder: 'Jarvis_Workspace' | 'Projetos';
    targetFileName: string;
    script: string;
    verifyCommand?: string;
  }
): Promise<{
  exitCode: number;
  stdout: string;
  stderr: string;
}> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await agentFetchJson(`${cleanUrl}/mission/run-check`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify(params),
    timeoutMs: 35000,
  });
  if (!res.ok || !res.data.ok) {
    throw new Error(res.data.error ? String(res.data.error) : 'Falha ao validar código no Agente Local.');
  }
  return {
    exitCode: Number(res.data.exitCode ?? 1),
    stdout: String(res.data.stdout || ''),
    stderr: String(res.data.stderr || ''),
  };
}

export async function readDirectoryEntries(
  dirHandle: FileSystemDirectoryHandle
): Promise<BrowserFolderEntry[]> {
  const entries: BrowserFolderEntry[] = [];
  const iterator = (
    dirHandle as unknown as {
      values: () => AsyncIterableIterator<FileSystemHandle>;
    }
  ).values();

  for await (const handle of iterator) {
    if (handle.kind === 'file') {
      const file = await (handle as FileSystemFileHandle).getFile();
      entries.push({ name: handle.name, kind: 'file', size: file.size });
    } else {
      entries.push({ name: handle.name, kind: 'directory' });
    }
  }

  return entries.sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'directory' ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export async function executeFileActionInBrowserFolder(
  dirHandle: FileSystemDirectoryHandle,
  action: ProposedAction
): Promise<string> {
  const op = String(action.args.operation || 'list');
  const rawTarget = String(action.args.targetPath || '').trim();
  const cleanName = rawTarget.split(/[\\/]/).filter(Boolean).pop() || '';

  if (op === 'list') {
    const entries = await readDirectoryEntries(dirHandle);
    const formatted = entries
      .slice(0, 40)
      .map((e) => `${e.kind === 'directory' ? '[PASTA]' : '[ARQ]'} ${e.name}`)
      .join('\n');
    return `Conteúdo de "${dirHandle.name}" (${entries.length} itens):\n${formatted || '(pasta vazia)'}`;
  }

  if (!cleanName) {
    throw new Error('Informe o nome do arquivo ou subpasta dentro da pasta autorizada.');
  }

  if (op === 'read') {
    const fh = await dirHandle.getFileHandle(cleanName);
    const file = await fh.getFile();
    const text = await file.text();
    return `Conteúdo de "${cleanName}":\n${text.slice(0, 3000)}`;
  }

  if (op === 'write') {
    const fh = await dirHandle.getFileHandle(cleanName, { create: true });
    const writable = await fh.createWritable();
    await writable.write(String(action.args.content || ''));
    await writable.close();
    return `Arquivo "${cleanName}" salvo dentro da pasta "${dirHandle.name}".`;
  }

  if (op === 'mkdir') {
    await dirHandle.getDirectoryHandle(cleanName, { create: true });
    return `Subpasta "${cleanName}" criada dentro de "${dirHandle.name}".`;
  }

  if (op === 'delete') {
    await dirHandle.removeEntry(cleanName, { recursive: true });
    return `Item "${cleanName}" removido da pasta "${dirHandle.name}" após sua concessão.`;
  }

  throw new Error(`A operação "${op}" exige o Agente Local conectado.`);
}

