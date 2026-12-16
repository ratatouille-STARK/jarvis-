import type {
  BrowserFolderEntry,
  DriveScanResult,
  DriveVolumeInfo,
  LocalAgentStatus,
  McpToolSchema,
  ProposedAction,
} from '../types/jarvis';

export async function probeLocalAgentHealth(agentUrl: string): Promise<{
  ok: boolean;
  status?: number;
  error?: string;
  version?: string;
  clientActive?: boolean;
  callerOriginAllowed?: boolean;
}> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  try {
    const res = await fetch(`${cleanUrl}/health`, { method: 'GET' });
    let data: Record<string, unknown> = {};
    try {
      data = (await res.json()) as Record<string, unknown>;
    } catch {
      // Corpo opcional
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: data.error ? String(data.error) : `HTTP ${res.status}`,
      };
    }
    return {
      ok: Boolean(data.ok),
      status: res.status,
      version: data.version ? String(data.version) : undefined,
      clientActive: Boolean(data.clientActive),
      callerOriginAllowed: typeof data.callerOriginAllowed === 'boolean' ? data.callerOriginAllowed : undefined,
    };
  } catch {
    return { ok: false };
  }
}

export async function checkLocalAgentStatus(
  agentUrl: string,
  token: string,
  forceRefresh = false
): Promise<LocalAgentStatus> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  if (!token.trim()) {
    return {
      connected: false,
      url: cleanUrl,
      error: 'Informe o Token de Pareamento ou execute Conectar-Jarvis.bat no seu PC.',
      lastCheckedAt: new Date().toISOString(),
    };
  }

  try {
    const res = await fetch(`${cleanUrl}/status${forceRefresh ? '?refresh=1' : ''}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token.trim()}`,
      },
    });
    const data = (await res.json()) as Record<string, unknown>;
    if (!res.ok || !data.ok) {
      if (res.status === 401) {
        const health = await probeLocalAgentHealth(cleanUrl);
        if (health.status === 401) {
          return {
            connected: false,
            url: cleanUrl,
            error:
              'Uma versão ANTIGA do agente ainda está travada na porta 8765 (até /health retornou HTTP 401). Baixe o ZIP v5.6.1, extraia em C:\\JarvisAgente e execute Conectar-Jarvis.bat (como Administrador se o processo antigo estiver elevado).',
            lastCheckedAt: new Date().toISOString(),
          };
        }
      }
      return {
        connected: false,
        url: cleanUrl,
        error: String(data.error || `Erro HTTP ${res.status}`),
        lastCheckedAt: new Date().toISOString(),
      };
    }

    return {
      connected: true,
      url: cleanUrl,
      version: String(data.version || '5.6.1'),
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
  } catch {
    const health = await probeLocalAgentHealth(cleanUrl);
    const originHint = typeof window !== 'undefined' ? window.location.origin : '';
    const diagnostic =
      health.status === 401
        ? 'Uma versão ANTIGA do agente ainda está ocupando a porta 8765 (/health devolveu HTTP 401). Baixe o ZIP v5.6.1, extraia em C:\\JarvisAgente e execute Conectar-Jarvis.bat como Administrador para encerrar o processo antigo.'
        : health.ok
          ? `Agente ativo em 127.0.0.1:8765 (v${health.version || '?'}), mas a resposta de /status foi bloqueada por CORS/origem (${originHint}). Baixe o ZIP v5.6.1 e execute Conectar-Jarvis.bat para liberar esta conta automaticamente.`
          : 'Agente local não respondeu em 127.0.0.1:8765. Execute Conectar-Jarvis.bat no PC. Se já estiver rodando, libere "Acesso à rede local" neste site no ícone à esquerda da URL do Chrome.';
    return {
      connected: false,
      url: cleanUrl,
      error: diagnostic,
      lastCheckedAt: new Date().toISOString(),
    };
  }
}

export async function claimLocalAgentPair(
  agentUrl: string,
  cockpitUrl?: string
): Promise<{
  ok: boolean;
  token?: string;
  url?: string;
  error?: string;
}> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  try {
    const res = await fetch(`${cleanUrl}/pair/claim`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client: 'jarvis-cockpit',
        ...(cockpitUrl ? { cockpitUrl } : {}),
      }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      token?: string;
      url?: string;
      error?: string;
    };
    if (!res.ok || !data.ok || !data.token) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return {
      ok: true,
      token: String(data.token).trim(),
      url: data.url ? String(data.url).trim() : cleanUrl,
    };
  } catch {
    return { ok: false, error: 'Agente local offline ou bloqueado em 127.0.0.1:8765.' };
  }
}

