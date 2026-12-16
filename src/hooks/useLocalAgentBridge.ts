import { useCallback, useEffect, useRef, useState, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import { detectInitialAiStudioAppUrl, isValidAiStudioAppUrl } from '../lib/agentPackage';
import {
  DEFAULT_PERMISSION_POLICY,
  STORAGE_KEYS,
  isSafeLocalAgentUrl,
  isVersionBelow,
} from '../lib/appHelpers';
import {
  checkLocalAgentStatus,
  claimLocalAgentPair,
  discoverLocalAgentUrl,
  loadDadosFromLocalAgent,
  readDirectoryEntries,
  scanLocalDrives,
  setLocalAgentWakeControl,
  syncLocalAgentAppUrl,
} from '../lib/localBridge';
import { mergeById } from '../lib/localVault';
import type {
  BrowserFolderEntry,
  CerebroMemory,
  ChatThread,
  ConversationEpisode,
  EvolutionProposal,
  HuntThrottleLevel,
  LiveVoiceState,
  LocalAgentStatus,
  McpServerConfig,
  PermissionPolicy,
  ValidatedSkill,
} from '../types/jarvis';

interface UseLocalAgentBridgeParams {
  setUiNotice: Dispatch<SetStateAction<string | null>>;
  setHuntThrottleLevel: Dispatch<SetStateAction<HuntThrottleLevel>>;
  pushProactiveAlert: (noticeText: string, chatText?: string) => void;
  setMemories: Dispatch<SetStateAction<CerebroMemory[]>>;
  setSkills: Dispatch<SetStateAction<ValidatedSkill[]>>;
  setEpisodes: Dispatch<SetStateAction<ConversationEpisode[]>>;
  setChatThreads: Dispatch<SetStateAction<ChatThread[]>>;
  setPolicy: Dispatch<SetStateAction<PermissionPolicy>>;
  setMcpServers?: Dispatch<SetStateAction<McpServerConfig[]>>;
  setEvolutionProposals?: Dispatch<SetStateAction<EvolutionProposal[]>>;
  voiceStateRef: MutableRefObject<LiveVoiceState>;
  pendingHashWakeRef: MutableRefObject<boolean>;
  startLiveVoiceRef: MutableRefObject<(initialWakeTrailingText?: string) => Promise<void>>;
  stopLiveVoiceRef: MutableRefObject<(manual?: boolean) => void>;
}

export function useLocalAgentBridge({
  setUiNotice,
  setHuntThrottleLevel,
  pushProactiveAlert,
  setMemories,
  setSkills,
  setEpisodes,
  setChatThreads,
  setPolicy,
  setMcpServers,
  setEvolutionProposals,
  voiceStateRef,
  pendingHashWakeRef,
  startLiveVoiceRef,
  stopLiveVoiceRef,
}: UseLocalAgentBridgeParams) {
  const [agentUrl, setAgentUrl] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.agentUrl);
      if (saved && isSafeLocalAgentUrl(saved)) return saved;
    } catch {
      // Ignora
    }
    return 'http://127.0.0.1:8765';
  });

  const [agentToken, setAgentToken] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.agentToken) || '';
    } catch {
      return '';
    }
  });

  const [aiStudioAppUrl, setAiStudioAppUrl] = useState<string>(() => detectInitialAiStudioAppUrl());
  const [checkingAgent, setCheckingAgent] = useState(false);
  const [syncingAiStudioUrl, setSyncingAiStudioUrl] = useState(false);
  const [togglingWake, setTogglingWake] = useState(false);
  const [scanningDrives, setScanningDrives] = useState(false);
  const [agentStatus, setAgentStatus] = useState<LocalAgentStatus>({
    connected: false,
    url: agentUrl,
  });

  const [browserFolderHandle, setBrowserFolderHandle] =
    useState<FileSystemDirectoryHandle | null>(null);
  const [browserFolderEntries, setBrowserFolderEntries] = useState<BrowserFolderEntry[]>([]);

  const initialDrivesScannedRef = useRef<boolean>(false);
  const outdatedAgentWarnedRef = useRef<boolean>(false);
  const dadosLoadedForSessionRef = useRef<string | null>(null);
  const urlSyncedForSessionRef = useRef<string | null>(null);
  const lastHandledWakeIdRef = useRef('');
  const checkInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.agentUrl, agentUrl);
      localStorage.setItem(STORAGE_KEYS.agentToken, agentToken);
      if (isValidAiStudioAppUrl(aiStudioAppUrl)) {
        localStorage.setItem(STORAGE_KEYS.aiStudioUrl, aiStudioAppUrl.trim().split('#')[0]);
      }
    } catch {
      // Ignora
    }
  }, [agentUrl, agentToken, aiStudioAppUrl]);

  // Le hash de pareamento automatico (#jarvis_pair=...&jarvis_url=...&jarvis_wake=1) e limpa a URL
  useEffect(() => {
    const parseHash = () => {
      const hash = window.location.hash;
      if (!hash || hash.length < 2) return;
      const params = new URLSearchParams(hash.slice(1));
      const pairTok = params.get('jarvis_pair');
      const pairUrl = params.get('jarvis_url');
      const wakeFlag = params.get('jarvis_wake');

      if (!pairTok && !pairUrl && !wakeFlag) return;

      if (pairUrl && isSafeLocalAgentUrl(pairUrl)) {
        setAgentUrl(pairUrl.trim());
        try {
          localStorage.setItem(STORAGE_KEYS.agentUrl, pairUrl.trim());
        } catch {
          // Ignora
        }
      }
      if (pairTok && pairTok.trim().length >= 16) {
        setAgentToken(pairTok.trim());
        try {
          localStorage.setItem(STORAGE_KEYS.agentToken, pairTok.trim());
        } catch {
          // Ignora
        }
      }
      if (wakeFlag === '1') {
        pendingHashWakeRef.current = true;
      }
      if (pairTok && pairTok.trim().length >= 16) {
        setUiNotice(`Token recebido do launcher — validando conexão real em ${pairUrl || '127.0.0.1:8765'}...`);
      }
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    };

    parseHash();
    window.addEventListener('hashchange', parseHash);
    return () => window.removeEventListener('hashchange', parseHash);
  }, [pendingHashWakeRef, setUiNotice]);

  const handleTestAgentConnection = useCallback(
    async (silent = false) => {
      if (checkInFlightRef.current && silent) return;
      checkInFlightRef.current = true;
      if (!silent) {
        setCheckingAgent(true);
        setUiNotice(null);
      }
      try {
        let currentUrl = agentUrl;
        let activeToken = agentToken.trim();
        let pairedJustNow = false;
        const preferredCockpit = isValidAiStudioAppUrl(aiStudioAppUrl)
          ? aiStudioAppUrl.trim().split('#')[0]
          : undefined;

        if (!activeToken) {
          const claimed = await claimLocalAgentPair(currentUrl, preferredCockpit);
          if (claimed.ok && claimed.token) {
            activeToken = claimed.token;
            pairedJustNow = true;
            setAgentToken(activeToken);
            if (claimed.url && isSafeLocalAgentUrl(claimed.url) && claimed.url !== currentUrl) {
              currentUrl = claimed.url;
              setAgentUrl(currentUrl);
            }
            try {
              localStorage.setItem(STORAGE_KEYS.agentToken, activeToken);
              localStorage.setItem(STORAGE_KEYS.agentUrl, currentUrl);
            } catch {
              // Ignora
            }
          } else {
            const discovered = await discoverLocalAgentUrl(currentUrl);
            const resolvedDiscoveryUrl = discovered?.url || currentUrl;
            if (discovered?.url && isSafeLocalAgentUrl(discovered.url) && discovered.url !== currentUrl) {
              setAgentUrl(discovered.url);
            }
            const probeStatus = await checkLocalAgentStatus(resolvedDiscoveryUrl, '', false);
            const diagError =
              discovered?.health.status === 401
                ? 'Uma versão ANTIGA do agente ainda está travada na porta (até /health retornou HTTP 401). Baixe o ZIP v6.0.0 e execute Conectar-Jarvis.bat para encerrar o processo antigo.'
                : discovered?.health.ok
                  ? `Agente ativo em ${discovered.url} (v${discovered.health.version || '?'}), mas a janela de pareamento automático expirou (${claimed.error || 'sem token'}). Execute Conectar-Jarvis.bat ou cole o .jarvis-token.`
                  : 'Agente não detectado nas portas 8765..8770. Execute Conectar-Jarvis.bat no PC ou carregue chrome-extension v6.0.';
            setAgentStatus({
              ...probeStatus,
              connected: false,
              error: diagError,
            });
            return;
          }
        }

        let status = await checkLocalAgentStatus(currentUrl, activeToken, !silent);
        if (
          !status.connected &&
          status.error &&
          (status.error.toLowerCase().includes('token') ||
            status.error.toLowerCase().includes('cors') ||
            status.error.toLowerCase().includes('401'))
        ) {
          const reclaimed = await claimLocalAgentPair(status.url || currentUrl, preferredCockpit);
          if (reclaimed.ok && reclaimed.token && reclaimed.token !== activeToken) {
            activeToken = reclaimed.token;
            pairedJustNow = true;
            setAgentToken(activeToken);
            if (reclaimed.url && isSafeLocalAgentUrl(reclaimed.url)) {
              currentUrl = reclaimed.url;
              setAgentUrl(currentUrl);
            }
            try {
              localStorage.setItem(STORAGE_KEYS.agentToken, activeToken);
              localStorage.setItem(STORAGE_KEYS.agentUrl, currentUrl);
            } catch {
              // Ignora
            }
            status = await checkLocalAgentStatus(currentUrl, activeToken, !silent);
          }
        }

        if (status.connected && status.url && isSafeLocalAgentUrl(status.url) && status.url !== agentUrl) {
          setAgentUrl(status.url);
        }

        setAgentStatus(status);
        if (!status.connected) {
          dadosLoadedForSessionRef.current = null;
          urlSyncedForSessionRef.current = null;
        } else {
          const sessionKey = `${status.url}::${status.dirHash || 'local'}`;
          if (status.dadosSyncReady && dadosLoadedForSessionRef.current !== sessionKey) {
            dadosLoadedForSessionRef.current = sessionKey;
            void loadDadosFromLocalAgent(status.url, activeToken).then((loaded) => {
              if (!loaded.ok || !loaded.data) return;
              const d = loaded.data;
              if (Array.isArray(d.memories) && d.memories.length > 0) {
                setMemories((prev) => mergeById(prev, d.memories as CerebroMemory[]));
              }
              if (Array.isArray(d.skills) && d.skills.length > 0) {
                setSkills((prev) => mergeById(prev, d.skills as ValidatedSkill[]));
              }
              if (Array.isArray(d.episodes) && d.episodes.length > 0) {
                setEpisodes((prev) => mergeById(prev, d.episodes as ConversationEpisode[]));
              }
              if (Array.isArray(d.mcpServers) && d.mcpServers.length > 0 && setMcpServers) {
                setMcpServers((prev) => mergeById(prev, d.mcpServers as McpServerConfig[]));
              }
              if (
                Array.isArray(d.evolutionProposals) &&
                d.evolutionProposals.length > 0 &&
                setEvolutionProposals
              ) {
                setEvolutionProposals((prev) =>
                  mergeById(prev, d.evolutionProposals as EvolutionProposal[])
                );
              }
              if (Array.isArray(d.history) && d.history.length > 0) {
                setChatThreads((prev) => mergeById(prev, d.history as ChatThread[]).slice(0, 40));
              }
              if (d.permissions && typeof d.permissions === 'object') {
                setPolicy((prev) => ({
                  ...DEFAULT_PERMISSION_POLICY,
                  ...prev,
                  ...(d.permissions as Partial<PermissionPolicy>),
                }));
              }
            });
          }

          if (urlSyncedForSessionRef.current !== sessionKey) {
            urlSyncedForSessionRef.current = sessionKey;
            const liveRefUrl =
              typeof document !== 'undefined' && isValidAiStudioAppUrl(document.referrer)
                ? document.referrer.trim().split('#')[0]
                : '';
            const liveWinUrl =
              typeof window !== 'undefined' && isValidAiStudioAppUrl(window.location.href)
                ? window.location.href.trim().split('#')[0]
                : '';
            const bestCockpitUrl =
              (liveRefUrl.includes('aistudio.google.com/apps/') ? liveRefUrl : '') ||
              (liveWinUrl && !liveWinUrl.includes('127.0.0.1') && !liveWinUrl.includes('localhost')
                ? liveWinUrl
                : '') ||
              (isValidAiStudioAppUrl(aiStudioAppUrl) ? aiStudioAppUrl.trim().split('#')[0] : '') ||
              liveWinUrl ||
              preferredCockpit;
            if (bestCockpitUrl && isValidAiStudioAppUrl(bestCockpitUrl)) {
              if (bestCockpitUrl !== aiStudioAppUrl) {
                setAiStudioAppUrl(bestCockpitUrl);
              }
              void syncLocalAgentAppUrl(status.url, activeToken, bestCockpitUrl);
            }
          }
        }

        if (status.connected && pairedJustNow) {
          setUiNotice(
            `Agente Local conectado e pareado automaticamente em ${status.url}${status.viaExtension ? ' (via Extensão Chrome MV3)' : ''}!`
          );
        }
        if (
          status.connected &&
          status.lastWakeEventId &&
          status.lastWakeEventId !== lastHandledWakeIdRef.current
        ) {
          lastHandledWakeIdRef.current = status.lastWakeEventId;
          const wakeAgeMs = status.lastWakeAt ? Date.now() - status.lastWakeAt : Infinity;
          if (wakeAgeMs < 15_000) {
            if (status.lastWakePhrase?.toLowerCase() === 'jarvis pausa') {
              if (voiceStateRef.current !== 'disconnected' && voiceStateRef.current !== 'standby_wake') {
                stopLiveVoiceRef.current(false);
              }
            } else if (
              voiceStateRef.current === 'disconnected' ||
              voiceStateRef.current === 'standby_wake'
            ) {
              void startLiveVoiceRef.current();
            }
          }
        }
      } finally {
        checkInFlightRef.current = false;
        if (!silent) setCheckingAgent(false);
      }
    },
    [
      agentToken,
      agentUrl,
      aiStudioAppUrl,
      setChatThreads,
      setEpisodes,
      setEvolutionProposals,
      setMcpServers,
      setMemories,
      setPolicy,
      setSkills,
      setUiNotice,
      startLiveVoiceRef,
      stopLiveVoiceRef,
      voiceStateRef,
    ]
  );

  // Auto-conexao, auto-pareamento via /pair/claim, reconexao adaptativa e escuta Windows
  useEffect(() => {
    void handleTestAgentConnection(true);

    const onFocusOrOnline = () => {
      void handleTestAgentConnection(true);
    };
    window.addEventListener('focus', onFocusOrOnline);
    window.addEventListener('online', onFocusOrOnline);

    const intervalMs = agentStatus.connected ? 3500 : 2500;
    const timer = setInterval(() => {
      void handleTestAgentConnection(true);
    }, intervalMs);

    return () => {
      window.removeEventListener('focus', onFocusOrOnline);
      window.removeEventListener('online', onFocusOrOnline);
      clearInterval(timer);
    };
  }, [agentToken, agentUrl, agentStatus.connected, handleTestAgentConnection]);

  const handleToggleWindowsWake = async (enabled: boolean) => {
    setTogglingWake(true);
    setUiNotice(null);
    try {
      await setLocalAgentWakeControl(agentUrl, agentToken, {
        enabled,
        cockpitUrl: isValidAiStudioAppUrl(aiStudioAppUrl) ? aiStudioAppUrl.trim().split('#')[0] : undefined,
      });
      await handleTestAgentConnection(true);
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Falha ao alternar microfone nativo Windows.');
    } finally {
      setTogglingWake(false);
    }
  };

  const handleSyncAiStudioAppUrl = async () => {
    if (!isValidAiStudioAppUrl(aiStudioAppUrl)) {
      setUiNotice(
        'Informe uma URL válida do app no AI Studio (https://aistudio.google.com/apps/... ou https://*.run.app).'
      );
      return;
    }
    const clean = aiStudioAppUrl.trim().split('#')[0];
    setAiStudioAppUrl(clean);
    setSyncingAiStudioUrl(true);
    try {
      const res = await syncLocalAgentAppUrl(agentUrl, agentToken, clean);
      if (res.ok) {
        setUiNotice(
          res.shortcutUpdated
            ? 'URL salva e atalho "Jarvis Central" atualizado na Área de Trabalho!'
            : 'URL do app sincronizada no agente local!'
        );
      } else {
        setUiNotice(res.error || 'Não foi possível salvar a URL no agente local.');
      }
    } finally {
      setSyncingAiStudioUrl(false);
    }
  };

  const handlePickBrowserFolder = async () => {
    setUiNotice(null);
    const picker = (
      window as unknown as { showDirectoryPicker?: () => Promise<FileSystemDirectoryHandle> }
    ).showDirectoryPicker;
    if (!picker) {
      setUiNotice(
        'Seu navegador atual não suporta seleção direta de pasta. Use Chrome/Edge ou conecte o Agente Local.'
      );
      return;
    }
    try {
      const handle = await picker();
      setBrowserFolderHandle(handle);
      const entries = await readDirectoryEntries(handle);
      setBrowserFolderEntries(entries);
    } catch {
      // Cancelado pelo usuario
    }
  };

  const handleScanDrives = useCallback(
    async (silent = false) => {
      if (!agentStatus.connected) return;
      if (!silent) setScanningDrives(true);
      try {
        const res = await scanLocalDrives(agentUrl, agentToken);
        setAgentStatus((prev) => ({
          ...prev,
          drives: res.drives,
        }));
        const driveSummary = res.drives
          .map((d) => `${d.rootPath} (${d.freeGb}/${d.totalGb} GB livres)`)
          .join(' · ');
        if (!silent && driveSummary) {
          pushProactiveAlert(`Unidades detectadas: ${driveSummary}`);
        }
      } catch (err) {
        if (!silent) {
          setUiNotice(err instanceof Error ? err.message : 'Erro ao ler discos locais.');
        }
      } finally {
        if (!silent) setScanningDrives(false);
      }
    },
    [agentStatus.connected, agentToken, agentUrl, pushProactiveAlert, setUiNotice]
  );

  // Verifica versao do agente (v6.0.0), varre discos 1x ao conectar e ajusta caca 24h pela RAM (8 GB Guard)
  useEffect(() => {
    if (!agentStatus.connected) {
      initialDrivesScannedRef.current = false;
      setHuntThrottleLevel('normal');
      return;
    }

    if (agentStatus.hardwareTier === 'red') {
      setHuntThrottleLevel('paused');
    } else if (agentStatus.hardwareTier === 'yellow') {
      setHuntThrottleLevel('reduced');
    } else {
      setHuntThrottleLevel('normal');
    }

    if (isVersionBelow(agentStatus.version, '6.0.0') && !outdatedAgentWarnedRef.current) {
      outdatedAgentWarnedRef.current = true;
      setUiNotice(
        `Seu Agente PC está na v${agentStatus.version || 'antiga'}. Baixe o ZIP v6.0.0 em "Agente PC" para ativar fallback de portas 8765..8770, relay da Extensão Chrome MV3 e sync na pasta dados/.`
      );
    }

    if (!initialDrivesScannedRef.current) {
      initialDrivesScannedRef.current = true;
      if (!agentStatus.drives || agentStatus.drives.length === 0) {
        void handleScanDrives(true);
      }
    }
  }, [
    agentStatus.connected,
    agentStatus.version,
    agentStatus.hardwareTier,
    agentStatus.drives,
    handleScanDrives,
    setHuntThrottleLevel,
    setUiNotice,
  ]);

  return {
    agentUrl,
    setAgentUrl,
    agentToken,
    setAgentToken,
    aiStudioAppUrl,
    setAiStudioAppUrl,
    checkingAgent,
    syncingAiStudioUrl,
    togglingWake,
    scanningDrives,
    agentStatus,
    setAgentStatus,
    browserFolderHandle,
    browserFolderEntries,
    setBrowserFolderEntries,
    handleTestAgentConnection,
    handleToggleWindowsWake,
    handleSyncAiStudioAppUrl,
    handlePickBrowserFolder,
    handleScanDrives,
  };
}
