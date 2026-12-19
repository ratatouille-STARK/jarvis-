import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertTriangle,
  Bell,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  EyeOff,
  Film,
  FolderOpen,
  MessageSquare,
  Newspaper,
  Pause,
  Phone,
  PhoneOff,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Shield,
  ShieldCheck,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { ApprovalQueuePanel } from './components/ApprovalQueuePanel';
import { CerebroView } from './components/CerebroView';
import { ChatModuleView } from './components/ChatModuleView';
import { CopyableBlockCard, InlineCopyButton } from './components/CopyableBlockCard';
import { JarvisOrb3D } from './components/JarvisOrb3D';
import { LocalAgentView } from './components/LocalAgentView';
import { ModulesView } from './components/ModulesView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallButton';
import { PermissionsAuditView } from './components/PermissionsAuditView';
import { StudioPreviewModal } from './components/StudioPreviewModal';
import { useCerebroActions } from './hooks/useCerebroActions';
import { useLiveVoiceSession } from './hooks/useLiveVoiceSession';
import { useLocalAgentBridge } from './hooks/useLocalAgentBridge';
import { useMissionAndGhostPilot } from './hooks/useMissionAndGhostPilot';
import { downloadLocalAgentZip } from './lib/agentPackage';
import {
  COGNITIVE_MODE_LABEL,
  DEFAULT_PERMISSION_POLICY,
  INITIAL_MESSAGE,
  QUICK_PROMPTS,
  STORAGE_KEYS,
  VOICE_STATE_LABEL,
  computeShouldAutoExecute,
  isSafeHttpUrl,
  parseInlineCopyBlocks,
  type ActiveTab,
} from './lib/appHelpers';
import {
  appendAuditLog,
  createReminder,
  deleteReminder,
  ensureUserProfile,
  loadAuditLogs,
  loadBackgroundJobsFirestore,
  loadCerebroMemories,
  loadEpisodes,
  loadEvolutionProposals,
  loadEvolutionSectors,
  loadMcpServers,
  loadModelRankings,
  loadReminders,
  loadScheduledTasks,
  loadSkills,
  loadWorkspaces,
  retrieveRelevantRecall,
  saveCerebroMemory,
  saveModelRanking,
  updateReminderStatus,
  upsertBackgroundJobFirestore,
  upsertConversationEpisode,
} from './lib/cerebroStore';
import { auth } from './lib/firebase';
import {
  executeFileActionInBrowserFolder,
  executeRemoteMcpToolClient,
  executeViaLocalAgent,
  loadAutoBackupFromLocalAgent,
  loadDadosFromLocalAgent,
  readDirectoryEntries,
  saveAutoBackupToLocalAgent,
  scanLocalDrives,
  syncDadosToLocalAgent,
} from './lib/localBridge';
import { mergeById, vaultLoadBundle, vaultSaveBundle } from './lib/localVault';
import type {
  AlternativeRouteProposal,
  AuditEntry,
  AutonomousMission,
  BackgroundJob,
  CerebroMemory,
  ChatMessage,
  ChatThread,
  CloudWorkerStatus,
  CognitiveMode,
  ConversationEpisode,
  CopyableBlock,
  CrossReviewReport,
  CustomEvolutionSector,
  EvolutionProposal,
  HuntThrottleLevel,
  JarvisReminder,
  LiveVoiceState,
  McpServerConfig,
  ModelCategoryRanking,
  ModelSwitchProposal,
  OpenRoutingPriority,
  PermissionPolicy,
  PersonalityMode,
  PreferredOpenFamily,
  ProjectWorkspace,
  ProposedAction,
  ScheduledTask,
  ShoppingDealOption,
  SpecialistDomain,
  StudioDeliverable,
  VadSensitivity,
  ValidatedSkill,
  VisualTheme,
  VoiceListenPolicy,
} from './types/jarvis';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('command');
  const [leftDrawerOpen, setLeftDrawerOpen] = useState(false);
  const [rightDrawerOpen, setRightDrawerOpen] = useState(false);

  const [chatThreads, setChatThreads] = useState<ChatThread[]>(() => {
    try {
      const rawThreads = localStorage.getItem(STORAGE_KEYS.chatThreads);
      if (rawThreads) {
        const parsed = JSON.parse(rawThreads) as ChatThread[];
        if (Array.isArray(parsed) && parsed.length > 0) {
          return parsed.slice(0, 40);
        }
      }
      const rawMsgs = localStorage.getItem(STORAGE_KEYS.recentMessages);
      if (rawMsgs) {
        const parsedMsgs = JSON.parse(rawMsgs) as ChatMessage[];
        if (Array.isArray(parsedMsgs) && parsedMsgs.length > 0) {
          const now = new Date().toISOString();
          const firstUser = parsedMsgs.find((m) => m.role === 'user');
          return [
            {
              id: 'thread_default',
              title: firstUser ? firstUser.text.slice(0, 48) : 'Conversa Principal',
              messages: parsedMsgs.slice(-60),
              createdAt: now,
              updatedAt: now,
            },
          ];
        }
      }
    } catch {
      // Ignora erro de leitura local
    }
    const now = new Date().toISOString();
    return [
      {
        id: 'thread_default',
        title: 'Conversa Principal',
        messages: [INITIAL_MESSAGE],
        createdAt: now,
        updatedAt: now,
      },
    ];
  });

  const [activeThreadId, setActiveThreadId] = useState<string>(
    () => chatThreads[0]?.id || 'thread_default'
  );
  const [messages, setMessages] = useState<ChatMessage[]>(
    () => chatThreads[0]?.messages || [INITIAL_MESSAGE]
  );
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [uiNotice, setUiNotice] = useState<string | null>(null);
  const [authDomainNotice, setAuthDomainNotice] = useState<{
    hostname: string;
    message: string;
  } | null>(null);
  const [proposedActions, setProposedActions] = useState<ProposedAction[]>([]);
  const [missions, setMissions] = useState<AutonomousMission[]>([]);
  const [executingId, setExecutingId] = useState<string | null>(null);
  const [activeMcpIds, setActiveMcpIds] = useState<string[]>([]);
  const [geminiConfigNotice, setGeminiConfigNotice] = useState<string | null>(null);
  const [geminiBannerDismissed, setGeminiBannerDismissed] = useState(false);
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);
  const [dockCollapsed, setDockCollapsed] = useState(false);

  const [pendingModelSwitch, setPendingModelSwitch] = useState<ModelSwitchProposal | null>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.pendingSwitch);
      return raw ? (JSON.parse(raw) as ModelSwitchProposal) : null;
    } catch {
      return null;
    }
  });
  const [pendingAlternativeRoute, setPendingAlternativeRoute] =
    useState<AlternativeRouteProposal | null>(null);
  const [activeStudioDeliverable, setActiveStudioDeliverable] =
    useState<StudioDeliverable | null>(null);
  const [evolutionProposals, setEvolutionProposals] = useState<EvolutionProposal[]>([]);
  const [evolutionSectors, setEvolutionSectors] = useState<CustomEvolutionSector[]>([]);
  const [liveScreenMonitor, setLiveScreenMonitor] = useState(false);
  const [backgroundJobs, setBackgroundJobs] = useState<BackgroundJob[]>([]);
  const [modelRankings, setModelRankings] = useState<ModelCategoryRanking[]>([]);
  const [reminders, setReminders] = useState<JarvisReminder[]>([]);
  const [scheduledTasks, setScheduledTasks] = useState<ScheduledTask[]>([]);
  const [cloudWorkerStatus, setCloudWorkerStatus] = useState<CloudWorkerStatus | null>(null);
  const [huntThrottleLevel, setHuntThrottleLevel] = useState<HuntThrottleLevel>('normal');
  const [dailyBriefingEnabled, setDailyBriefingEnabled] = useState<boolean>(true);
  const [ghostPilotMaxSteps, setGhostPilotMaxSteps] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEYS.ghostPilotMaxSteps));
      if (Number.isFinite(saved) && saved >= 1 && saved <= 15) return Math.round(saved);
    } catch {
      // Ignora
    }
    return 5;
  });
  const [disabledModules, setDisabledModules] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.disabledModules);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [policy, setPolicy] = useState<PermissionPolicy>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.permissionPolicy);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PermissionPolicy>;
        return { ...DEFAULT_PERMISSION_POLICY, ...parsed };
      }
    } catch {
      // Ignora erro de leitura
    }
    return DEFAULT_PERMISSION_POLICY;
  });
  const policyRef = useRef<PermissionPolicy>(policy);

  // Auth, Workspaces & Cerebro v6
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [memories, setMemories] = useState<CerebroMemory[]>([]);
  const [episodes, setEpisodes] = useState<ConversationEpisode[]>([]);
  const [skills, setSkills] = useState<ValidatedSkill[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);
  const [workspaces, setWorkspaces] = useState<ProjectWorkspace[]>([]);
  const [defaultWorkspaceId, setDefaultWorkspaceId] = useState<string>('global');
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_KEYS.activeWorkspaceId) || 'global';
    } catch {
      return 'global';
    }
  });
  const [personalityMode, setPersonalityMode] = useState<PersonalityMode>('stark_witty');
  const [voiceName, setVoiceName] = useState('Charon');
  const [vadSensitivity, setVadSensitivity] = useState<VadSensitivity>('natural');
  const [cognitiveMode, setCognitiveMode] = useState<CognitiveMode>('balanced');
  const [visualTheme, setVisualTheme] = useState<VisualTheme>('jarvis');
  const [defaultMissionCycles, setDefaultMissionCycles] = useState<number>(3);
  const [crossReviewEnabled, setCrossReviewEnabled] = useState<boolean>(true);
  const [autoEvolutionEnabled, setAutoEvolutionEnabled] = useState<boolean>(true);
  const [openRoutingPriority, setOpenRoutingPriority] = useState<OpenRoutingPriority>(() => {
    try {
      const saved = localStorage.getItem('jarvis_open_routing_priority');
      if (
        saved === 'gemini_first' ||
        saved === 'open_ceiling_first' ||
        saved === 'auto_domain'
      ) {
        return saved;
      }
    } catch {
      // Ignore storage errors
    }
    return 'open_ceiling_first';
  });
  const [preferredOpenFamily, setPreferredOpenFamily] = useState<PreferredOpenFamily>(() => {
    try {
      const saved = localStorage.getItem('jarvis_preferred_open_family');
      if (
        saved === 'auto' ||
        saved === 'kimi' ||
        saved === 'qwen' ||
        saved === 'deepseek' ||
        saved === 'llama' ||
        saved === 'gpt_oss'
      ) {
        return saved;
      }
    } catch {
      // Ignore storage errors
    }
    return 'auto';
  });
  const [quotaPanelOpen, setQuotaPanelOpen] = useState(false);

  const lastActivityAtRef = useRef<number>(Date.now());
  const jobStreamsRef = useRef<Map<string, EventSource>>(new Map());
  const idleProbeCooldownRef = useRef<number>(0);
  const vaultHydratedRef = useRef<boolean>(false);
  const [vaultHydrated, setVaultHydrated] = useState(false);
  const [firestoreHydratedKey, setFirestoreHydratedKey] = useState<string | null>(null);
  const [autoBackupCheckSettledKey, setAutoBackupCheckSettledKey] = useState<string | null>(null);
  const autoBackupCheckedKeyRef = useRef<string | null>(null);
  const memoriesCountRef = useRef<number>(0);
  const skillsCountRef = useRef<number>(0);
  const userUidRef = useRef<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const sessionEpisodeIdRef = useRef<string>(
    `ep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  );
  const sessionEpisodeIsNewRef = useRef(true);
  const episodeSaveInFlightRef = useRef(false);
  const lastArchivedCountRef = useRef(0);
  const lastSentLiveContextKeyRef = useRef('');
  const contextUpdateTimerRef = useRef<number | null>(null);
  const flushPersistenceRef = useRef<(overrideMemories?: CerebroMemory[]) => void>(() => {});
  const localVaultMemoriesRef = useRef<CerebroMemory[]>([]);
  const syncedLocalMemKeysRef = useRef<Set<string>>(new Set());

  // Shared cross-hook bridge refs
  const wsRef = useRef<WebSocket | null>(null);
  const pendingHashWakeRef = useRef(false);
  const voiceStateBridgeRef = useRef<LiveVoiceState>('disconnected');
  const startLiveVoiceRef = useRef<(initialWakeTrailingText?: string) => Promise<void>>(
    async () => {}
  );
  const stopLiveVoiceRef = useRef<(manual?: boolean) => void>(() => {});
  const handleApproveActionRef = useRef<
    (action: ProposedAction) => Promise<{ ok: boolean; output: string }>
  >(async () => ({ ok: false, output: '' }));
  const executeEvolutionDecisionRef = useRef<
    (decision: { mode: 'approve' | 'reject'; proposalIds: string[]; applyAll: boolean }) => Promise<{
      ok: boolean;
      error?: string;
      integratedTitles?: string[];
      rejectedTitles?: string[];
      remainingPendingCount?: number;
      localAgentSaved?: boolean;
    }>
  >(async () => ({ ok: false, error: 'Não inicializado.' }));
  const handleVoiceOrTextConfirmationRef = useRef<() => Promise<boolean>>(async () => false);
  const handleAddMemoryRef = useRef<
    (inputMem: {
      category: CerebroMemory['category'];
      title: string;
      content: string;
      aliases?: string;
      sourceUrl?: string;
      workspaceId?: string;
    }) => Promise<CerebroMemory | void>
  >(async () => {});
  const handleApproveEvolutionRef = useRef<
    (proposal: EvolutionProposal) => Promise<{
      createdMcpServer?: McpServerConfig;
      createdSkill?: ValidatedSkill;
      createdMemory?: CerebroMemory;
    } | void>
  >(async () => {});
  const handleImportBackupRef = useRef<
    (
      rawJson: unknown,
      options?: { mergeOnly?: boolean }
    ) => Promise<{
      ok: boolean;
      message: string;
      restoredCounts?: {
        memories: number;
        episodes: number;
        skills: number;
        workspaces: number;
        mcpServers: number;
      };
    }>
  >(async () => ({ ok: false, message: 'Não inicializado.' }));

  memoriesCountRef.current = memories.length;
  skillsCountRef.current = skills.length;

  const activeMcpTools = useMemo(
    () =>
      mcpServers
        .filter((s) => s.enabled && (s.discoveredTools?.length ?? 0) > 0)
        .map((s) => ({
          id: s.id,
          name: s.name,
          transport: s.transport,
          endpointOrCommand: s.endpointOrCommand,
          args: s.args,
          tools: (s.discoveredTools || []).map((t) => ({
            name: t.name,
            description: t.description,
          })),
        })),
    [mcpServers]
  );

  const memoriesSummary = useMemo(() => {
    const scoped = memories.filter(
      (m) => (m.workspaceId || 'global') === 'global' || m.workspaceId === activeWorkspaceId
    );
    if (scoped.length === 0) return '';
    return scoped
      .slice(0, 40)
      .map(
        (m) =>
          `- [${m.category}${m.workspaceId && m.workspaceId !== 'global' ? ` · ${m.workspaceId}` : ''}] ${m.title}: ${m.content.slice(0, 220)}${m.sourceUrl ? ` (Fonte: ${m.sourceUrl})` : ''}`
      )
      .join('\n');
  }, [memories, activeWorkspaceId]);

  const skillsSummaryFallback = useMemo(() => {
    const scoped = skills.filter(
      (sk) => (sk.workspaceId || 'global') === 'global' || sk.workspaceId === activeWorkspaceId
    );
    if (scoped.length === 0) return '';
    return scoped
      .slice(0, 3)
      .map(
        (sk) =>
          `- [${sk.domain}] ${sk.title} (${sk.usageCount}x): ${sk.summary}\nTrecho validado:\n${sk.validatedScript.slice(0, 800)}`
      )
      .join('\n\n');
  }, [skills, activeWorkspaceId]);

  const pendingEvolutionsList = useMemo(
    () =>
      evolutionProposals
        .filter((e) => e.status === 'pending')
        .map((e) => ({
          id: e.id,
          title: e.title,
          category: e.category,
          sector: e.sector,
          repoFullName: e.repoFullName,
          whatItDoes: e.whatItDoes,
          howItImprovesJarvis: e.howItImprovesJarvis,
          ramEstimateMb: e.ramEstimateMb,
          realRisks: e.realRisks,
          installMethod: e.installMethod,
        })),
    [evolutionProposals]
  );

  const pendingEvolutionsSummary = useMemo(() => {
    const pendingEvos = evolutionProposals.filter((e) => e.status === 'pending');
    if (pendingEvos.length === 0) return '';
    return pendingEvos
      .map(
        (e) =>
          `- [ID: ${e.id}] [${e.sector || e.category}] ${e.title} (${e.repoFullName}, ~${e.ramEstimateMb} MB RAM, método: ${e.installMethod}): ${e.whatItDoes}. Melhoria: ${e.howItImprovesJarvis}. Riscos: ${e.realRisks}`
      )
      .join('\n');
  }, [evolutionProposals]);

  const pendingActionsSummary = useMemo(() => {
    const pendingActs = proposedActions.filter((a) => a.status === 'pending' && !a.autoExecute);
    if (pendingActs.length === 0) return '';
    return pendingActs
      .slice(0, 5)
      .map((a) => `- [${a.category}] ${a.title}: ${a.summary}`)
      .join('\n');
  }, [proposedActions]);

  const latestContextRef = useRef({
    personalityMode,
    cognitiveMode,
    openRoutingPriority,
    preferredOpenFamily,
    crossReviewEnabled,
    modelRankings,
    vadSensitivity,
    voiceName,
    defaultMissionCycles,
    agentConnected: false,
    browserFolderName: null as string | null,
    systemTelemetry: null as Record<string, unknown> | null,
    memoriesSummary,
    skillsSummary: skillsSummaryFallback,
    pendingEvolutionsSummary,
    pendingEvolutionsList,
    pendingActionsSummary,
    activeMcpTools,
    activeTab: 'command' as string,
    recentDialogue: [] as Array<{ role: 'user' | 'model'; text: string }>,
    userUid: user?.uid ?? null,
  });

  const pushProactiveAlert = useCallback((noticeText: string, chatText?: string) => {
    setUiNotice(noticeText);
    if (chatText) {
      setMessages((prev) => [
        ...prev,
        {
          id: `msg_${Date.now()}_alert`,
          role: 'model',
          text: chatText,
          timestamp: new Date().toISOString(),
        },
      ]);
    }
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({
          type: 'proactive_alert',
          text: `[SISTEMA] ${chatText || noticeText}`,
        })
      );
    }
  }, []);

  const getAuthHeaders = useCallback(async (extra: Record<string, string> = {}) => {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...extra,
    };
    try {
      const currentUser = auth.currentUser;
      if (currentUser) {
        const token = await currentUser.getIdToken();
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
      }
    } catch {
      // Sem token Firebase ativo
    }
    return headers;
  }, []);

  const fetchCloudWorkerStatus = useCallback(async () => {
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/jarvis/scheduler/status', {
        method: 'GET',
        headers,
      });
      const data = (await res.json()) as { ok?: boolean; status?: CloudWorkerStatus };
      if (data.status) {
        setCloudWorkerStatus(data.status);
      }
    } catch {
      // Falha de rede temporária
    }
  }, [getAuthHeaders]);

  const recordAudit = useCallback(
    async (entry: Omit<AuditEntry, 'id' | 'timestamp'>) => {
      const full: AuditEntry = {
        id: `aud_${Date.now()}`,
        timestamp: new Date().toISOString(),
        ...entry,
      };
      setAuditLog((prev) => [full, ...prev]);
      if (user && user.emailVerified) {
        try {
          await appendAuditLog(user.uid, entry);
        } catch {
          // Silencioso
        }
      }
    },
    [user]
  );

  const persistModelTelemetry = useCallback(
    async (telemetry: {
      domain: SpecialistDomain;
      modelId?: string;
      providerId?: string;
      providerLabel?: string;
      latencyMs?: number;
      succeeded?: boolean;
    }) => {
      const cleanModelId = String(telemetry.modelId || '').trim();
      const cleanProviderId = String(telemetry.providerId || '').trim();
      if (!cleanModelId || !cleanProviderId) return;

      const normalizedTelemetry = {
        domain: telemetry.domain || 'quick_general',
        modelId: cleanModelId,
        providerId: cleanProviderId,
        providerLabel: String(telemetry.providerLabel || '').trim() || cleanProviderId,
        latencyMs: typeof telemetry.latencyMs === 'number' ? telemetry.latencyMs : 500,
        succeeded: Boolean(telemetry.succeeded),
      };

      const currentUid = latestContextRef.current.userUid;
      const existing = modelRankings.find(
        (r) => r.domain === normalizedTelemetry.domain && r.modelId === normalizedTelemetry.modelId
      );
      if (currentUid) {
        try {
          const saved = await saveModelRanking(currentUid, normalizedTelemetry, existing);
          setModelRankings((prev) => {
            const without = prev.filter((r) => r.id !== saved.id);
            return [saved, ...without].sort((a, b) => b.score - a.score);
          });
        } catch {
          // Silencioso
        }
      }
    },
    [modelRankings]
  );

  const persistReminderRecord = useCallback(
    async (inputRem: {
      title: string;
      details?: string;
      targetTimeIso: string;
      notifyAtIso?: string;
    }) => {
      const currentUid = latestContextRef.current.userUid;
      if (currentUid) {
        try {
          const saved = await createReminder(currentUid, inputRem);
          setReminders((prev) => [saved, ...prev]);
          return saved;
        } catch {
          // Fallback local abaixo
        }
      }
      const now = new Date().toISOString();
      const targetMs = Date.parse(inputRem.targetTimeIso) || Date.now() + 3 * 60 * 60 * 1000;
      const notifyMs = Math.max(Date.now() + 15_000, targetMs - 2 * 60 * 60 * 1000);
      const localRem: JarvisReminder = {
        id: `local_rem_${Date.now()}`,
        title: inputRem.title,
        details: inputRem.details || inputRem.title,
        targetTimeIso: new Date(targetMs).toISOString(),
        notifyAtIso: inputRem.notifyAtIso || new Date(notifyMs).toISOString(),
        status: 'scheduled',
        createdAt: now,
        updatedAt: now,
      };
      setReminders((prev) => [localRem, ...prev]);
      return localRem;
    },
    []
  );

  const localAgent = useLocalAgentBridge({
    setUiNotice,
    setHuntThrottleLevel,
    pushProactiveAlert,
    voiceStateRef: voiceStateBridgeRef,
    pendingHashWakeRef,
    startLiveVoiceRef,
    stopLiveVoiceRef,
  });

  const {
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
  } = localAgent;

  const cerebroActions = useCerebroActions({
    user,
    authReady,
    userUidRef,
    latestContextRef,
    agentConnected: agentStatus.connected,
    agentUrl,
    agentToken,
    activeWorkspaceId,
    setActiveWorkspaceId,
    defaultWorkspaceId,
    setDefaultWorkspaceId,
    workspaces,
    setWorkspaces,
    memories,
    setMemories,
    episodes,
    setEpisodes,
    skills,
    setSkills,
    mcpServers,
    setMcpServers,
    evolutionProposals,
    setEvolutionProposals,
    evolutionSectors,
    setEvolutionSectors,
    scheduledTasks,
    setScheduledTasks,
    chatThreads,
    setChatThreads,
    policy,
    setPolicy,
    setMessages,
    setUiNotice,
    setAuthDomainNotice,
    setLeftDrawerOpen,
    setCloudWorkerStatus,
    getAuthHeaders,
    fetchCloudWorkerStatus,
    pushProactiveAlert,
    recordAudit,
    personalityMode,
    setPersonalityMode,
    voiceName,
    setVoiceName,
    vadSensitivity,
    setVadSensitivity,
    cognitiveMode,
    setCognitiveMode,
    visualTheme,
    setVisualTheme,
    defaultMissionCycles,
    setDefaultMissionCycles,
    ghostPilotMaxSteps,
    setGhostPilotMaxSteps,
    disabledModules,
    setDisabledModules,
    openRoutingPriority,
    setOpenRoutingPriority,
    preferredOpenFamily,
    setPreferredOpenFamily,
    crossReviewEnabled,
    setCrossReviewEnabled,
    autoEvolutionEnabled,
    setAutoEvolutionEnabled,
    dailyBriefingEnabled,
    setDailyBriefingEnabled,
    huntThrottleLevel,
    onMemorySaved: (latestMemories) => {
      flushPersistenceRef.current(latestMemories);
    },
  });

  const {
    cloudProviders,
    refreshingProviders,
    savingProfile,
    briefingLoading,
    fetchCloudProviders,
    handleSignInGoogle,
    handleSignOut,
    handleUpdateSettings,
    handleAddMemory,
    handleSelectWorkspace,
    handleCreateWorkspace,
    handleDeleteWorkspace,
    handleCreateScheduledTask,
    handleToggleScheduledTask,
    handleDeleteScheduledTask,
    handleRunSchedulerTickNow,
    handleCreateEvolutionSector,
    handleApproveEvolutionSector,
    handleRejectEvolutionSector,
    handleToggleModuleEnabled,
    handleDeleteMemory,
    handleDeleteEpisode,
    handleDeleteSkill,
    handleAddMcpServer,
    handleUpdateDiscoveredTools,
    handleToggleMcpEnabled,
    handleDeleteMcpServer,
    handleFetchDailyBriefing,
    handleRunGitHubEvolutionScan,
    handleApproveEvolution,
    handleRejectEvolution,
    handleExportBackup,
    handleImportBackup,
  } = cerebroActions;

  handleAddMemoryRef.current = handleAddMemory;
  handleApproveEvolutionRef.current = handleApproveEvolution;
  handleImportBackupRef.current = handleImportBackup;

  const liveVoice = useLiveVoiceSession({
    agentConnected: agentStatus.connected,
    wakeListenerActive: agentStatus.wakeListenerActive,
    defaultMissionCycles,
    messages,
    memories,
    episodes,
    skills,
    evolutionProposals,
    wsRef,
    pendingHashWakeRef,
    latestContextRef,
    policyRef,
    lastActivityAtRef,
    handleApproveActionRef,
    executeEvolutionDecisionRef,
    handleVoiceOrTextConfirmationRef,
    handleAddMemoryRef,
    persistReminderRecord,
    setUiNotice,
    setMessages,
    setBackgroundJobs,
    setActiveStudioDeliverable,
    setLeftDrawerOpen,
    setRightDrawerOpen,
    setProposedActions,
    setMissions,
    setLiveScreenMonitor,
  });

  const {
    voiceListenPolicy,
    setVoiceListenPolicy,
    voiceState,
    isHoldPaused,
    needsMicGesture,
    liveInputSubtitle,
    setLiveInputSubtitle,
    liveOutputSubtitle,
    setLiveOutputSubtitle,
    inputLevelRef,
    outputLevelRef,
    manualVoiceStopRef,
    startLiveVoice,
    stopLiveVoice,
    toggleHoldPause,
    handleVoiceButtonAction,
  } = liveVoice;

  voiceStateBridgeRef.current = voiceState;
  startLiveVoiceRef.current = startLiveVoice;
  stopLiveVoiceRef.current = stopLiveVoice;

  useEffect(() => {
    const recentDialogue = messages
      .filter((m) => m.id !== 'msg_welcome' && m.text.trim().length > 0)
      .slice(-15)
      .map((m) => ({ role: m.role, text: m.text }));

    latestContextRef.current = {
      personalityMode,
      cognitiveMode,
      openRoutingPriority,
      preferredOpenFamily,
      crossReviewEnabled,
      modelRankings,
      vadSensitivity,
      voiceName,
      defaultMissionCycles,
      agentConnected: agentStatus.connected,
      browserFolderName: browserFolderHandle?.name ?? null,
      systemTelemetry: agentStatus.connected
        ? {
            hostname: agentStatus.hostname,
            platform: agentStatus.platform,
            cpuCores: agentStatus.cpuCores,
            cpuLoadPct: agentStatus.cpuLoadPct,
            ramFreeGb: agentStatus.ramFreeGb,
            ramTotalGb: agentStatus.ramTotalGb,
            diskFreeGb: agentStatus.diskFreeGb,
            gpuName: agentStatus.gpuName,
            hardwareTier: agentStatus.hardwareTier,
            blenderInstalled: agentStatus.blenderInstalled,
            ffmpegInstalled: agentStatus.ffmpegInstalled,
            pythonInstalled: agentStatus.pythonInstalled,
            gitInstalled: agentStatus.gitInstalled,
            drives: agentStatus.drives,
          }
        : null,
      memoriesSummary,
      skillsSummary: skillsSummaryFallback,
      pendingEvolutionsSummary,
      pendingEvolutionsList,
      pendingActionsSummary,
      activeMcpTools,
      activeTab,
      recentDialogue,
      userUid: user?.uid ?? null,
    };

    const semanticContextKey = JSON.stringify({
      personalityMode,
      cognitiveMode,
      openRoutingPriority,
      preferredOpenFamily,
      crossReviewEnabled,
      modelRankings,
      vadSensitivity,
      voiceName,
      defaultMissionCycles,
      agentConnected: agentStatus.connected,
      hostname: agentStatus.hostname,
      platform: agentStatus.platform,
      hardwareTier: agentStatus.hardwareTier,
      browserFolderName: browserFolderHandle?.name ?? null,
      memoriesSummary,
      skillsSummary: skillsSummaryFallback,
      pendingEvolutionsSummary,
      pendingEvolutionsList,
      pendingActionsSummary,
      activeMcpTools,
      activeTab,
      userUid: user?.uid ?? null,
    });

    if (semanticContextKey === lastSentLiveContextKeyRef.current) {
      return;
    }

    if (contextUpdateTimerRef.current !== null) {
      window.clearTimeout(contextUpdateTimerRef.current);
      contextUpdateTimerRef.current = null;
    }

    const scheduleContextUpdate = (delayMs: number) => {
      contextUpdateTimerRef.current = window.setTimeout(() => {
        contextUpdateTimerRef.current = null;
        const curState = voiceStateBridgeRef.current;
        if (
          !wsRef.current ||
          wsRef.current.readyState !== WebSocket.OPEN ||
          curState === 'disconnected' ||
          curState === 'standby_wake'
        ) {
          return;
        }
        // Nunca invalida o cache de prefixo no meio da fala/pensamento do Jarvis
        if (curState === 'speaking' || curState === 'thinking' || curState === 'connecting') {
          scheduleContextUpdate(1500);
          return;
        }
        lastSentLiveContextKeyRef.current = semanticContextKey;
        const { recentDialogue: _omitDialogue, ...ctxWithoutDialogue } = latestContextRef.current;
        wsRef.current.send(
          JSON.stringify({
            type: 'context_update',
            ...ctxWithoutDialogue,
          })
        );
      }, delayMs);
    };
    scheduleContextUpdate(1000);

    return () => {
      if (contextUpdateTimerRef.current !== null) {
        window.clearTimeout(contextUpdateTimerRef.current);
        contextUpdateTimerRef.current = null;
      }
    };
  }, [
    personalityMode,
    cognitiveMode,
    openRoutingPriority,
    preferredOpenFamily,
    crossReviewEnabled,
    modelRankings,
    vadSensitivity,
    voiceName,
    defaultMissionCycles,
    agentStatus.connected,
    agentStatus.hostname,
    agentStatus.platform,
    agentStatus.hardwareTier,
    browserFolderHandle,
    memoriesSummary,
    skillsSummaryFallback,
    pendingEvolutionsSummary,
    pendingEvolutionsList,
    pendingActionsSummary,
    activeMcpTools,
    activeTab,
    user,
  ]);

  useEffect(() => {
    const recentDialogue = messages
      .filter((m) => m.id !== 'msg_welcome' && m.text.trim().length > 0)
      .slice(-15)
      .map((m) => ({ role: m.role, text: m.text }));
    latestContextRef.current = {
      ...latestContextRef.current,
      recentDialogue,
    };
  }, [messages]);

  useEffect(() => {
    policyRef.current = policy;
    try {
      localStorage.setItem(STORAGE_KEYS.permissionPolicy, JSON.stringify(policy));
    } catch {
      // Ignora
    }
  }, [policy]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.recentMessages, JSON.stringify(messages.slice(-50)));
    } catch {
      // Ignora
    }
    setChatThreads((prev) => {
      const now = new Date().toISOString();
      const firstUser = messages.find((m) => m.role === 'user');
      const derivedTitle = firstUser ? firstUser.text.slice(0, 52) : 'Conversa Atual';
      const exists = prev.some((t) => t.id === activeThreadId);
      const next = exists
        ? prev.map((t) =>
            t.id === activeThreadId
              ? {
                  ...t,
                  title:
                    t.title === 'Conversa Principal' || t.title === 'Nova Conversa'
                      ? derivedTitle
                      : t.title,
                  messages: messages.slice(-80),
                  updatedAt: now,
                }
              : t
          )
        : [
            {
              id: activeThreadId,
              title: derivedTitle,
              messages: messages.slice(-80),
              createdAt: now,
              updatedAt: now,
            },
            ...prev,
          ].slice(0, 40);
      try {
        localStorage.setItem(STORAGE_KEYS.chatThreads, JSON.stringify(next));
      } catch {
        // Ignora
      }
      return next;
    });
  }, [messages, activeThreadId]);

  useEffect(() => {
    try {
      if (pendingModelSwitch) {
        localStorage.setItem(STORAGE_KEYS.pendingSwitch, JSON.stringify(pendingModelSwitch));
      } else {
        localStorage.removeItem(STORAGE_KEYS.pendingSwitch);
      }
    } catch {
      // Ignora
    }
  }, [pendingModelSwitch]);

  useEffect(() => {
    if (leftDrawerOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, leftDrawerOpen]);

  const persistCurrentEpisode = useCallback(
    async (msgList: ChatMessage[]) => {
      const currentUid = latestContextRef.current.userUid;
      if (!currentUid) return;
      const substantive = msgList.filter((m) => m.id !== 'msg_welcome' && m.text.trim().length > 0);
      if (substantive.length < 1) return;
      if (substantive.length === lastArchivedCountRef.current) return;
      if (episodeSaveInFlightRef.current) return;

      episodeSaveInFlightRef.current = true;
      const firstUser = substantive.find((m) => m.role === 'user');
      const sessionLabel = firstUser
        ? firstUser.text.slice(0, 72)
        : `Conversa ${new Date().toLocaleDateString('pt-BR')}`;
      const lastModel = [...substantive].reverse().find((m) => m.role === 'model');
      const summary = `${firstUser ? firstUser.text.slice(0, 140) : 'Diálogo'} -> ${
        lastModel ? lastModel.text.slice(0, 180) : 'Em andamento'
      }`;
      const transcriptText = substantive
        .map((m) => `[${m.role === 'user' ? 'Você' : 'Jarvis'}]: ${m.text}`)
        .join('\n\n');

      try {
        const savedEp = await upsertConversationEpisode(currentUid, sessionEpisodeIdRef.current, {
          sessionLabel,
          summary,
          transcriptText,
          turnCount: substantive.length,
          workspaceId: activeWorkspaceId,
          isNew: sessionEpisodeIsNewRef.current,
        });
        sessionEpisodeIsNewRef.current = false;
        lastArchivedCountRef.current = substantive.length;
        setEpisodes((prev) => {
          const exists = prev.some((e) => e.id === savedEp.id);
          return exists
            ? prev.map((e) => (e.id === savedEp.id ? savedEp : e))
            : [savedEp, ...prev];
        });
      } catch {
        // Mantem lastArchivedCountRef intacto para tentar novamente no proximo turno/flush
      } finally {
        episodeSaveInFlightRef.current = false;
      }
    },
    [activeWorkspaceId]
  );

  useEffect(() => {
    const substantiveCount = messages.filter((m) => m.id !== 'msg_welcome' && m.text.trim().length > 0).length;
    if (!user?.uid || substantiveCount < 1) return;
    const t = window.setTimeout(() => {
      void persistCurrentEpisode(messages);
    }, 1200);
    return () => window.clearTimeout(t);
  }, [messages, user, persistCurrentEpisode]);

  // Hidratacao inicial do cofre local (IndexedDB + fallback)
  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const bundle = await vaultLoadBundle();
        if (!active) return;

        const dedupMergeMemories = (base: CerebroMemory[], incoming: CerebroMemory[]) => {
          const byKey = new Map<string, CerebroMemory>();
          const keyOf = (m: CerebroMemory) =>
            `${(m.workspaceId || 'global').trim().toLowerCase()}::${m.title.trim().toLowerCase()}::${m.content.trim().toLowerCase().slice(0, 120)}`;
          for (const m of base) {
            if (m && m.title && m.content) byKey.set(keyOf(m), m);
          }
          for (const m of incoming) {
            if (!m || !m.title || !m.content) continue;
            const k = keyOf(m);
            if (!byKey.has(k)) byKey.set(k, m);
          }
          return Array.from(byKey.values());
        };

        // Restaura SEMPRE as memórias e dados locais do cofre (mesmo se já houver login)
        if (Array.isArray(bundle.memories) && bundle.memories.length > 0) {
          localVaultMemoriesRef.current = bundle.memories;
          setMemories((prev) => dedupMergeMemories(prev, bundle.memories!));
        }
        if (Array.isArray(bundle.episodes) && bundle.episodes.length > 0) {
          setEpisodes((prev) => mergeById(prev, bundle.episodes!));
        }
        if (Array.isArray(bundle.skills) && bundle.skills.length > 0) {
          setSkills((prev) => mergeById(prev, bundle.skills!));
        }
        if (Array.isArray(bundle.mcpServers) && bundle.mcpServers.length > 0) {
          setMcpServers((prev) => mergeById(prev, bundle.mcpServers!));
        }
        if (Array.isArray(bundle.auditLog) && bundle.auditLog.length > 0) {
          setAuditLog((prev) => mergeById(prev, bundle.auditLog!));
        }
        if (Array.isArray(bundle.evolutionProposals) && bundle.evolutionProposals.length > 0) {
          setEvolutionProposals((prev) => mergeById(prev, bundle.evolutionProposals!));
        }
        if (Array.isArray(bundle.reminders) && bundle.reminders.length > 0) {
          setReminders((prev) => mergeById(prev, bundle.reminders!));
        }
        if (Array.isArray(bundle.chatThreads) && bundle.chatThreads.length > 0) {
          setChatThreads((prev) => mergeById(prev, bundle.chatThreads!).slice(0, 40));
        }

        // Configurações e política só aplicam do cofre local quando não há conta logada
        if (!userUidRef.current) {
          if (bundle.permissionPolicy) {
            setPolicy((prev) => ({
              ...DEFAULT_PERMISSION_POLICY,
              ...prev,
              ...bundle.permissionPolicy,
            }));
          }
          if (bundle.settings) {
            const s = bundle.settings;
            if (s.personalityMode) setPersonalityMode(s.personalityMode);
            if (s.voiceName) setVoiceName(s.voiceName);
            if (s.vadSensitivity) setVadSensitivity(s.vadSensitivity);
            if (s.cognitiveMode) setCognitiveMode(s.cognitiveMode);
            if (s.visualTheme) setVisualTheme(s.visualTheme);
            if (typeof s.defaultMissionCycles === 'number') {
              setDefaultMissionCycles(s.defaultMissionCycles);
            }
            if (s.openRoutingPriority) setOpenRoutingPriority(s.openRoutingPriority);
            if (s.preferredOpenFamily) setPreferredOpenFamily(s.preferredOpenFamily);
            if (typeof s.crossReviewEnabled === 'boolean') setCrossReviewEnabled(s.crossReviewEnabled);
            if (typeof s.autoEvolutionEnabled === 'boolean') {
              setAutoEvolutionEnabled(s.autoEvolutionEnabled);
            }
            if (typeof s.dailyBriefingEnabled === 'boolean') {
              setDailyBriefingEnabled(s.dailyBriefingEnabled);
            }
          }
        }
      } finally {
        if (active) {
          vaultHydratedRef.current = true;
          setVaultHydrated(true);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const currentAccountKey = user && user.emailVerified ? user.uid : 'anon';
  const restoreSessionKey =
    vaultHydrated &&
    authReady &&
    firestoreHydratedKey === currentAccountKey &&
    agentStatus.connected &&
    agentToken.trim()
      ? `${currentAccountKey}::${agentStatus.url}::${agentStatus.dirHash || 'local'}`
      : null;

  useEffect(() => {
    if (!agentStatus.connected) {
      autoBackupCheckedKeyRef.current = null;
      setAutoBackupCheckSettledKey(null);
    }
  }, [agentStatus.connected]);

  // Ao conectar no Agente Local (8765) ou trocar de conta, mescla automaticamente TODAS as memórias/dados do backup do PC (sem sobrescrever configs se já existirem)
  useEffect(() => {
    if (!restoreSessionKey) return;
    if (autoBackupCheckedKeyRef.current === restoreSessionKey) return;
    autoBackupCheckedKeyRef.current = restoreSessionKey;

    let active = true;
    void (async () => {
      try {
        const autoRes = await loadAutoBackupFromLocalAgent(agentUrl, agentToken);
        if (!active) return;

        const isCerebroEmpty = memoriesCountRef.current === 0 && skillsCountRef.current === 0;
        const mergeOpts = { mergeOnly: !isCerebroEmpty };
        const notifyIfRestored = (imported: {
          ok: boolean;
          restoredCounts?: { memories: number; episodes: number; skills: number; workspaces: number; mcpServers: number };
        }) => {
          if (!active || !imported.ok) return;
          const c = imported.restoredCounts;
          if (!c) return;
          const total = c.memories + c.episodes + c.skills + c.workspaces + c.mcpServers;
          if (total > 0) {
            setUiNotice(
              isCerebroEmpty
                ? 'Cérebro restaurado automaticamente do backup local'
                : `${c.memories} memória(s) e ${total - c.memories} item(ns) sincronizados do backup local.`
            );
          }
        };

        if (autoRes.ok && autoRes.exists && autoRes.snapshot) {
          const snap = autoRes.snapshot;
          const hasRestoreData =
            (Array.isArray(snap.memories) && snap.memories.length > 0) ||
            (Array.isArray(snap.skills) && snap.skills.length > 0) ||
            (Array.isArray(snap.episodes) && snap.episodes.length > 0) ||
            (Array.isArray(snap.workspaces) && snap.workspaces.length > 0) ||
            (Array.isArray(snap.mcpServers) && snap.mcpServers.length > 0) ||
            (Array.isArray(snap.chatThreads) && snap.chatThreads.length > 0) ||
            Boolean(snap.settings && Object.keys(snap.settings).length > 0);
          if (hasRestoreData) {
            const imported = await handleImportBackupRef.current(snap, mergeOpts);
            notifyIfRestored(imported);
          }
        } else {
          const legacyDados = await loadDadosFromLocalAgent(agentUrl, agentToken);
          if (active && legacyDados.ok && legacyDados.data) {
            const d = legacyDados.data;
            const hasLegacy =
              (Array.isArray(d.memories) && d.memories.length > 0) ||
              (Array.isArray(d.skills) && d.skills.length > 0) ||
              (Array.isArray(d.episodes) && d.episodes.length > 0);
            if (hasLegacy) {
              const imported = await handleImportBackupRef.current(
                {
                  memories: d.memories,
                  skills: d.skills,
                  episodes: d.episodes,
                  mcpServers: d.mcpServers,
                  evolutionProposals: d.evolutionProposals,
                  chatThreads: d.history,
                  settings: d.settings,
                  permissionPolicy:
                    d.permissions && typeof d.permissions === 'object'
                      ? (d.permissions as Record<string, unknown>)
                      : undefined,
                },
                mergeOpts
              );
              notifyIfRestored(imported);
            }
          }
        }
      } finally {
        if (active) {
          setAutoBackupCheckSettledKey(restoreSessionKey);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [restoreSessionKey, agentUrl, agentToken]);

  // Persistencia automatica no IndexedDB (localVault) + sync pasta dados/ + snapshot automatico continuo em dados/jarvis-cerebro-auto.json
  useEffect(() => {
    if (!vaultHydratedRef.current) return;
    const settingsSnapshot = {
      personalityMode,
      voiceName,
      vadSensitivity,
      cognitiveMode,
      visualTheme,
      defaultMissionCycles,
      ghostPilotMaxSteps,
      defaultWorkspaceId,
      disabledModules,
      openRoutingPriority,
      preferredOpenFamily,
      crossReviewEnabled,
      autoEvolutionEnabled,
      dailyBriefingEnabled,
    };

    const canSyncToAgent =
      agentStatus.connected &&
      agentToken.trim() &&
      Boolean(restoreSessionKey) &&
      autoBackupCheckSettledKey === restoreSessionKey;

    const hasMeaningfulSnapshotData =
      memories.length > 0 ||
      skills.length > 0 ||
      episodes.length > 0 ||
      workspaces.length > 0 ||
      mcpServers.length > 0 ||
      evolutionProposals.length > 0 ||
      chatThreads.some((t) => Array.isArray(t.messages) && t.messages.length > 1);

    flushPersistenceRef.current = (overrideMemories?: CerebroMemory[]) => {
      const memsToSave = overrideMemories ?? memories;
      const shouldWriteAutoSnapshot =
        hasMeaningfulSnapshotData || memsToSave.length > 0;
      void vaultSaveBundle({
        memories: memsToSave,
        episodes,
        skills,
        mcpServers,
        auditLog,
        chatThreads,
        permissionPolicy: policy,
        evolutionProposals,
        reminders,
        settings: settingsSnapshot,
      });
      void persistCurrentEpisode(messages);
      if (canSyncToAgent) {
        void syncDadosToLocalAgent(agentUrl, agentToken, {
          memories: memsToSave,
          skills,
          episodes,
          permissions: policy,
          history: chatThreads,
          settings: settingsSnapshot,
          mcpServers,
          evolutionProposals,
        });
        if (shouldWriteAutoSnapshot) {
          void saveAutoBackupToLocalAgent(agentUrl, agentToken, {
            schemaVersion: '6.0.0',
            exportedAt: new Date().toISOString(),
            settings: settingsSnapshot,
            permissionPolicy: policy as unknown as Record<string, unknown>,
            memories: memsToSave,
            episodes,
            skills,
            workspaces,
            mcpServers,
            evolutionProposals,
            chatThreads,
          });
        }
      }
    };

    const vaultTimer = window.setTimeout(() => {
      void vaultSaveBundle({
        memories,
        episodes,
        skills,
        mcpServers,
        auditLog,
        chatThreads,
        permissionPolicy: policy,
        evolutionProposals,
        reminders,
        settings: settingsSnapshot,
      });
    }, 450);

    let agentSyncTimer: number | undefined;
    let autoBackupTimer: number | undefined;

    if (canSyncToAgent) {
      agentSyncTimer = window.setTimeout(() => {
        void syncDadosToLocalAgent(agentUrl, agentToken, {
          memories,
          skills,
          episodes,
          permissions: policy,
          history: chatThreads,
          settings: settingsSnapshot,
          mcpServers,
          evolutionProposals,
        });
      }, 1200);

      if (hasMeaningfulSnapshotData) {
        autoBackupTimer = window.setTimeout(() => {
          void saveAutoBackupToLocalAgent(agentUrl, agentToken, {
            schemaVersion: '6.0.0',
            exportedAt: new Date().toISOString(),
            settings: settingsSnapshot,
            permissionPolicy: policy as unknown as Record<string, unknown>,
            memories,
            episodes,
            skills,
            workspaces,
            mcpServers,
            evolutionProposals,
            chatThreads,
          });
        }, 1500);
      }
    }

    return () => {
      clearTimeout(vaultTimer);
      if (agentSyncTimer !== undefined) clearTimeout(agentSyncTimer);
      if (autoBackupTimer !== undefined) clearTimeout(autoBackupTimer);
    };
  }, [
    memories,
    episodes,
    skills,
    workspaces,
    mcpServers,
    auditLog,
    chatThreads,
    messages,
    policy,
    evolutionProposals,
    reminders,
    personalityMode,
    voiceName,
    vadSensitivity,
    cognitiveMode,
    visualTheme,
    defaultMissionCycles,
    ghostPilotMaxSteps,
    defaultWorkspaceId,
    disabledModules,
    openRoutingPriority,
    preferredOpenFamily,
    crossReviewEnabled,
    autoEvolutionEnabled,
    dailyBriefingEnabled,
    agentStatus.connected,
    agentUrl,
    agentToken,
    restoreSessionKey,
    autoBackupCheckSettledKey,
    persistCurrentEpisode,
  ]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        flushPersistenceRef.current();
      }
    };
    const handleUnload = () => {
      flushPersistenceRef.current();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
    };
  }, []);

  useEffect(() => {
    void fetchCloudWorkerStatus();
    const timer = window.setInterval(() => {
      void fetchCloudWorkerStatus();
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [fetchCloudWorkerStatus, user?.uid]);

  useEffect(() => {
    let active = true;
    void fetch('/api/health')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { geminiConfigured?: boolean } | null) => {
        if (!active || !data) return;
        if (data.geminiConfigured === false) {
          setGeminiConfigNotice(
            'Chave GEMINI_API_KEY ausente nesta conta/ambiente. Configure em Configurações > Segredos > GEMINI_API_KEY para ativar Voz ao Vivo e Gemini.'
          );
        } else {
          setGeminiConfigNotice(null);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void fetchCloudProviders(false);
  }, [fetchCloudProviders]);

  useEffect(() => {
    if (leftDrawerOpen) {
      void fetchCloudProviders(false);
    }
  }, [leftDrawerOpen, fetchCloudProviders]);

  // Auth listener & carregamento sequencial seguro do Cerebro v6
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
      setFirestoreHydratedKey(null);
      userUidRef.current = fbUser && fbUser.emailVerified ? fbUser.uid : null;
      if (fbUser && fbUser.emailVerified) {
        setAuthDomainNotice(null);
        try {
          const profile = await ensureUserProfile(fbUser);
          setPersonalityMode(profile.personalityMode);
          setVoiceName(profile.voiceName);
          setVadSensitivity(profile.vadSensitivity);
          setCognitiveMode(profile.cognitiveMode);
          setVisualTheme(profile.visualTheme);
          setDefaultMissionCycles(profile.defaultMissionCycles);
          setOpenRoutingPriority(profile.openRoutingPriority);
          setPreferredOpenFamily(profile.preferredOpenFamily);
          setCrossReviewEnabled(profile.crossReviewEnabled !== false);
          setAutoEvolutionEnabled(profile.autoEvolutionEnabled !== false);
          setDailyBriefingEnabled(profile.dailyBriefingEnabled !== false);
          if (profile.huntThrottleLevel) setHuntThrottleLevel(profile.huntThrottleLevel);
          if (profile.defaultWorkspaceId) {
            setDefaultWorkspaceId(profile.defaultWorkspaceId);
            setActiveWorkspaceId(profile.defaultWorkspaceId);
            try {
              localStorage.setItem(STORAGE_KEYS.activeWorkspaceId, profile.defaultWorkspaceId);
            } catch {
              // Ignora
            }
          }
          if (typeof profile.ghostPilotMaxSteps === 'number') {
            setGhostPilotMaxSteps(profile.ghostPilotMaxSteps);
          }
          if (Array.isArray(profile.disabledModules)) {
            setDisabledModules(profile.disabledModules);
          }

          const [
            mems,
            eps,
            loadedSkills,
            mcps,
            logs,
            evos,
            ranks,
            rems,
            wss,
            scheds,
            sectors,
            bgJobs,
          ] = await Promise.all([
            loadCerebroMemories(fbUser.uid),
            loadEpisodes(fbUser.uid),
            loadSkills(fbUser.uid),
            loadMcpServers(fbUser.uid),
            loadAuditLogs(fbUser.uid),
            loadEvolutionProposals(fbUser.uid),
            loadModelRankings(fbUser.uid),
            loadReminders(fbUser.uid),
            loadWorkspaces(fbUser.uid),
            loadScheduledTasks(fbUser.uid),
            loadEvolutionSectors(fbUser.uid),
            loadBackgroundJobsFirestore(fbUser.uid),
          ]);
          const memKey = (m: CerebroMemory) =>
            `${(m.workspaceId || 'global').trim().toLowerCase()}::${m.title.trim().toLowerCase()}::${m.content.trim().toLowerCase().slice(0, 120)}`;
          const cloudMemKeys = new Set(mems.map(memKey));
          setMemories((prev) => {
            const byKey = new Map<string, CerebroMemory>();
            for (const m of mems) byKey.set(memKey(m), m);
            for (const m of prev) {
              const k = memKey(m);
              if (!byKey.has(k)) byKey.set(k, m);
            }
            return Array.from(byKey.values());
          });
          // Promove automaticamente para a nuvem (Firestore) memórias locais criadas offline ou antes do login
          const localCandidates = localVaultMemoriesRef.current.filter(
            (m) => m && m.title && m.content && !cloudMemKeys.has(memKey(m))
          );
          if (localCandidates.length > 0) {
            void (async () => {
              const promoted: CerebroMemory[] = [];
              for (const lm of localCandidates.slice(0, 100)) {
                const k = `${fbUser.uid}::${memKey(lm)}`;
                if (syncedLocalMemKeysRef.current.has(k)) continue;
                syncedLocalMemKeysRef.current.add(k);
                try {
                  const saved = await saveCerebroMemory(fbUser.uid, {
                    category: lm.category || 'knowledge',
                    title: lm.title,
                    content: lm.content,
                    aliases: lm.aliases,
                    sourceUrl: lm.sourceUrl,
                    workspaceId: lm.workspaceId,
                  });
                  promoted.push(saved);
                } catch {
                  syncedLocalMemKeysRef.current.delete(k);
                }
              }
              if (promoted.length > 0) {
                setMemories((prev) => {
                  const promotedKeys = new Set(promoted.map(memKey));
                  return [
                    ...promoted,
                    ...prev.filter((m) => !m.id.startsWith('local_') || !promotedKeys.has(memKey(m))),
                  ];
                });
              }
            })();
          }
          setEpisodes((prev) => mergeById(prev, eps));
          setSkills((prev) => mergeById(prev, loadedSkills));
          setMcpServers((prev) => mergeById(prev, mcps));
          if (logs.length > 0) setAuditLog((prev) => mergeById(prev, logs));
          setEvolutionProposals((prev) => mergeById(prev, evos));
          setModelRankings(ranks);
          setReminders((prev) => mergeById(prev, rems));
          setWorkspaces(wss);
          setScheduledTasks(scheds);
          setEvolutionSectors(sectors);
          if (bgJobs.length > 0) setBackgroundJobs((prev) => mergeById(prev, bgJobs));
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Erro ao carregar dados do Cerebro.';
          setUiNotice(msg);
        } finally {
          setFirestoreHydratedKey(fbUser.uid);
        }
      } else {
        setFirestoreHydratedKey('anon');
      }
    });
    return unsub;
  }, []);

  const trackBackgroundJobSse = useCallback(
    (initialJob: BackgroundJob) => {
      setBackgroundJobs((prev) =>
        [initialJob, ...prev.filter((j) => j.id !== initialJob.id)].slice(0, 12)
      );
      const uidInitial = latestContextRef.current.userUid;
      if (uidInitial) {
        void upsertBackgroundJobFirestore(uidInitial, initialJob);
      }
      if (jobStreamsRef.current.has(initialJob.id)) return;

      const es = new EventSource(`/api/jarvis/jobs/${encodeURIComponent(initialJob.id)}/stream`);
      jobStreamsRef.current.set(initialJob.id, es);

      es.onmessage = (evt) => {
        try {
          const updated = JSON.parse(evt.data) as BackgroundJob;
          setBackgroundJobs((prev) =>
            prev.some((j) => j.id === updated.id)
              ? prev.map((j) => (j.id === updated.id ? updated : j))
              : [updated, ...prev]
          );

          const uidLive = latestContextRef.current.userUid;
          if (
            uidLive &&
            (updated.status === 'completed' ||
              updated.status === 'failed' ||
              updated.status === 'cancelled')
          ) {
            void upsertBackgroundJobFirestore(uidLive, updated);
          }

          if (updated.status === 'completed') {
            es.close();
            jobStreamsRef.current.delete(initialJob.id);
            if (updated.deliverable) {
              setActiveStudioDeliverable(updated.deliverable);
            }
            setMessages((prev) => [
              ...prev,
              {
                id: `msg_${Date.now()}_job`,
                role: 'model',
                text: updated.resultReply || `Entrega "${updated.title}" pronta.`,
                timestamp: new Date().toISOString(),
                providerLabel: updated.providerLabel || 'Pista 2 · Jarvis',
                studioDeliverable: updated.deliverable,
                crossReview: updated.crossReview,
                sources: updated.sources,
                copyBlocks: updated.copyBlocks,
                jobId: updated.id,
              },
            ]);
            setLeftDrawerOpen(true);
            pushProactiveAlert(
              `Pronto! "${updated.title}" foi concluído em segundo plano.`,
              undefined
            );
          } else if (updated.status === 'failed' || updated.status === 'cancelled') {
            es.close();
            jobStreamsRef.current.delete(initialJob.id);
            if (updated.status === 'failed') {
              setUiNotice(`Falha em "${updated.title}": ${updated.error || 'erro inesperado.'}`);
            }
          }
        } catch {
          // Ignora chunk SSE invalido
        }
      };

      es.onerror = () => {
        es.close();
        jobStreamsRef.current.delete(initialJob.id);
      };
    },
    [pushProactiveAlert]
  );

  const handleCancelBackgroundJob = async (jobId: string) => {
    try {
      const res = await fetch(`/api/jarvis/jobs/${encodeURIComponent(jobId)}/cancel`, {
        method: 'POST',
      });
      const data = (await res.json()) as { job?: BackgroundJob };
      const es = jobStreamsRef.current.get(jobId);
      if (es) {
        es.close();
        jobStreamsRef.current.delete(jobId);
      }
      if (data.job) {
        setBackgroundJobs((prev) => prev.map((j) => (j.id === jobId ? data.job! : j)));
      }
    } catch {
      // Silencioso
    }
  };

  useEffect(() => {
    const streams = jobStreamsRef.current;
    return () => {
      for (const es of streams.values()) {
        es.close();
      }
      streams.clear();
    };
  }, []);

  const reportExecutionFeedback = async (
    actionTitle: string,
    decision: 'executed' | 'denied' | 'failed',
    output: string
  ) => {
    if (
      wsRef.current &&
      wsRef.current.readyState === WebSocket.OPEN &&
      voiceState !== 'disconnected' &&
      voiceState !== 'standby_wake'
    ) {
      wsRef.current.send(
        JSON.stringify({
          type: 'action_result',
          actionTitle,
          decision,
          output,
        })
      );
      return;
    }

    try {
      const res = await fetch('/api/jarvis/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ actionTitle, decision, output }),
      });
      const data = (await res.json()) as { reply?: string };
      if (res.ok && data.reply) {
        setMessages((prev) => [
          ...prev,
          {
            id: `msg_${Date.now()}_fb`,
            role: 'model',
            text: data.reply!,
            timestamp: new Date().toISOString(),
          },
        ]);
      }
    } catch {
      // Silencioso
    }
  };

  const handleApproveAction = async (
    action: ProposedAction
  ): Promise<{ ok: boolean; output: string }> => {
    setExecutingId(action.id);
    setUiNotice(null);
    let activeMcpId: string | null = null;

    try {
      let output = '';
      let screenshotDataUrl: string | undefined;

      if (action.category === 'mcp') {
        const srv =
          mcpServers.find((s) => s.id === action.args.serverId) ||
          mcpServers.find(
            (s) => s.name.toLowerCase() === String(action.args.serverName || '').toLowerCase()
          );
        const transport = srv?.transport || (action.args.transport as 'remote_http' | 'local_stdio');
        const endpointOrCommand =
          srv?.endpointOrCommand || String(action.args.endpointOrCommand || '');
        const cmdArgs = srv?.args || (action.args.commandArgs as string[]) || [];
        const mcpToolName = String(action.args.mcpToolName || action.args.toolName || '');
        const mcpArguments = (action.args.mcpArguments as Record<string, unknown>) || {};

        if (!endpointOrCommand) {
          throw new Error('Servidor MCP correspondente não encontrado ou desconectado.');
        }

        if (srv?.id) {
          activeMcpId = srv.id;
          setActiveMcpIds((prev) => (prev.includes(srv.id) ? prev : [...prev, srv.id]));
        }

        if (transport === 'remote_http') {
          output = await executeRemoteMcpToolClient(endpointOrCommand, mcpToolName, mcpArguments);
        } else {
          if (!agentStatus.connected) {
            throw new Error('Conecte o Agente Local v6.0 para executar plugins MCP locais (stdio).');
          }
          const enrichedAction: ProposedAction = {
            ...action,
            args: {
              ...action.args,
              endpointOrCommand,
              commandArgs: cmdArgs,
              mcpToolName,
              mcpArguments,
            },
          };
          const res = await executeViaLocalAgent(agentUrl, agentToken, enrichedAction);
          output = res.output;
        }
      } else if (action.toolName === 'scan_pc_drives' && agentStatus.connected) {
        const scan = await scanLocalDrives(agentUrl, agentToken);
        setAgentStatus((prev) => ({ ...prev, drives: scan.drives }));
        output = scan.drives
          .map(
            (d) =>
              `${d.rootPath} (${d.label || d.driveType}) · ${d.freeGb}/${d.totalGb} GB livres · Topo: ${d.topEntries
                .slice(0, 6)
                .map((e) => e.name)
                .join(', ')}`
          )
          .join('\n');
      } else if (agentStatus.connected) {
        const res = await executeViaLocalAgent(agentUrl, agentToken, action);
        output = res.output;
        screenshotDataUrl = res.screenshotDataUrl;
        if (res.drives) {
          setAgentStatus((prev) => ({ ...prev, drives: res.drives }));
        }
      } else if (action.category === 'files' && action.supportsBrowserFolder && browserFolderHandle) {
        output = await executeFileActionInBrowserFolder(browserFolderHandle, action);
        const refreshed = await readDirectoryEntries(browserFolderHandle);
        setBrowserFolderEntries(refreshed);
      } else if (action.category === 'browser' || action.category === 'chrome_control') {
        const url = String(action.args.resolvedUrl || action.args.url || action.previewCode || '');
        if (!url) {
          throw new Error(
            'Conecte o Agente Local v6.0 e a Extensão Chrome Bridge para controlar abas/anúncios no Chrome.'
          );
        }
        output = `Link liberado para o navegador: ${url}`;
        if (activeTab !== 'chat') setLeftDrawerOpen(true);
      } else {
        throw new Error(
          'Para executar esta ação no seu PC, conecte o Agente Local v6.0 na aba "Agente PC".'
        );
      }

      setProposedActions((prev) =>
        prev.map((a) =>
          a.id === action.id
            ? {
                ...a,
                status: 'executed',
                executedAt: new Date().toISOString(),
                executionOutput: output,
                screenshotDataUrl,
              }
            : a
        )
      );

      await recordAudit({
        title: action.title,
        category: action.category,
        riskLevel: action.riskLevel,
        decision: 'Autorizado',
        target: String(
          action.args.targetPath ||
            action.args.repoPath ||
            action.args.resolvedUrl ||
            action.args.serverName ||
            action.args.projectTitle ||
            'PC'
        ),
        details: output.slice(0, 220),
      });

      await reportExecutionFeedback(action.title, 'executed', output);
      return { ok: true, output };
    } catch (err: unknown) {
      const errMessage = err instanceof Error ? err.message : 'Erro desconhecido ao executar ação.';
      setProposedActions((prev) =>
        prev.map((a) =>
          a.id === action.id ? { ...a, status: 'failed', errorMessage: errMessage } : a
        )
      );
      await recordAudit({
        title: action.title,
        category: action.category,
        riskLevel: action.riskLevel,
        decision: 'Falha',
        target: String(action.args.targetPath || action.args.serverName || 'PC'),
        details: errMessage,
      });
      setUiNotice(errMessage);
      await reportExecutionFeedback(action.title, 'failed', errMessage);
      return { ok: false, output: errMessage };
    } finally {
      if (activeMcpId) {
        const clearedId = activeMcpId;
        setActiveMcpIds((prev) => prev.filter((id) => id !== clearedId));
      }
      setExecutingId(null);
    }
  };

  handleApproveActionRef.current = handleApproveAction;

  const executeEvolutionDecision = async (decision: {
    mode: 'approve' | 'reject';
    proposalIds: string[];
    applyAll: boolean;
  }): Promise<{
    ok: boolean;
    error?: string;
    integratedTitles?: string[];
    rejectedTitles?: string[];
    remainingPendingCount?: number;
    localAgentSaved?: boolean;
  }> => {
    const pendingList = evolutionProposals.filter((e) => e.status === 'pending');
    if (pendingList.length === 0) {
      return { ok: false, error: 'Não há propostas pendentes na Fila de Evolução.' };
    }
    const wantedIds = new Set(decision.proposalIds.map((id) => String(id).trim()).filter(Boolean));
    const targets = decision.applyAll
      ? pendingList
      : pendingList.filter(
          (e) =>
            wantedIds.has(e.id) ||
            wantedIds.has(e.title) ||
            wantedIds.has(e.repoFullName)
        );
    if (targets.length === 0) {
      return {
        ok: false,
        error: 'Nenhuma proposta pendente correspondente foi encontrada pelos IDs informados.',
      };
    }

    const integratedTitles: string[] = [];
    const rejectedTitles: string[] = [];
    const targetIdSet = new Set(targets.map((t) => t.id));
    const addedMemories: CerebroMemory[] = [];
    const addedSkills: ValidatedSkill[] = [];
    const addedMcps: McpServerConfig[] = [];

    for (const proposal of targets) {
      if (decision.mode === 'approve') {
        const res = await handleApproveEvolution(proposal);
        if (res?.createdMemory) addedMemories.push(res.createdMemory);
        if (res?.createdSkill) addedSkills.push(res.createdSkill);
        if (res?.createdMcpServer) addedMcps.push(res.createdMcpServer);
        integratedTitles.push(proposal.title);
      } else {
        await handleRejectEvolution(proposal);
        rejectedTitles.push(proposal.title);
      }
    }

    const nextMemories = [
      ...addedMemories,
      ...memories.filter((m) => !addedMemories.some((a) => a.id === m.id)),
    ];
    const nextSkills = [
      ...addedSkills,
      ...skills.filter((s) => !addedSkills.some((a) => a.id === s.id)),
    ];
    const nextMcpServers = [
      ...addedMcps,
      ...mcpServers.filter((m) => !addedMcps.some((a) => a.id === m.id)),
    ];

    const nextEvolutionProposals = evolutionProposals.map((e) =>
      targetIdSet.has(e.id)
        ? { ...e, status: decision.mode === 'approve' ? ('approved' as const) : ('rejected' as const) }
        : e
    );
    const remainingPendingCount = nextEvolutionProposals.filter((e) => e.status === 'pending').length;

    let localAgentSaved = false;
    if (agentStatus.connected && agentToken.trim()) {
      const settingsSnapshot = {
        personalityMode,
        voiceName,
        vadSensitivity,
        cognitiveMode,
        visualTheme,
        defaultMissionCycles,
        ghostPilotMaxSteps,
        defaultWorkspaceId,
        disabledModules,
        openRoutingPriority,
        preferredOpenFamily,
        crossReviewEnabled,
        autoEvolutionEnabled,
        dailyBriefingEnabled,
      };
      const [syncRes, backupRes] = await Promise.all([
        syncDadosToLocalAgent(agentUrl, agentToken, {
          memories: nextMemories,
          skills: nextSkills,
          episodes,
          permissions: policy,
          history: chatThreads,
          settings: settingsSnapshot,
          mcpServers: nextMcpServers,
          evolutionProposals: nextEvolutionProposals,
        }),
        saveAutoBackupToLocalAgent(agentUrl, agentToken, {
          schemaVersion: '6.0.0',
          exportedAt: new Date().toISOString(),
          settings: settingsSnapshot,
          permissionPolicy: policy as unknown as Record<string, unknown>,
          memories: nextMemories,
          episodes,
          skills: nextSkills,
          workspaces,
          mcpServers: nextMcpServers,
          evolutionProposals: nextEvolutionProposals,
          chatThreads,
        }),
      ]);
      localAgentSaved = Boolean(syncRes.ok && backupRes.ok);
    }

    return {
      ok: true,
      integratedTitles,
      rejectedTitles,
      remainingPendingCount,
      localAgentSaved,
    };
  };

  executeEvolutionDecisionRef.current = executeEvolutionDecision;

  const handleVoiceOrTextConfirmation = useCallback(async (): Promise<boolean> => {
    const waitingReminder = reminders.find((r) => r.status === 'pending_permission');
    if (waitingReminder) {
      const targetStr = new Date(waitingReminder.targetTimeIso).toLocaleTimeString('pt-BR', {
        hour: '2-digit',
        minute: '2-digit',
      });
      const detailText = `Recado agendado (${targetStr}): ${waitingReminder.title} — ${waitingReminder.details}`;
      setReminders((prev) =>
        prev.map((r) => (r.id === waitingReminder.id ? { ...r, status: 'delivered' } : r))
      );
      const currentUid = latestContextRef.current.userUid;
      if (currentUid && !waitingReminder.id.startsWith('local_rem_')) {
        void updateReminderStatus(currentUid, waitingReminder.id, 'delivered').catch(() => {});
      }
      pushProactiveAlert(detailText, detailText);
      if (activeTab !== 'chat') setLeftDrawerOpen(true);
      return true;
    }

    const pendingAction = proposedActions.find((a) => a.status === 'pending' && !a.autoExecute);
    if (pendingAction) {
      await handleApproveActionRef.current(pendingAction);
      return true;
    }

    const pendingEvo = evolutionProposals.find((e) => e.status === 'pending');
    if (pendingEvo) {
      await handleApproveEvolutionRef.current(pendingEvo);
      return true;
    }
    return false;
  }, [activeTab, evolutionProposals, proposedActions, pushProactiveAlert, reminders]);

  handleVoiceOrTextConfirmationRef.current = handleVoiceOrTextConfirmation;

  const handleDenyAction = async (action: ProposedAction) => {
    setProposedActions((prev) =>
      prev.map((a) => (a.id === action.id ? { ...a, status: 'denied' } : a))
    );
    await recordAudit({
      title: action.title,
      category: action.category,
      riskLevel: action.riskLevel,
      decision: 'Negado',
      target: String(
        action.args.targetPath || action.args.resolvedUrl || action.args.serverName || 'PC'
      ),
      details: 'Execução cancelada pelo usuário na Fila de Concessão.',
    });
    await reportExecutionFeedback(action.title, 'denied', 'Negado pelo usuário.');
  };

  const missionAndGhost = useMissionAndGhostPilot({
    agentStatus,
    agentUrl,
    agentToken,
    ghostPilotMaxSteps,
    defaultMissionCycles,
    activeWorkspaceId,
    skillsSummaryFallback,
    cognitiveMode,
    openRoutingPriority,
    preferredOpenFamily,
    liveScreenMonitor,
    setLiveScreenMonitor,
    latestContextRef,
    setUiNotice,
    setMessages,
    setProposedActions,
    setMissions,
    setSkills,
    setRightDrawerOpen,
    setLeftDrawerOpen,
    setActiveStudioDeliverable,
    handleApproveAction,
    recordAudit,
  });

  const {
    runningMissionId,
    analyzingVideo,
    ghostLoopRunning,
    ghostLoopProgress,
    videoInputRef,
    handleStopChainedGhostPilot,
    handleStartChainedGhostPilot,
    handleLocateOnScreenshot,
    handleStartMission,
    handleResumeMission,
    handleDenyMission,
    handleOpenBlenderGui,
    handleCaptureHdNow,
    handleVideoFileSelected,
    handleSendBlenderScriptToConcession,
    handleSendFfmpegToConcession,
  } = missionAndGhost;

  const sendMessageToJarvis = async (overrideText?: string) => {
    const textToSend = (overrideText ?? input).trim();
    if (!textToSend) return;

    lastActivityAtRef.current = Date.now();
    if (/(fecha\s+os\s+olhos|fechar\s+os\s+olhos|parar\s+monitor|desliga.*tela)/i.test(textToSend)) {
      setLiveScreenMonitor(false);
    }

    setUiNotice(null);
    if (!overrideText) setInput('');
    if (activeTab !== 'chat') {
      setActiveTab('command');
    }

    const pendingEvos = evolutionProposals.filter((e) => e.status === 'pending');
    if (
      pendingEvos.length > 0 &&
      /^(pode\s+apresentar|apresenta|fala\s+as\s+propostas|quais\s+s[ãa]o|mostra\s+as\s+melhorias)\b/i.test(
        textToSend
      )
    ) {
      const listSummary = pendingEvos
        .map(
          (e, i) =>
            `${i + 1}. **${e.title}** (ID: \`${e.id}\` · ${e.sector || e.category})\n` +
            `   • O que faz: ${e.whatItDoes}\n` +
            `   • Consumo estimado: ~${e.ramEstimateMb} MB RAM/CPU (MCPs instalados ficam em modo sob demanda · 0 MB ociosos)\n` +
            `   • Riscos e permissões: ${e.realRisks}`
        )
        .join('\n\n');
      setMessages((prev) => [
        ...prev,
        { id: `msg_${Date.now()}_u`, role: 'user', text: textToSend, timestamp: new Date().toISOString() },
        {
          id: `msg_${Date.now()}_evopres`,
          role: 'model',
          text: `Temos ${pendingEvos.length} proposta(s) real(is) na Fila de Evolução:\n\n${listSummary}\n\nDiga quais deseja integrar ou diga "Sim, integra todas".`,
          timestamp: new Date().toISOString(),
        },
      ]);
      return;
    }

    if (
      !pendingModelSwitch &&
      !pendingAlternativeRoute &&
      /^(sim|pode fazer|pode abrir|pode executar|pode seguir|pode prosseguir|autorizado|autorizo|t[aá] autorizado|confirmo|executa|manda ver|manda bala|pode ir|integra|pode integrar|aprova)\b/i.test(
        textToSend
      ) &&
      (reminders.some((r) => r.status === 'pending_permission') ||
        proposedActions.some((a) => a.status === 'pending' && !a.autoExecute) ||
        pendingEvos.length > 0)
    ) {
      setMessages((prev) => [
        ...prev,
        {
          id: `msg_${Date.now()}_u`,
          role: 'user',
          text: textToSend,
          timestamp: new Date().toISOString(),
        },
      ]);
      await handleVoiceOrTextConfirmation();
      return;
    }

    const userMsg: ChatMessage = {
      id: `msg_${Date.now()}_u`,
      role: 'user',
      text: textToSend,
      timestamp: new Date().toISOString(),
    };
    const nextMessages = [...messages, userMsg];
    setMessages(nextMessages);

    if (
      wsRef.current &&
      wsRef.current.readyState === WebSocket.OPEN &&
      voiceState !== 'disconnected' &&
      voiceState !== 'standby_wake'
    ) {
      wsRef.current.send(JSON.stringify({ type: 'text', text: textToSend }));
      return;
    }

    if (activeTab !== 'chat') {
      setLeftDrawerOpen(true);
    }
    setSending(true);
    try {
      const recall = await retrieveRelevantRecall(
        textToSend,
        memories,
        episodes,
        skills,
        activeWorkspaceId
      );
      const authHeaders = await getAuthHeaders();
      const res = await fetch('/api/jarvis/chat', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          messages: nextMessages.map((m) => ({ role: m.role, text: m.text })),
          agentConnected: agentStatus.connected,
          browserFolderName: browserFolderHandle?.name ?? null,
          systemTelemetry: latestContextRef.current.systemTelemetry,
          personalityMode,
          cognitiveMode,
          openRoutingPriority,
          preferredOpenFamily,
          crossReviewEnabled,
          modelRankings,
          asyncTrack2: true,
          pendingModelSwitch,
          pendingAlternativeRoute,
          defaultMissionCycles,
          memoriesSummary: recall.memoriesSummary || memoriesSummary,
          recallContext: recall.recallContext,
          skillsSummary: recall.skillsSummary || skillsSummaryFallback,
          pendingEvolutionsSummary,
          evolutionProposals: pendingEvos,
          pendingActionsSummary,
          activeMcpTools,
          disabledModules,
        }),
      });

      const data = (await res.json()) as {
        reply?: string;
        immediateAck?: boolean;
        queuedJob?: BackgroundJob | null;
        providerLabel?: string;
        specialistLabel?: string;
        cognitiveMode?: CognitiveMode;
        proposedActions?: ProposedAction[];
        proposedMissions?: AutonomousMission[];
        shoppingDeals?: ShoppingDealOption[];
        evolutionDecisionsToApply?: Array<{
          mode: 'approve' | 'reject';
          proposalIds: string[];
          applyAll: boolean;
        }>;
        memoriesToSave?: Array<{
          category: CerebroMemory['category'];
          title: string;
          content: string;
          sourceUrl?: string;
        }>;
        remindersToSave?: Array<{
          title: string;
          details: string;
          targetTimeIso: string;
          notifyAtIso: string;
        }>;
        copyBlocks?: CopyableBlock[];
        studioDeliverable?: StudioDeliverable | null;
        crossReview?: CrossReviewReport | null;
        sources?: Array<{ title: string; uri: string }>;
        modelTelemetry?: {
          domain: SpecialistDomain;
          modelId: string;
          providerId: string;
          providerLabel: string;
          latencyMs: number;
          succeeded: boolean;
        };
        modelSwitchProposal?: ModelSwitchProposal | null;
        alternativeRouteProposal?: AlternativeRouteProposal | null;
        clearPendingModelSwitch?: boolean;
        clearPendingAlternativeRoute?: boolean;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(data.error || 'Erro ao conversar com o Jarvis.');
      }

      if (data.modelSwitchProposal) {
        setPendingModelSwitch(data.modelSwitchProposal);
      } else if (data.clearPendingModelSwitch) {
        setPendingModelSwitch(null);
      }

      if (data.alternativeRouteProposal) {
        setPendingAlternativeRoute(data.alternativeRouteProposal);
      } else if (data.clearPendingAlternativeRoute) {
        setPendingAlternativeRoute(null);
      }

      if (data.studioDeliverable) {
        setActiveStudioDeliverable(data.studioDeliverable);
      }

      if (data.queuedJob) {
        trackBackgroundJobSse(data.queuedJob);
      }

      const rawActions = Array.isArray(data.proposedActions) ? data.proposedActions : [];
      const incomingActions = rawActions.map((a) => ({
        ...a,
        autoExecute: computeShouldAutoExecute(a, policyRef.current),
      }));
      const autoActions = incomingActions.filter((a) => Boolean(a.autoExecute));
      const manualActions = incomingActions.filter((a) => !a.autoExecute);
      if (incomingActions.length > 0) {
        setProposedActions((prev) => [...incomingActions, ...prev]);
        if (manualActions.length > 0) {
          setRightDrawerOpen(true);
        }
      }

      const incomingMissions = Array.isArray(data.proposedMissions) ? data.proposedMissions : [];
      if (incomingMissions.length > 0) {
        setMissions((prev) => [...incomingMissions, ...prev]);
        setRightDrawerOpen(true);
      }

      if (Array.isArray(data.memoriesToSave)) {
        for (const mem of data.memoriesToSave) {
          await handleAddMemory(mem);
        }
      }

      if (Array.isArray(data.remindersToSave)) {
        for (const rem of data.remindersToSave) {
          await persistReminderRecord(rem);
        }
      }

      if (data.modelTelemetry) {
        void persistModelTelemetry(data.modelTelemetry);
      }

      let finalReplyText = data.reply || 'Tudo certo por aqui.';
      if (Array.isArray(data.evolutionDecisionsToApply) && data.evolutionDecisionsToApply.length > 0) {
        const appliedSummaries: string[] = [];
        for (const dec of data.evolutionDecisionsToApply) {
          const decRes = await executeEvolutionDecision(dec);
          if (decRes.ok) {
            const approvedList = decRes.integratedTitles?.length
              ? `Integradas e salvas na nuvem/conta${decRes.localAgentSaved ? ' e na pasta dados/ do Agente Local' : ''}: ${decRes.integratedTitles.join(', ')}.`
              : '';
            const rejectedList = decRes.rejectedTitles?.length
              ? `Rejeitadas e registradas em quarentena: ${decRes.rejectedTitles.join(', ')}.`
              : '';
            appliedSummaries.push(
              [approvedList, rejectedList, `Restam ${decRes.remainingPendingCount ?? 0} pendente(s).`]
                .filter(Boolean)
                .join(' ')
            );
          } else {
            appliedSummaries.push(decRes.error || 'Nenhuma proposta aplicada.');
          }
        }
        finalReplyText = appliedSummaries.join('\n');
      }

      const modelMsg: ChatMessage = {
        id: `msg_${Date.now()}_m`,
        role: 'model',
        text: finalReplyText,
        timestamp: new Date().toISOString(),
        providerLabel: data.providerLabel,
        specialistLabel: data.specialistLabel,
        cognitiveMode: data.cognitiveMode,
        proposedActionIds: incomingActions.map((a) => a.id),
        sources: data.sources,
        copyBlocks: data.copyBlocks,
        shoppingDeals: data.shoppingDeals,
        jobId: data.queuedJob?.id,
        modelSwitchProposal: data.modelSwitchProposal || undefined,
        alternativeRouteProposal: data.alternativeRouteProposal || undefined,
        crossReview: data.crossReview || undefined,
        studioDeliverable: data.studioDeliverable || undefined,
      };
      setMessages((prev) => [...prev, modelMsg]);

      for (const act of autoActions) {
        void handleApproveAction(act);
      }
    } catch (err: unknown) {
      const errMsg = err instanceof Error ? err.message : 'Falha de comunicação com o servidor.';
      setUiNotice(errMsg);
    } finally {
      setSending(false);
      void fetchCloudProviders(false);
    }
  };

  // Poll de lembretes (a cada 20s)
  useEffect(() => {
    const checkReminders = () => {
      const nowMs = Date.now();
      const due = reminders.filter(
        (r) => r.status === 'scheduled' && nowMs >= (Date.parse(r.notifyAtIso) || Infinity)
      );
      if (due.length === 0) return;

      for (const item of due) {
        setReminders((prev) =>
          prev.map((r) => (r.id === item.id ? { ...r, status: 'pending_permission' } : r))
        );
        const currentUid = latestContextRef.current.userUid;
        if (currentUid && !item.id.startsWith('local_rem_')) {
          void updateReminderStatus(currentUid, item.id, 'pending_permission').catch(() => {});
        }
        pushProactiveAlert(
          'Senhor, tenho um recado para o senhor. Diga "pode falar" ou clique para ouvir.',
          'Senhor, tenho um recado para o senhor. Posso dizer agora?'
        );
      }
    };

    checkReminders();
    const id = window.setInterval(checkReminders, 20_000);
    return () => clearInterval(id);
  }, [reminders, pushProactiveAlert]);

  // Calibragem automatica de modelos em momentos ociosos
  useEffect(() => {
    const id = window.setInterval(() => {
      const idleMs = Date.now() - lastActivityAtRef.current;
      const sinceLastProbe = Date.now() - idleProbeCooldownRef.current;
      const hasRunningJob = backgroundJobs.some((j) => j.status === 'running' || j.status === 'queued');
      if (idleMs < 45_000 || sinceLastProbe < 10 * 60_000 || sending || hasRunningJob) return;

      idleProbeCooldownRef.current = Date.now();
      const domains: SpecialistDomain[] = ['code_git', 'research_legal', 'studio_creative'];
      const pickedDomain = domains[Math.floor(Math.random() * domains.length)];
      void fetch('/api/jarvis/calibrate-idle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: pickedDomain }),
      })
        .then((r) => r.json())
        .then(
          (res: {
            ok?: boolean;
            domain?: SpecialistDomain;
            probe?: {
              tested?: boolean;
              modelId?: string;
              providerId?: string;
              providerLabel?: string;
              latencyMs?: number;
              succeeded?: boolean;
            } | null;
          }) => {
            if (
              res.ok &&
              res.probe &&
              res.probe.tested &&
              res.probe.modelId &&
              res.probe.providerId &&
              res.domain
            ) {
              void persistModelTelemetry({
                domain: res.domain,
                modelId: res.probe.modelId,
                providerId: res.probe.providerId,
                providerLabel: res.probe.providerLabel,
                latencyMs: res.probe.latencyMs,
                succeeded: res.probe.succeeded,
              });
            }
          }
        )
        .catch(() => {});
    }, 30_000);
    return () => clearInterval(id);
  }, [backgroundJobs, persistModelTelemetry, sending]);

  const handleSelectThread = (threadId: string) => {
    const found = chatThreads.find((t) => t.id === threadId);
    if (!found) return;
    setActiveThreadId(found.id);
    setMessages(found.messages.length > 0 ? found.messages : [INITIAL_MESSAGE]);
  };

  const handleCreateThread = async () => {
    await persistCurrentEpisode(messages);
    sessionEpisodeIdRef.current = `ep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    sessionEpisodeIsNewRef.current = true;
    lastArchivedCountRef.current = 0;

    const newId = `thread_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
    const now = new Date().toISOString();
    const freshMessages = [INITIAL_MESSAGE];
    setChatThreads((prev) =>
      [
        {
          id: newId,
          title: 'Nova Conversa',
          messages: freshMessages,
          createdAt: now,
          updatedAt: now,
        },
        ...prev,
      ].slice(0, 40)
    );
    setActiveThreadId(newId);
    setMessages(freshMessages);
  };

  const handleDeleteThread = (threadId: string) => {
    if (chatThreads.length <= 1) return;
    const remaining = chatThreads.filter((t) => t.id !== threadId);
    setChatThreads(remaining);
    if (activeThreadId === threadId && remaining[0]) {
      setActiveThreadId(remaining[0].id);
      setMessages(remaining[0].messages);
    }
  };

  const handleResetSession = async () => {
    await handleCreateThread();
    setPendingModelSwitch(null);
    setPendingAlternativeRoute(null);
    setActiveStudioDeliverable(null);
    setLiveScreenMonitor(false);
    setProposedActions([]);
    setMissions([]);
    setLiveInputSubtitle('');
    setLiveOutputSubtitle('');
    setUiNotice(null);
  };

  const pendingEvoCount = evolutionProposals.filter((e) => e.status === 'pending').length;
  const pendingSectorCount = evolutionSectors.filter((s) => s.status === 'pending').length;
  const pendingCount =
    proposedActions.filter((a) => a.status === 'pending').length +
    missions.filter((m) => m.status === 'awaiting_concession' || m.status === 'paused_quota').length +
    pendingEvoCount +
    pendingSectorCount;

  return (
    <div className="flex min-h-screen flex-col bg-[#080B12] text-slate-100">
      {/* Top Bar (Strict 3-zone contract) */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-8 border-b border-white/[0.06] bg-[#080B12] px-6 py-3.5">
        <button
          type="button"
          onClick={() => setActiveTab('command')}
          className="font-display text-lg font-bold tracking-tight text-slate-100 transition-opacity hover:opacity-85 whitespace-nowrap shrink-0"
        >
          Jarvis
        </button>

        <nav className="flex items-center gap-7 overflow-x-auto text-sm font-medium text-slate-400">
          <button
            type="button"
            onClick={() => setActiveTab('command')}
            className={`transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'command'
                ? 'text-slate-100 underline decoration-amber-400 decoration-2 underline-offset-8'
                : 'hover:text-slate-200'
            }`}
          >
            Comando
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'chat'
                ? 'text-slate-100 underline decoration-amber-400 decoration-2 underline-offset-8'
                : 'hover:text-slate-200'
            }`}
          >
            Chat
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('cerebro')}
            className={`transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'cerebro'
                ? 'text-slate-100 underline decoration-amber-400 decoration-2 underline-offset-8'
                : 'hover:text-slate-200'
            }`}
          >
            Cérebro
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('modules')}
            className={`transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'modules'
                ? 'text-slate-100 underline decoration-amber-400 decoration-2 underline-offset-8'
                : 'hover:text-slate-200'
            }`}
          >
            MCP &amp; Módulos
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('agent')}
            className={`transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'agent'
                ? 'text-slate-100 underline decoration-amber-400 decoration-2 underline-offset-8'
                : 'hover:text-slate-200'
            }`}
          >
            Agente PC
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('permissions')}
            className={`transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'permissions'
                ? 'text-slate-100 underline decoration-amber-400 decoration-2 underline-offset-8'
                : 'hover:text-slate-200'
            }`}
          >
            Permissões
          </button>
        </nav>

        <div className="shrink-0">
          <button
            type="button"
            onClick={() =>
              !user && authReady
                ? handleSignInGoogle()
                : agentStatus.connected
                  ? handleResetSession()
                  : downloadLocalAgentZip(window.location.href, aiStudioAppUrl)
            }
            className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors duration-150 hover:bg-amber-400 whitespace-nowrap shrink-0"
          >
            {!user && authReady
              ? 'Entrar com Google'
              : agentStatus.connected
                ? 'Nova Sessão'
                : 'Baixar Agente'}
          </button>
        </div>
      </header>

      {geminiConfigNotice && !geminiBannerDismissed && (
        <div className="mx-6 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-400/40 bg-amber-500/12 px-4 py-2.5 text-xs text-amber-100">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div className="flex flex-col gap-0.5">
              <span className="font-semibold text-amber-200">
                GEMINI_API_KEY não configurada neste ambiente
              </span>
              <span className="text-amber-100/90">{geminiConfigNotice}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setGeminiBannerDismissed(true)}
            className="rounded p-1 text-amber-300 hover:bg-amber-400/15 hover:text-amber-100"
            aria-label="Fechar aviso de chave Gemini"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {cloudWorkerStatus && !cloudWorkerStatus.offlineAutomationReady && (
        <div className="mx-6 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-400/40 bg-amber-500/12 px-4 py-2.5 text-xs text-amber-100">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div className="flex flex-col gap-0.5">
              <span className="font-semibold text-amber-200">
                Automação com aba fechada INATIVA
              </span>
              <span className="text-amber-100/90">{cloudWorkerStatus.diagnosticMessage}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActiveTab('cerebro')}
            className="rounded-md border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-[11px] font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 whitespace-nowrap shrink-0"
          >
            Ver diagnóstico no Cérebro
          </button>
        </div>
      )}

      {authDomainNotice && (
        <div className="mx-6 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-400/35 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-100">
          <div className="flex flex-col gap-0.5">
            <span className="font-semibold text-amber-300">
              Aviso não-bloqueante do Firebase Auth (auth/unauthorized-domain)
            </span>
            <span className="text-amber-100/90">{authDomainNotice.message}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <InlineCopyButton
              text={authDomainNotice.hostname}
              label={`Copiar domínio (${authDomainNotice.hostname})`}
            />
            <button
              type="button"
              onClick={() => setAuthDomainNotice(null)}
              className="rounded p-1 text-amber-300 hover:bg-amber-400/15 hover:text-amber-100"
              aria-label="Fechar aviso de domínio Firebase"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {activeTab === 'command' && (
        <main className="relative flex h-[calc(100vh-61px)] min-h-[540px] flex-1 flex-col overflow-hidden bg-[#080B12]">
          {/* Minimal Top Cockpit Strip (no backdrop-blur over WebGL) */}
          <div className="relative z-20 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] bg-[#0D121D] px-6 py-2.5">
            <div className="flex flex-wrap items-center gap-2.5 text-xs text-slate-400">
              <span
                className={
                  voiceState === 'speaking'
                    ? 'font-medium text-amber-300'
                    : voiceState === 'listening'
                      ? 'font-medium text-cyan-300'
                      : voiceState === 'standby_wake'
                        ? 'font-medium text-emerald-300'
                        : voiceState === 'paused'
                          ? 'font-medium text-slate-200'
                          : 'text-slate-400'
                }
              >
                {needsMicGesture && voiceState === 'standby_wake'
                  ? agentStatus.connected && agentStatus.wakeListenerActive
                    ? 'Escuta Windows SAPI ativa ("Jarvis") · Clique p/ mic do navegador'
                    : 'Clique em qualquer lugar para armar escuta "Jarvis"'
                  : voiceState === 'disconnected' && agentStatus.connected && agentStatus.wakeListenerActive
                    ? 'Escuta Windows SAPI ativa ("Jarvis")'
                    : VOICE_STATE_LABEL[voiceState]}
              </span>
              <span aria-hidden="true">·</span>
              <span className={agentStatus.connected ? 'text-emerald-400' : 'text-slate-400'}>
                {agentStatus.connected ? `PC: ${agentStatus.hostname}` : 'Agente PC offline'}
              </span>
              {agentStatus.connected && typeof agentStatus.ramFreeGb === 'number' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`font-mono tabular-nums ${
                      agentStatus.hardwareTier === 'red'
                        ? 'text-rose-400'
                        : agentStatus.hardwareTier === 'yellow'
                          ? 'text-amber-300'
                          : 'text-emerald-300'
                    }`}
                  >
                    RAM {agentStatus.ramFreeGb.toFixed(1)}/{(agentStatus.ramTotalGb || 8).toFixed(0)} GB
                    {typeof agentStatus.diskFreeGb === 'number'
                      ? ` · Disco ${agentStatus.diskFreeGb.toFixed(0)} GB`
                      : ''}
                  </span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                Cérebro: {memories.length} memórias · {skills.length} skills · {episodes.length} episódios
              </span>
              {activeMcpTools.length > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-cyan-300 tabular-nums">
                    {activeMcpTools.length} MCP ativo{activeMcpTools.length === 1 ? '' : 's'}
                  </span>
                </>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {ghostLoopRunning && (
                <button
                  type="button"
                  onClick={handleStopChainedGhostPilot}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap shrink-0"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Parar Ghost Pilot
                  {ghostLoopProgress ? (
                    <span className="font-mono text-[11px] tabular-nums">
                      ({ghostLoopProgress.step}/{ghostLoopProgress.maxSteps})
                    </span>
                  ) : null}
                </button>
              )}

              <select
                aria-label="Workspace ativo do Cérebro"
                value={activeWorkspaceId}
                onChange={(e) => handleSelectWorkspace(e.target.value)}
                className="h-8 rounded-lg border border-white/[0.08] bg-[#131A29] px-3 text-xs font-medium text-slate-200 transition-colors focus:border-amber-400/60 focus:outline-none"
              >
                <option value="global">Workspace: Global</option>
                {workspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>
                    Projeto: {ws.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Política de escuta de voz"
                value={voiceListenPolicy}
                onChange={(e) => {
                  const next = e.target.value as VoiceListenPolicy;
                  manualVoiceStopRef.current = false;
                  setVoiceListenPolicy(next);
                  if (next === 'manual') {
                    stopLiveVoice(true);
                  }
                }}
                className="h-8 rounded-lg border border-white/[0.08] bg-[#131A29] px-3 text-xs font-medium text-slate-200 transition-colors focus:border-cyan-400/60 focus:outline-none"
              >
                <option value="wake_standby">Escuta: Palavra &ldquo;Jarvis&rdquo;</option>
                <option value="always_connected">Escuta: Sempre Aberta</option>
                <option value="manual">Escuta: Manual</option>
              </select>

              <select
                aria-label="Modo cognitivo do Jarvis"
                value={cognitiveMode}
                onChange={(e) =>
                  handleUpdateSettings({ cognitiveMode: e.target.value as CognitiveMode })
                }
                className="h-8 rounded-lg border border-white/[0.08] bg-[#131A29] px-3 text-xs font-medium text-slate-200 transition-colors focus:border-amber-400/60 focus:outline-none"
              >
                <option value="balanced">Cognição: Equilibrado</option>
                <option value="rigorous">Cognição: Rigor Verificado</option>
                <option value="creative">Cognição: Fora da Caixa</option>
                <option value="multi_ai">Cognição: Multi-IA Nuvem</option>
              </select>

              {agentStatus.connected && (
                <>
                  <button
                    type="button"
                    onClick={() => void handleCaptureHdNow(false)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#131A29] px-3 text-xs font-medium text-slate-200 transition-colors hover:bg-[#192235] whitespace-nowrap shrink-0"
                  >
                    <Eye className="h-3.5 w-3.5 text-cyan-400" />
                    Ver Tela HD
                  </button>
                  <button
                    type="button"
                    onClick={() => setLiveScreenMonitor((v) => !v)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      liveScreenMonitor
                        ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
                        : 'border-white/[0.08] bg-[#131A29] text-slate-200 hover:bg-[#192235]'
                    }`}
                  >
                    {liveScreenMonitor ? (
                      <>
                        <EyeOff className="h-3.5 w-3.5" />
                        Monitorar: Ativo
                      </>
                    ) : (
                      <>
                        <Eye className="h-3.5 w-3.5" />
                        Monitorar Ao Vivo
                      </>
                    )}
                  </button>
                </>
              )}

              <button
                type="button"
                disabled={briefingLoading}
                onClick={() => void handleFetchDailyBriefing(false)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#131A29] px-3 text-xs font-medium text-slate-200 transition-colors hover:bg-[#192235] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Newspaper className="h-3.5 w-3.5 text-cyan-400" />
                {briefingLoading ? 'Briefing...' : 'Briefing'}
              </button>

              <input
                ref={videoInputRef}
                type="file"
                accept="video/*"
                onChange={(e) => void handleVideoFileSelected(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={analyzingVideo}
                onClick={() => videoInputRef.current?.click()}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#131A29] px-3 text-xs font-medium text-slate-200 transition-colors hover:bg-[#192235] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Film className="h-3.5 w-3.5 text-amber-400" />
                {analyzingVideo ? 'Lendo vídeo...' : 'Analisar Vídeo'}
              </button>

              <button
                type="button"
                aria-expanded={leftDrawerOpen}
                onClick={() => setLeftDrawerOpen((v) => !v)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
                  leftDrawerOpen
                    ? 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200'
                    : 'border-white/[0.08] bg-[#131A29] text-slate-200 hover:bg-[#192235]'
                }`}
              >
                <MessageSquare className="h-3.5 w-3.5" />
                Diálogo
                <span className="font-mono text-[11px] opacity-75 tabular-nums">
                  ({messages.length})
                </span>
              </button>

              <button
                type="button"
                aria-expanded={rightDrawerOpen}
                onClick={() => setRightDrawerOpen((v) => !v)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors duration-150 whitespace-nowrap shrink-0 ${
                  pendingCount > 0
                    ? 'border-amber-400/50 bg-amber-500/15 text-amber-200'
                    : rightDrawerOpen
                      ? 'border-amber-400/35 bg-amber-500/10 text-amber-200'
                      : 'border-white/[0.08] bg-[#131A29] text-slate-200 hover:bg-[#192235]'
                }`}
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                Concessão
                <span className="font-mono text-[11px] tabular-nums">({pendingCount})</span>
              </button>

              <button
                type="button"
                onClick={handlePickBrowserFolder}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#131A29] px-3 text-xs font-medium text-slate-200 transition-colors duration-150 hover:bg-[#192235] whitespace-nowrap shrink-0"
              >
                <FolderOpen className="h-3.5 w-3.5 text-amber-400" />
                {browserFolderHandle ? browserFolderHandle.name : 'Pasta'}
              </button>

              <PWAInstallButton compact />

              <button
                type="button"
                onClick={handleResetSession}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#131A29] px-3 text-xs font-medium text-slate-300 transition-colors duration-150 hover:bg-[#192235] whitespace-nowrap shrink-0"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Limpar
              </button>
            </div>
          </div>

          {reminders
            .filter((r) => r.status === 'pending_permission')
            .slice(0, 1)
            .map((rem) => (
              <div
                key={rem.id}
                className="relative z-20 mx-6 mt-3 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-cyan-400/35 bg-cyan-500/10 px-4 py-2 text-xs text-cyan-100"
              >
                <span className="inline-flex items-center gap-2 font-medium">
                  <Bell className="h-3.5 w-3.5 text-cyan-300" />
                  Senhor, tenho um recado para o senhor. Posso falar agora?
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleVoiceOrTextConfirmation()}
                    className="rounded-md bg-cyan-400 px-3 py-1 text-[11px] font-semibold text-slate-950 hover:bg-cyan-300"
                  >
                    Pode falar
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setReminders((prev) =>
                        prev.map((r) => (r.id === rem.id ? { ...r, status: 'dismissed' } : r))
                      );
                      if (user && !rem.id.startsWith('local_rem_')) {
                        void deleteReminder(user.uid, rem.id).catch(() => {});
                      }
                    }}
                    className="rounded-md border border-white/[0.12] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/[0.06]"
                  >
                    Agora não
                  </button>
                </div>
              </div>
            ))}

          {uiNotice && (
            <div className="relative z-20 mx-6 mt-3 flex items-center justify-between gap-3 rounded-lg border border-amber-400/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
              <span>{uiNotice}</span>
              <button
                type="button"
                onClick={() => setUiNotice(null)}
                className="text-amber-300 hover:text-amber-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Central Unobstructed 3D Holographic Orb Stage + Retractable Drawers */}
          <div className="relative flex-1 overflow-hidden">
            <JarvisOrb3D
              voiceState={voiceState}
              visualTheme={visualTheme}
              inputLevelRef={inputLevelRef}
              outputLevelRef={outputLevelRef}
            />

            {(liveInputSubtitle || liveOutputSubtitle) && (
              <div className="pointer-events-none absolute right-6 bottom-5 left-6 z-10 flex flex-col items-center gap-1.5 text-center">
                {liveInputSubtitle && (
                  <p className="max-w-2xl rounded-lg border border-white/[0.08] bg-[#0D121D]/95 px-3.5 py-1.5 text-xs text-cyan-200">
                    Você: {liveInputSubtitle}
                  </p>
                )}
                {liveOutputSubtitle && (
                  <p className="max-w-2xl rounded-lg border border-white/[0.08] bg-[#0D121D]/95 px-3.5 py-1.5 text-xs text-amber-200">
                    Jarvis: {liveOutputSubtitle}
                  </p>
                )}
              </div>
            )}

            {/* Left Retractable Drawer: Dialogue, Citations & Reasoning */}
            <aside
              className={`absolute inset-y-0 left-0 z-20 flex w-full max-w-[440px] flex-col border-r border-white/[0.07] bg-[#0D121D] transition-transform duration-300 ease-out ${
                leftDrawerOpen ? 'translate-x-0' : '-translate-x-full pointer-events-none'
              }`}
            >
              <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-100">
                    Diálogo &amp; Fontes Verificadas
                  </h2>
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Modo {COGNITIVE_MODE_LABEL[cognitiveMode]} ·{' '}
                    {openRoutingPriority === 'open_ceiling_first'
                      ? 'Adaptativo Máximo'
                      : openRoutingPriority === 'auto_domain'
                        ? 'Auto por Domínio'
                        : 'Gemini Primeiro'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLeftDrawerOpen(false)}
                  title="Recolher diálogo para focar no Orbe"
                  className="rounded-lg p-1.5 text-slate-400 transition-colors hover:bg-white/[0.05] hover:text-slate-100"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="border-b border-white/[0.06] bg-[#0B0F19] px-5 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-expanded={quotaPanelOpen}
                    onClick={() => setQuotaPanelOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 text-left text-[11px] font-medium text-slate-300 transition-colors hover:text-slate-100"
                  >
                    <span>Bancada Nuvem &amp; Cotas</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-cyan-300 tabular-nums">
                      {cloudProviders.filter((p) => p.configured).length}/
                      {cloudProviders.length || 5} ativos
                    </span>
                    {quotaPanelOpen ? (
                      <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={refreshingProviders}
                    onClick={() => void fetchCloudProviders(true)}
                    title="Reconsultar catálogos gratuitos"
                    className="inline-flex items-center gap-1 rounded-md border border-white/[0.08] bg-[#131A29] px-2 py-1 text-[11px] text-slate-300 transition-colors hover:bg-white/[0.06] disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`h-3 w-3 ${refreshingProviders ? 'animate-spin' : ''}`}
                    />
                    <span>Atualizar</span>
                  </button>
                </div>

                {quotaPanelOpen && (
                  <div className="mt-2.5 space-y-1.5">
                    {cloudProviders.map((prov) => (
                      <div
                        key={prov.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#131A29] px-3 py-2 text-[11px]"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium text-slate-200 truncate">
                              {prov.name.replace(/\s*\([^)]*\)/, '')}
                            </span>
                            {prov.activeCeilingModel && (
                              <>
                                <span aria-hidden="true" className="text-slate-500">
                                  ·
                                </span>
                                <span className="truncate font-mono text-[10px] text-cyan-300">
                                  {prov.activeCeilingModel.split('/').pop()}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <span
                          className={`shrink-0 font-mono text-[10px] tabular-nums ${
                            !prov.configured
                              ? 'text-slate-500'
                              : prov.status === 'cooldown'
                                ? 'text-amber-400'
                                : 'text-emerald-400'
                          }`}
                        >
                          {!prov.configured
                            ? 'Sem chave'
                            : prov.status === 'cooldown'
                              ? `Pausa ${prov.cooldownRemainingSec}s`
                              : 'Pronto'}
                        </span>
                      </div>
                    ))}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <p className="text-[10px] text-slate-500">
                        Família:{' '}
                        <span className="font-mono text-slate-300">
                          {preferredOpenFamily === 'auto'
                            ? 'Automático (Jarvis Decide)'
                            : preferredOpenFamily}
                        </span>
                      </p>
                      {cloudProviders.some((p) => p.id !== 'gemini' && !p.configured) && (
                        <button
                          type="button"
                          onClick={() => {
                            setLeftDrawerOpen(false);
                            setActiveTab('modules');
                          }}
                          className="text-[11px] font-medium text-amber-300 transition-colors hover:text-amber-200 whitespace-nowrap"
                        >
                          Ativar chaves gratuitas (1 min)
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex-1 space-y-4 overflow-y-auto p-5">
                {messages.map((msg) => {
                  const linkedBrowserActions = (msg.proposedActionIds || [])
                    .map((id) => proposedActions.find((a) => a.id === id))
                    .filter(
                      (a): a is ProposedAction =>
                        Boolean(a && a.category === 'browser' && a.status === 'executed')
                    );
                  const copyBlocks = parseInlineCopyBlocks(msg);

                  return (
                    <div
                      key={msg.id}
                      className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      <div
                        className={`max-w-[92%] rounded-xl border px-4 py-3 ${
                          msg.role === 'user'
                            ? 'border-amber-400/25 bg-amber-500/[0.08] text-slate-100'
                            : 'border-white/[0.07] bg-[#131A29] text-slate-200'
                        }`}
                      >
                        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-slate-200">
                              {msg.role === 'user' ? 'Você' : 'Jarvis'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {new Date(msg.timestamp).toLocaleTimeString('pt-BR', {
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                            {msg.isLiveTranscript && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-cyan-300">Voz ao vivo</span>
                              </>
                            )}
                            {msg.providerLabel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-slate-400">{msg.providerLabel}</span>
                              </>
                            )}
                            {msg.specialistLabel && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-cyan-300">{msg.specialistLabel}</span>
                              </>
                            )}
                          </div>
                          <InlineCopyButton text={msg.text} label="Copiar" />
                        </div>

                        <p className="whitespace-pre-wrap text-xs leading-relaxed sm:text-sm">
                          {msg.text
                            .replace(
                              /\[BLOCO COPI[ÁA]VEL(?:\s*:[^\]]*)?\][\s\S]*?\[\/BLOCO COPI[ÁA]VEL\]/gi,
                              ''
                            )
                            .trim() || msg.text}
                        </p>

                        {msg.shoppingDeals && msg.shoppingDeals.length > 0 && (
                          <div className="mt-3 space-y-2 border-t border-white/[0.06] pt-2.5">
                            <p className="text-[11px] font-semibold text-amber-300">
                              Ofertas Verificadas (Campo Maior - PI)
                            </p>
                            {msg.shoppingDeals.map((deal, dIdx) => (
                              <div
                                key={`${deal.url}_${dIdx}`}
                                className={`rounded-lg border p-2.5 text-xs ${
                                  deal.isBestValue
                                    ? 'border-emerald-400/40 bg-emerald-950/20'
                                    : 'border-white/[0.08] bg-[#0D121D]'
                                }`}
                              >
                                <div className="flex items-center justify-between gap-2 text-[11px]">
                                  <span className="font-semibold text-cyan-300">{deal.store}</span>
                                  <span className="font-mono font-bold text-amber-300 tabular-nums">
                                    {deal.priceText}
                                  </span>
                                </div>
                                <p className="mt-1 font-medium text-slate-100 line-clamp-2">
                                  {deal.title}
                                </p>
                                <div className="mt-1.5 flex items-center justify-between gap-2">
                                  <a
                                    href={deal.url}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 text-[11px] text-sky-300 hover:text-sky-200"
                                  >
                                    <span>Abrir oferta</span>
                                    <ExternalLink className="h-3 w-3" />
                                  </a>
                                  <InlineCopyButton
                                    text={`${deal.title} — ${deal.store} — ${deal.priceText}\n${deal.url}`}
                                    label="Copiar oferta"
                                  />
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        {copyBlocks.length > 0 && (
                          <div className="mt-3 space-y-2 border-t border-white/[0.06] pt-2.5">
                            {copyBlocks.map((blk) => (
                              <CopyableBlockCard
                                key={blk.id}
                                label={blk.label}
                                content={blk.content}
                                language={blk.language}
                              />
                            ))}
                          </div>
                        )}

                        {msg.modelSwitchProposal &&
                          pendingModelSwitch?.id === msg.modelSwitchProposal.id && (
                            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5">
                              <button
                                type="button"
                                onClick={() => void sendMessageToJarvis('Sim, pode trocar')}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-[11px] font-semibold text-slate-950 transition-colors hover:bg-amber-400"
                              >
                                Aceitar troca ({msg.modelSwitchProposal.recommendedLabel})
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void sendMessageToJarvis('Não, mantém o que eu pedi')
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0D121D] px-3 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.06]"
                              >
                                Manter {msg.modelSwitchProposal.requestedLabel}
                              </button>
                            </div>
                          )}

                        {msg.alternativeRouteProposal &&
                          pendingAlternativeRoute?.id === msg.alternativeRouteProposal.id && (
                            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5">
                              <button
                                type="button"
                                onClick={() => void sendMessageToJarvis('Sim, roteia agora')}
                                className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-500 px-3 py-1.5 text-[11px] font-semibold text-slate-950 transition-colors hover:bg-cyan-400"
                              >
                                Autorizar Rota ({msg.alternativeRouteProposal.openAlternativeLabel})
                              </button>
                              <button
                                type="button"
                                onClick={() => void sendMessageToJarvis('Não, cancela')}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#0D121D] px-3 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.06]"
                              >
                                Cancelar
                              </button>
                            </div>
                          )}

                        {msg.studioDeliverable && (
                          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-white/[0.06] pt-2.5">
                            <button
                              type="button"
                              onClick={() => setActiveStudioDeliverable(msg.studioDeliverable!)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 text-[11px] font-semibold text-amber-200 transition-colors hover:bg-amber-500/25"
                            >
                              <Sparkles className="h-3.5 w-3.5" />
                              Abrir no Estúdio ({msg.studioDeliverable.title})
                            </button>
                          </div>
                        )}

                        {msg.crossReview?.enabled && (
                          <div className="mt-2.5 border-t border-white/[0.06] pt-2 text-[11px] text-slate-400">
                            <span
                              className={
                                msg.crossReview.passed
                                  ? 'text-emerald-400 font-medium'
                                  : 'text-amber-300 font-medium'
                              }
                            >
                              Revisor Cruzado ({msg.crossReview.reviewerLabel} ·{' '}
                              {msg.crossReview.qualityScore}/10)
                            </span>
                            {msg.crossReview.summaryNote && (
                              <span>: {msg.crossReview.summaryNote}</span>
                            )}
                          </div>
                        )}

                        {Array.isArray(msg.sources) && msg.sources.length > 0 && (
                          <div className="mt-3 border-t border-white/[0.06] pt-2.5">
                            <p className="text-[11px] font-medium text-cyan-300">
                              Fontes verificadas na web:
                            </p>
                            <div className="mt-1.5 flex flex-col gap-1">
                              {msg.sources.slice(0, 6).map((src) => (
                                <a
                                  key={src.uri}
                                  href={src.uri}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 text-[11px] text-sky-300 hover:text-sky-200"
                                >
                                  <ExternalLink className="h-3 w-3 shrink-0" />
                                  <span className="truncate">{src.title || src.uri}</span>
                                </a>
                              ))}
                            </div>
                          </div>
                        )}

                        {linkedBrowserActions.map((ba) =>
                          isSafeHttpUrl(ba.args.resolvedUrl) ? (
                            <div key={ba.id} className="mt-3 border-t border-white/[0.06] pt-2.5">
                              <a
                                href={ba.args.resolvedUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-2 rounded-lg bg-sky-500/20 px-3.5 py-1.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/30"
                              >
                                <span>Abrir no YouTube / Chrome</span>
                                <ExternalLink className="h-3.5 w-3.5" />
                              </a>
                            </div>
                          ) : null
                        )}
                      </div>
                    </div>
                  );
                })}

                {sending && (
                  <div className="flex justify-start">
                    <div className="rounded-xl border border-white/[0.07] bg-[#131A29] px-4 py-2.5 text-xs text-slate-400">
                      Jarvis está raciocinando e verificando fontes...
                    </div>
                  </div>
                )}

                {messages.length <= 2 && (
                  <div className="space-y-2 border-t border-white/[0.06] pt-3.5">
                    <p className="text-[11px] font-medium text-slate-400">Sugestões para começar:</p>
                    <div className="flex flex-col gap-2">
                      {QUICK_PROMPTS.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => sendMessageToJarvis(q)}
                          className="rounded-lg border border-white/[0.07] bg-[#131A29] px-3.5 py-2.5 text-left text-xs text-slate-300 transition-colors hover:border-amber-400/35 hover:text-amber-200"
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div ref={chatEndRef} />
              </div>
            </aside>

            {/* Right Retractable Drawer: Concession / Approval Queue */}
            <div
              className={`absolute inset-y-0 right-0 z-20 flex w-full max-w-[430px] flex-col border-l border-white/[0.07] bg-[#0D121D] transition-transform duration-300 ease-out ${
                rightDrawerOpen ? 'translate-x-0' : 'translate-x-full pointer-events-none'
              }`}
            >
              <div className="flex items-center justify-end border-b border-white/[0.06] px-4 py-2.5">
                <button
                  type="button"
                  onClick={() => setRightDrawerOpen(false)}
                  className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs text-slate-400 transition-colors hover:bg-white/[0.05] hover:text-slate-100"
                >
                  <span>Recolher Fila</span>
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="flex-1 overflow-hidden">
                <ApprovalQueuePanel
                  actions={proposedActions}
                  missions={missions}
                  evolutionProposals={evolutionProposals}
                  evolutionSectors={evolutionSectors}
                  agentConnected={agentStatus.connected}
                  browserFolderName={browserFolderHandle?.name ?? null}
                  executingId={executingId}
                  runningMissionId={runningMissionId}
                  visualTheme={visualTheme}
                  defaultMissionCycles={defaultMissionCycles}
                  ghostPilotMaxSteps={ghostPilotMaxSteps}
                  ghostLoopRunning={ghostLoopRunning}
                  ghostLoopProgress={ghostLoopProgress}
                  onApprove={handleApproveAction}
                  onDeny={handleDenyAction}
                  onStartMission={handleStartMission}
                  onResumeMission={handleResumeMission}
                  onDenyMission={handleDenyMission}
                  onOpenBlenderGui={handleOpenBlenderGui}
                  onOpenAgentSetup={() => setActiveTab('agent')}
                  onLocateOnScreenshot={handleLocateOnScreenshot}
                  onStartChainedGhostPilot={handleStartChainedGhostPilot}
                  onStopChainedGhostPilot={handleStopChainedGhostPilot}
                  onChangeGhostPilotMaxSteps={(n) =>
                    void handleUpdateSettings({ ghostPilotMaxSteps: n })
                  }
                  onCropScreenshot={() => void handleCaptureHdNow(true)}
                  onApproveEvolution={(evo) => void handleApproveEvolution(evo)}
                  onRejectEvolution={(evo) => void handleRejectEvolution(evo)}
                  onApproveEvolutionSector={(sec) => void handleApproveEvolutionSector(sec)}
                  onRejectEvolutionSector={(sec) => void handleRejectEvolutionSector(sec)}
                />
              </div>
            </div>
          </div>

          {/* Unified Bottom Live Voice & Command Dock */}
          <div className="relative z-20 border-t border-white/[0.06] bg-[#0D121D] px-6 py-3">
            <div className="mx-auto mb-2 flex max-w-4xl items-center justify-between text-[11px] text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <Shield className="h-3 w-3 text-amber-400" />
                Concessão obrigatória ativa · {COGNITIVE_MODE_LABEL[cognitiveMode]} · Escuta{' '}
                {vadSensitivity === 'fast'
                  ? 'Ágil'
                  : vadSensitivity === 'reflective'
                    ? 'Reflexiva'
                    : 'Natural'}
              </span>
              <button
                type="button"
                onClick={() => setDockCollapsed((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] text-slate-400 transition-colors hover:bg-white/[0.05] hover:text-slate-200"
              >
                {dockCollapsed ? (
                  <>
                    <ChevronUp className="h-3.5 w-3.5" />
                    Expandir Comando
                  </>
                ) : (
                  <>
                    <ChevronDown className="h-3.5 w-3.5" />
                    Recolher Comando
                  </>
                )}
              </button>
            </div>

            {backgroundJobs
              .filter((j) => j.status === 'running' || j.status === 'queued')
              .slice(0, 2)
              .map((job) => (
                <div
                  key={job.id}
                  className="mx-auto mb-2.5 max-w-4xl rounded-lg border border-cyan-500/25 bg-[#131A29] px-3.5 py-2 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-cyan-200">
                      Pista 2: {job.title}
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                        {job.progressPct}%
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCancelBackgroundJob(job.id)}
                        className="rounded border border-white/[0.1] px-2 py-0.5 text-[10px] text-slate-300 hover:bg-white/[0.06]"
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                    <div
                      className="h-full bg-cyan-400 transition-all duration-300"
                      style={{ width: `${job.progressPct}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">{job.statusText}</p>
                </div>
              ))}

            {ghostLoopRunning && (
              <div className="mx-auto mb-2.5 flex max-w-4xl items-center justify-between gap-3 rounded-lg border border-rose-500/40 bg-rose-950/30 px-4 py-2 text-xs">
                <span className="font-medium text-rose-200 tabular-nums">
                  Ghost Pilot encadeado em execução · Passo {ghostLoopProgress?.step || 1}/
                  {ghostLoopProgress?.maxSteps || ghostPilotMaxSteps}
                  {ghostLoopProgress?.lastAction ? ` · ${ghostLoopProgress.lastAction}` : ''}
                </span>
                <button
                  type="button"
                  onClick={handleStopChainedGhostPilot}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-500 whitespace-nowrap shrink-0"
                >
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Parar Ghost Pilot Agora
                </button>
              </div>
            )}

            {!dockCollapsed && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void sendMessageToJarvis();
                }}
                className="mx-auto flex max-w-4xl flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-[#131A29] p-1.5 sm:flex-nowrap"
              >
                <button
                  type="button"
                  onClick={handleVoiceButtonAction}
                  className={`inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 text-xs font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 ${
                    voiceState === 'disconnected' || voiceState === 'standby_wake'
                      ? 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                      : 'border border-rose-500/50 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                  }`}
                >
                  {voiceState === 'disconnected' || voiceState === 'standby_wake' ? (
                    <>
                      <Phone className="h-4 w-4" />
                      {voiceState === 'standby_wake' ? 'Falar Agora ("Jarvis")' : 'Conversa ao Vivo'}
                    </>
                  ) : (
                    <>
                      <PhoneOff className="h-4 w-4" />
                      Encerrar Voz
                    </>
                  )}
                </button>

                {voiceState !== 'disconnected' && voiceState !== 'standby_wake' && (
                  <button
                    type="button"
                    onClick={toggleHoldPause}
                    className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border px-3.5 text-xs font-semibold transition-colors duration-150 whitespace-nowrap shrink-0 ${
                      isHoldPaused
                        ? 'border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                        : 'border-white/[0.08] bg-[#0D121D] text-slate-200 hover:bg-white/[0.06]'
                    }`}
                  >
                    {isHoldPaused ? (
                      <>
                        <Play className="h-3.5 w-3.5" />
                        Retomar Fala
                      </>
                    ) : (
                      <>
                        <Pause className="h-3.5 w-3.5" />
                        Espera
                      </>
                    )}
                  </button>
                )}

                <input
                  type="text"
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  placeholder={
                    voiceState === 'disconnected' || voiceState === 'standby_wake'
                      ? 'Peça qualquer tarefa, música, busca no YouTube ou diga "Jarvis"...'
                      : 'Chamada ao vivo aberta — fale ou digite sem travar...'
                  }
                  className="h-10 min-w-[200px] flex-1 bg-transparent px-3 text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
                />

                <button
                  type="submit"
                  disabled={!input.trim()}
                  className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-amber-500 px-5 text-xs font-semibold text-slate-950 transition-colors duration-150 hover:bg-amber-400 disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  <Send className="h-4 w-4" />
                  Enviar
                </button>
              </form>
            )}
          </div>
        </main>
      )}

      {activeTab === 'chat' && (
        <main className="flex flex-1 overflow-hidden">
          <ChatModuleView
            threads={chatThreads}
            activeThreadId={activeThreadId}
            messages={messages}
            proposedActions={proposedActions}
            sending={sending}
            voiceState={voiceState}
            cognitiveMode={cognitiveMode}
            input={input}
            quickPrompts={QUICK_PROMPTS}
            onChangeInput={setInput}
            onSendMessage={(txt) => void sendMessageToJarvis(txt)}
            onSelectThread={handleSelectThread}
            onCreateThread={() => void handleCreateThread()}
            onDeleteThread={handleDeleteThread}
            onToggleLiveVoice={handleVoiceButtonAction}
            onOpenStudioDeliverable={(deliv) => setActiveStudioDeliverable(deliv)}
          />
        </main>
      )}

      {activeTab === 'cerebro' && (
        <main className="flex-1 overflow-y-auto">
          <CerebroView
            user={user}
            authReady={authReady}
            memories={memories}
            episodes={episodes}
            skills={skills}
            workspaces={workspaces}
            activeWorkspaceId={activeWorkspaceId}
            defaultWorkspaceId={defaultWorkspaceId}
            scheduledTasks={scheduledTasks}
            evolutionSectors={evolutionSectors}
            cloudWorkerStatus={cloudWorkerStatus}
            personalityMode={personalityMode}
            voiceName={voiceName}
            vadSensitivity={vadSensitivity}
            cognitiveMode={cognitiveMode}
            visualTheme={visualTheme}
            defaultMissionCycles={defaultMissionCycles}
            ghostPilotMaxSteps={ghostPilotMaxSteps}
            openRoutingPriority={openRoutingPriority}
            preferredOpenFamily={preferredOpenFamily}
            crossReviewEnabled={crossReviewEnabled}
            autoEvolutionEnabled={autoEvolutionEnabled}
            dailyBriefingEnabled={dailyBriefingEnabled}
            huntThrottleLevel={huntThrottleLevel}
            savingProfile={savingProfile}
            onSignInGoogle={handleSignInGoogle}
            onSignOut={handleSignOut}
            onUpdateSettings={handleUpdateSettings}
            onAddMemory={handleAddMemory}
            onDeleteMemory={handleDeleteMemory}
            onDeleteEpisode={handleDeleteEpisode}
            onDeleteSkill={handleDeleteSkill}
            onSelectWorkspace={handleSelectWorkspace}
            onCreateWorkspace={handleCreateWorkspace}
            onDeleteWorkspace={handleDeleteWorkspace}
            onCreateScheduledTask={handleCreateScheduledTask}
            onToggleScheduledTask={handleToggleScheduledTask}
            onDeleteScheduledTask={handleDeleteScheduledTask}
            onRunSchedulerTickNow={handleRunSchedulerTickNow}
            onCreateEvolutionSector={handleCreateEvolutionSector}
            onApproveEvolutionSector={handleApproveEvolutionSector}
            onRejectEvolutionSector={handleRejectEvolutionSector}
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
          />
        </main>
      )}

      {activeTab === 'modules' && (
        <main className="flex-1 overflow-y-auto">
          <ModulesView
            mcpServers={mcpServers}
            activeMcpIds={activeMcpIds}
            agentConnected={agentStatus.connected}
            agentUrl={agentUrl}
            agentToken={agentToken}
            pendingEvolutionCount={pendingEvoCount}
            disabledModules={disabledModules}
            onToggleModuleEnabled={handleToggleModuleEnabled}
            onRunGitHubEvolutionScan={handleRunGitHubEvolutionScan}
            onOpenApprovals={() => {
              setActiveTab('command');
              setRightDrawerOpen(true);
            }}
            onRunPrompt={(prompt) => sendMessageToJarvis(prompt)}
            onAddMcpServer={handleAddMcpServer}
            onUpdateDiscoveredTools={handleUpdateDiscoveredTools}
            onToggleMcpEnabled={handleToggleMcpEnabled}
            onDeleteMcpServer={handleDeleteMcpServer}
          />
        </main>
      )}

      {activeTab === 'agent' && (
        <main className="flex-1 overflow-y-auto">
          <LocalAgentView
            agentUrl={agentUrl}
            agentToken={agentToken}
            aiStudioAppUrl={aiStudioAppUrl}
            agentStatus={agentStatus}
            checkingAgent={checkingAgent}
            syncingAiStudioUrl={syncingAiStudioUrl}
            togglingWake={togglingWake}
            scanningDrives={scanningDrives}
            browserFolderName={browserFolderHandle?.name ?? null}
            browserFolderEntries={browserFolderEntries}
            onChangeUrl={setAgentUrl}
            onChangeToken={setAgentToken}
            onChangeAiStudioAppUrl={setAiStudioAppUrl}
            onSyncAiStudioAppUrl={() => void handleSyncAiStudioAppUrl()}
            onTestConnection={() => void handleTestAgentConnection(false)}
            onScanDrives={() => void handleScanDrives(false)}
            onToggleWindowsWake={(enabled) => void handleToggleWindowsWake(enabled)}
            onPickBrowserFolder={handlePickBrowserFolder}
          />
        </main>
      )}

      {activeTab === 'permissions' && (
        <main className="flex-1 overflow-y-auto">
          <PermissionsAuditView
            policy={policy}
            auditLog={auditLog}
            onTogglePolicy={(key) =>
              setPolicy((prev) => ({
                ...prev,
                [key]: !prev[key],
              }))
            }
          />
        </main>
      )}

      <StudioPreviewModal
        deliverable={activeStudioDeliverable}
        agentConnected={agentStatus.connected}
        onClose={() => setActiveStudioDeliverable(null)}
        onSendBlenderScriptToConcession={handleSendBlenderScriptToConcession}
        onSendFfmpegToConcession={handleSendFfmpegToConcession}
      />

      <OfflineIndicator />
    </div>
  );
}