export async function syncLocalAgentCockpitUrl(
  agentUrl: string,
  token: string,
  cockpitUrl: string
): Promise<{ ok: boolean; cockpitUrl?: string; error?: string }> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  if (!token.trim()) {
    return { ok: false, error: 'Agente não pareado.' };
  }
  try {
    const res = await fetch(`${cleanUrl}/pair/config`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token.trim()}`,
      },
      body: JSON.stringify({ cockpitUrl }),
    });
    const data = (await res.json()) as { ok?: boolean; cockpitUrl?: string; error?: string };
    if (!res.ok || !data.ok) {
      return { ok: false, error: data.error || `HTTP ${res.status}` };
    }
    return { ok: true, cockpitUrl: data.cockpitUrl };
  } catch {
    return { ok: false, error: 'Não foi possível sincronizar a URL com 127.0.0.1:8765.' };
  }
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
  const res = await fetch(`${cleanUrl}/wake-control`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    wakeListenerSupported?: boolean;
    wakeListenerActive?: boolean;
    wakeListenerStatus?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Falha ao controlar a escuta nativa no Windows.');
  }
  return {
    wakeListenerSupported: Boolean(data.wakeListenerSupported),
    wakeListenerActive: Boolean(data.wakeListenerActive),
    wakeListenerStatus: String(data.wakeListenerStatus || ''),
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
  const res = await fetch(`${cleanUrl}/screen-peek`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token.trim()}`,
    },
  });
  const data = (await res.json()) as {
    ok?: boolean;
    changed?: boolean;
    hash?: string;
    screenshotDataUrl?: string;
    screenWidth?: number;
    screenHeight?: number;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Falha na leitura leve de tela (/screen-peek).');
  }
  return {
    changed: Boolean(data.changed),
    hash: data.hash,
    screenshotDataUrl: data.screenshotDataUrl,
    screenWidth: data.screenWidth,
    screenHeight: data.screenHeight,
  };
}

export async function scanLocalDrives(
  agentUrl: string,
  token: string
): Promise<DriveScanResult> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanUrl}/drives`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token.trim()}`,
    },
  });
  const data = (await res.json()) as {
    ok?: boolean;
    scannedAt?: string;
    drives?: DriveVolumeInfo[];
    blockedNotice?: string;
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Falha ao ler unidades e discos locais (/drives).');
  }
  return {
    scannedAt: data.scannedAt || new Date().toISOString(),
    drives: Array.isArray(data.drives) ? data.drives : [],
    blockedNotice: data.blockedNotice,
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
  const res = await fetch(`${cleanUrl}/execute`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify({
      toolName: action.toolName,
      args: action.args,
    }),
  });

  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    result?: {
      message?: string;
      items?: unknown[];
      preview?: string;
      screenshotDataUrl?: string;
      screenWidth?: number;
      screenHeight?: number;
      drives?: DriveVolumeInfo[];
    };
  };

  if (!res.ok || !data.ok) {
    throw new Error(data.error || `Falha HTTP ${res.status}`);
  }

  const parts: string[] = [];
  if (data.result?.message) parts.push(data.result.message);
  if (Array.isArray(data.result?.items)) {
    parts.push(JSON.stringify(data.result.items, null, 2));
  }
  if (data.result?.preview) {
    parts.push(data.result.preview);
  }
  return {
    ok: true,
    output: parts.join('\n') || 'Ação executada no computador.',
    screenshotDataUrl: data.result?.screenshotDataUrl,
    screenWidth: data.result?.screenWidth,
    screenHeight: data.result?.screenHeight,
    drives: Array.isArray(data.result?.drives) ? data.result?.drives : undefined,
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
  const res = await fetch(`${cleanUrl}/mcp/discover`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify({ command, args }),
  });
  const data = (await res.json()) as { ok?: boolean; tools?: McpToolSchema[]; error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Falha ao conectar ao MCP local via Agente PC.');
  }
  return Array.isArray(data.tools) ? data.tools : [];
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
  const res = await fetch(`${cleanUrl}/mission/run-blender`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    exitCode?: number;
    stdout?: string;
    stderr?: string;
    previewImageBase64?: string;
    blendOutputPath?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Falha ao executar Blender headless no Agente Local.');
  }
  return {
    exitCode: Number(data.exitCode ?? 1),
    stdout: String(data.stdout || ''),
    stderr: String(data.stderr || ''),
    previewImageBase64: data.previewImageBase64 || undefined,
    blendOutputPath: data.blendOutputPath || undefined,
  };
}

export async function openBlenderGui(
  agentUrl: string,
  token: string,
  blendPath: string
): Promise<void> {
  const cleanUrl = agentUrl.replace(/\/+$/, '');
  const res = await fetch(`${cleanUrl}/mission/open-blender-gui`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify({ blendPath }),
  });
  const data = (await res.json()) as { ok?: boolean; error?: string };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Não foi possível abrir o Blender GUI.');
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
  const res = await fetch(`${cleanUrl}/mission/run-check`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token.trim()}`,
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    exitCode?: number;
    stdout?: string;
    stderr?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Falha ao validar código no Agente Local.');
  }
  return {
    exitCode: Number(data.exitCode ?? 1),
    stdout: String(data.stdout || ''),
    stderr: String(data.stderr || ''),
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
