import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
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
import {
  detectInitialAiStudioAppUrl,
  downloadLocalAgentZip,
  isValidAiStudioAppUrl,
} from './lib/agentPackage';
import {
  appendAuditLog,
  createReminder,
  deleteCerebroMemory,
  deleteEpisode,
  deleteMcpServer,
  deleteReminder,
  deleteSkill,
  ensureUserProfile,
  loadAuditLogs,
  loadCerebroMemories,
  loadEpisodes,
  loadEvolutionProposals,
  loadMcpServers,
  loadModelRankings,
  loadReminders,
  loadSkills,
  retrieveRelevantRecall,
  saveCerebroMemory,
  saveEvolutionProposal,
  saveMcpServer,
  saveModelRanking,
  saveValidatedSkill,
  toggleMcpServerEnabled,
  updateEvolutionProposalStatus,
  updateReminderStatus,
  updateUserProfileSettings,
  upsertConversationEpisode,
} from './lib/cerebroStore';
import { auth, googleProvider } from './lib/firebase';
import {
  computeRmsLevel,
  createMicCapture,
  float32ToPcm16Base64,
  pcm16Base64ToFloat32,
  type MicCaptureHandle,
} from './lib/liveAudioClient';
import {
  captureScreenPeekClient,
  checkLocalAgentStatus,
  claimLocalAgentPair,
  discoverLocalMcpToolsClient,
  discoverRemoteMcpToolsClient,
  executeFileActionInBrowserFolder,
  executeRemoteMcpToolClient,
  executeViaLocalAgent,
  openBlenderGui,
  probeLocalAgentHealth,
  readDirectoryEntries,
  runLocalMissionBlender,
  runLocalMissionCheck,
  scanLocalDrives,
  setLocalAgentWakeControl,
  syncLocalAgentCockpitUrl,
} from './lib/localBridge';
import {
  isBrowserSpeechWakeSupported,
  startLocalWakeListener,
  type LocalWakeHandle,
} from './lib/localWakeListener';
import { extractVideoKeyframes } from './lib/videoFrameExtractor';
import type {
  AlternativeRouteProposal,
  AuditEntry,
  AutonomousMission,
  BackgroundJob,
  BrowserFolderEntry,
  CerebroMemory,
  ChatMessage,
  ChatThread,
  CloudProviderStatus,
  CognitiveMode,
  ConversationEpisode,
  CopyableBlock,
  CrossReviewReport,
  EvolutionProposal,
  HuntThrottleLevel,
  JarvisReminder,
  LiveVoiceState,
  LocalAgentStatus,
  McpServerConfig,
  McpToolSchema,
  ModelCategoryRanking,
  ModelSwitchProposal,
  OpenRoutingPriority,
  PermissionPolicy,
  PersonalityMode,
  PreferredOpenFamily,
  ProposedAction,
  ShoppingDealOption,
  SkillDomain,
  SpecialistDomain,
  StudioDeliverable,
  VadSensitivity,
  ValidatedSkill,
  VisualTheme,
  VoiceListenPolicy,
} from './types/jarvis';

type ActiveTab = 'command' | 'chat' | 'cerebro' | 'modules' | 'agent' | 'permissions';

const STORAGE_KEYS = {
  agentUrl: 'jarvis_agent_url',
  agentToken: 'jarvis_agent_token',
  aiStudioUrl: 'jarvis_ai_studio_app_url',
  voicePolicy: 'jarvis_voice_policy',
  recentMessages: 'jarvis_recent_messages',
  chatThreads: 'jarvis_chat_threads',
  permissionPolicy: 'jarvis_permission_policy',
  pendingSwitch: 'jarvis_pending_model_switch',
  briefingLastDate: 'jarvis_briefing_last_date',
} as const;

const DEFAULT_PERMISSION_POLICY: PermissionPolicy = {
  confirmFileCreateOrEdit: true,
  confirmFileDelete: true,
  confirmBrowserNavigation: true,
  confirmSystemOptimization: true,
  confirmBlenderExecution: true,
  confirmDownloadsAndInstalls: true,
  confirmGitOperations: true,
  confirmVisionInput: true,
  confirmMcpTools: true,
};

function computeShouldAutoExecute(action: ProposedAction, pol: PermissionPolicy): boolean {
  if (action.toolName === 'scan_pc_drives' || action.toolName === 'propose_system_settings') {
    return !pol.confirmSystemOptimization;
  }
  if (action.category === 'chrome_control' || action.category === 'browser') {
    return !pol.confirmBrowserNavigation;
  }
  if (action.category === 'files') {
    const op = String(action.args?.operation || '').toLowerCase();
    if (op === 'delete') return !pol.confirmFileDelete;
    return !pol.confirmFileCreateOrEdit;
  }
  if (action.category === 'optimize' || action.category === 'system') {
    return !pol.confirmSystemOptimization;
  }
  if (action.category === 'blender') {
    return !pol.confirmBlenderExecution;
  }
  if (action.category === 'download') {
    return !pol.confirmDownloadsAndInstalls;
  }
  if (action.category === 'git') {
    return !pol.confirmGitOperations;
  }
  if (action.category === 'vision_input') {
    return !pol.confirmVisionInput;
  }
  if (action.category === 'mcp') {
    return !pol.confirmMcpTools;
  }
  return false;
}

const INITIAL_MESSAGE: ChatMessage = {
  id: 'msg_welcome',
  role: 'model',
  text:
    'Sistemas prontos, senhor. Diga "Jarvis" para falar ao vivo ou mande qualquer tarefa por aqui — fico com você em tempo real sem travar a conversa.',
  timestamp: new Date().toISOString(),
};

const QUICK_PROMPTS = [
  'Encontre o melhor custo-benefício com link verificado para mouse gamer Logitech entrega Campo Maior PI',
  'Componha uma música autoral completa em segundo plano com letra e arranjo',
  'Entra no YouTube, pesquisa vídeo do Paulo Muzy e abre para mim',
  'Analise meu próximo projeto com ideias fora da caixa e plano de execução',
];

function isSafeHttpUrl(raw: unknown): raw is string {
  return typeof raw === 'string' && /^https?:\/\//i.test(raw.trim());
}

function isSafeLocalAgentUrl(raw: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(raw.trim());
}

function isVersionBelow(current: string | undefined, target: string): boolean {
  if (!current) return true;
  const a = current.split('.').map((n) => parseInt(n, 10) || 0);
  const b = target.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) < (b[i] || 0)) return true;
    if ((a[i] || 0) > (b[i] || 0)) return false;
  }
  return false;
}

function parseInlineCopyBlocks(msg: ChatMessage): CopyableBlock[] {
  if (Array.isArray(msg.copyBlocks) && msg.copyBlocks.length > 0) {
    return msg.copyBlocks;
  }
  const blocks: CopyableBlock[] = [];
  const text = String(msg.text || '');
  const taggedRx = /\[BLOCO COPI[ÁA]VEL(?:\s*:\s*([^\]]+))?\]([\s\S]*?)\[\/BLOCO COPI[ÁA]VEL\]/gi;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = taggedRx.exec(text)) !== null) {
    const content = match[2].trim();
    if (!content) continue;
    blocks.push({
      id: `${msg.id}_tag_${idx++}`,
      label: (match[1] || 'Bloco Copiável').trim().slice(0, 60),
      content,
    });
  }
  const fenceRx = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  while ((match = fenceRx.exec(text)) !== null) {
    const content = match[2].trim();
    if (content.length < 24) continue;
    const lang = match[1]?.trim() || 'texto';
    blocks.push({
      id: `${msg.id}_code_${idx++}`,
      label: lang.toUpperCase() === 'TEXTO' ? 'Texto / Roteiro' : `Código (${lang})`,
      language: lang,
      content,
    });
  }
  return blocks.slice(0, 6);
}

const VOICE_STATE_LABEL: Record<LiveVoiceState, string> = {
  disconnected: 'Voz em modo manual',
  standby_wake: 'Escuta local ativa — diga "Jarvis"',
  connecting: 'Conectando chamada ao vivo...',
  listening: 'Ouvindo você em tempo real',
  thinking: 'Processando raciocínio...',
  speaking: 'Jarvis falando ao vivo',
  paused: 'Modo espera — diga "pode continuar"',
};

const COGNITIVE_MODE_LABEL: Record<CognitiveMode, string> = {
  balanced: 'Equilibrado',
  rigorous: 'Rigor Verificado',
  creative: 'Fora da Caixa',
  multi_ai: 'Multi-IA Nuvem',
};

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
  const [activeThreadId, setActiveThreadId] = useState<string>(() => chatThreads[0]?.id || 'thread_default');
  const [messages, setMessages] = useState<ChatMessage[]>(() => chatThreads[0]?.messages || [INITIAL_MESSAGE]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [uiNotice, setUiNotice] = useState<string | null>(null);

  const [proposedActions, setProposedActions] = useState<ProposedAction[]>([]);
  const [missions, setMissions] = useState<AutonomousMission[]>([]);
  const [executingId, setExecutingId] = useState<string | null>(null);
  const [runningMissionId, setRunningMissionId] = useState<string | null>(null);
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);
  const [dockCollapsed, setDockCollapsed] = useState(false);

  const [pendingModelSwitch, setPendingModelSwitch] = useState<ModelSwitchProposal | null>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.pendingSwitch);
      if (raw) return JSON.parse(raw) as ModelSwitchProposal;
    } catch {
      // Ignora
    }
    return null;
  });
  const [pendingAlternativeRoute, setPendingAlternativeRoute] =
    useState<AlternativeRouteProposal | null>(null);
  const [activeStudioDeliverable, setActiveStudioDeliverable] =
    useState<StudioDeliverable | null>(null);
  const [evolutionProposals, setEvolutionProposals] = useState<EvolutionProposal[]>([]);
  const [liveScreenMonitor, setLiveScreenMonitor] = useState(false);
  const [analyzingVideo, setAnalyzingVideo] = useState(false);
  const [backgroundJobs, setBackgroundJobs] = useState<BackgroundJob[]>([]);
  const [modelRankings, setModelRankings] = useState<ModelCategoryRanking[]>([]);
  const [reminders, setReminders] = useState<JarvisReminder[]>([]);
  const [scanningDrives, setScanningDrives] = useState(false);
  const [huntThrottleLevel, setHuntThrottleLevel] = useState<HuntThrottleLevel>('normal');
  const [dailyBriefingEnabled, setDailyBriefingEnabled] = useState<boolean>(true);
  const [briefingLoading, setBriefingLoading] = useState(false);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

  const [policy, setPolicy] = useState<PermissionPolicy>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.permissionPolicy);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<PermissionPolicy>;
        return { ...DEFAULT_PERMISSION_POLICY, ...parsed };
      }
    } catch {
      // Ignora
    }
    return DEFAULT_PERMISSION_POLICY;
  });
  const policyRef = useRef<PermissionPolicy>(policy);
  const announcedEvolutionIdsRef = useRef<Set<string>>(new Set());

  // Firebase Auth, Cerebro v5.1 & MCP
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [memories, setMemories] = useState<CerebroMemory[]>([]);
  const [episodes, setEpisodes] = useState<ConversationEpisode[]>([]);
  const [skills, setSkills] = useState<ValidatedSkill[]>([]);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>([]);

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
      if (saved === 'gemini_first' || saved === 'auto_domain') return saved;
    } catch {
      // Ignore storage errors
    }
    return 'open_ceiling_first';
  });
  const [preferredOpenFamily, setPreferredOpenFamily] = useState<PreferredOpenFamily>(() => {
    try {
      const saved = localStorage.getItem('jarvis_preferred_open_family');
      if (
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
  const [cloudProviders, setCloudProviders] = useState<CloudProviderStatus[]>([]);
  const [quotaPanelOpen, setQuotaPanelOpen] = useState(false);
  const [refreshingProviders, setRefreshingProviders] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);

  const lastActivityAtRef = useRef<number>(Date.now());
  const initialDrivesScannedRef = useRef<boolean>(false);
  const outdatedAgentWarnedRef = useRef<boolean>(false);
  const jobStreamsRef = useRef<Map<string, EventSource>>(new Map());
  const briefingTriggeredRef = useRef<boolean>(false);
  const idleProbeCooldownRef = useRef<number>(0);

  // Agente local persistido com pareamento automatico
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
  const [agentStatus, setAgentStatus] = useState<LocalAgentStatus>({
    connected: false,
    url: 'http://127.0.0.1:8765',
  });

  // Pasta autorizada pelo navegador
  const [browserFolderHandle, setBrowserFolderHandle] =
    useState<FileSystemDirectoryHandle | null>(null);
  const [browserFolderEntries, setBrowserFolderEntries] = useState<BrowserFolderEntry[]>([]);

  // Gemini Live API + Local Standby Wake State + Refs
  const [voiceListenPolicy, setVoiceListenPolicy] = useState<VoiceListenPolicy>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.voicePolicy);
      if (saved === 'always_connected' || saved === 'manual') return saved;
    } catch {
      // Ignora
    }
    return 'wake_standby';
  });
  const [voiceState, setVoiceState] = useState<LiveVoiceState>('disconnected');
  const [isHoldPaused, setIsHoldPaused] = useState(false);
  const [needsMicGesture, setNeedsMicGesture] = useState(false);
  const [liveInputSubtitle, setLiveInputSubtitle] = useState('');
  const [liveOutputSubtitle, setLiveOutputSubtitle] = useState('');

  const inputLevelRef = useRef(0);
  const outputLevelRef = useRef(0);
  const wsRef = useRef<WebSocket | null>(null);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const micCaptureRef = useRef<MicCaptureHandle | null>(null);
  const wakeListenerRef = useRef<LocalWakeHandle | null>(null);
  const voiceGestureArmCleanupRef = useRef<(() => void) | null>(null);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const isHoldPausedRef = useRef(false);
  const manualVoiceStopRef = useRef(false);
  const lastLiveActivityRef = useRef(Date.now());
  const lastHandledWakeIdRef = useRef('');
  const pendingHashWakeRef = useRef(false);
  const voiceStateRef = useRef<LiveVoiceState>('disconnected');
  const voiceListenPolicyRef = useRef<VoiceListenPolicy>(voiceListenPolicy);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Controle de arquivamento episodico automatico
  const sessionEpisodeIdRef = useRef<string>(
    `ep_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`
  );
  const sessionEpisodeIsNewRef = useRef(true);
  const lastArchivedCountRef = useRef(0);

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
    if (memories.length === 0) return '';
    return memories
      .slice(0, 15)
      .map(
        (m) =>
          `- [${m.category}] ${m.title}: ${m.content}${m.sourceUrl ? ` (Fonte: ${m.sourceUrl})` : ''}`
      )
      .join('\n');
  }, [memories]);

  const skillsSummaryFallback = useMemo(() => {
    if (skills.length === 0) return '';
    return skills
      .slice(0, 3)
      .map(
        (sk) =>
          `- [${sk.domain}] ${sk.title} (${sk.usageCount}x): ${sk.summary}\nTrecho validado:\n${sk.validatedScript.slice(0, 800)}`
      )
      .join('\n\n');
  }, [skills]);

  const pendingEvolutionsSummary = useMemo(() => {
    const pendingEvos = evolutionProposals.filter((e) => e.status === 'pending');
    if (pendingEvos.length === 0) return '';
    return pendingEvos
      .slice(0, 6)
      .map(
        (e) =>
          `- [${e.sector || e.category}] ${e.title} (${e.repoFullName}, ~${e.ramEstimateMb} MB): ${e.howItImprovesJarvis}`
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
    pendingActionsSummary,
    activeMcpTools,
    userUid: user?.uid ?? null,
  });

  useEffect(() => {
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
      pendingActionsSummary,
      activeMcpTools,
      userUid: user?.uid ?? null,
    };

    if (
      wsRef.current &&
      wsRef.current.readyState === WebSocket.OPEN &&
      voiceState !== 'disconnected' &&
      voiceState !== 'standby_wake'
    ) {
      wsRef.current.send(
        JSON.stringify({
          type: 'context_update',
          ...latestContextRef.current,
        })
      );
    }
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
    agentStatus,
    browserFolderHandle,
    memoriesSummary,
    skillsSummaryFallback,
    pendingEvolutionsSummary,
    pendingActionsSummary,
    activeMcpTools,
    user,
    voiceState,
  ]);

  useEffect(() => {
    policyRef.current = policy;
    try {
      localStorage.setItem(STORAGE_KEYS.permissionPolicy, JSON.stringify(policy));
    } catch {
      // Ignora
    }
  }, [policy]);

  useEffect(() => {
    voiceStateRef.current = voiceState;
  }, [voiceState]);

  useEffect(() => {
    voiceListenPolicyRef.current = voiceListenPolicy;
    try {
      localStorage.setItem(STORAGE_KEYS.voicePolicy, voiceListenPolicy);
    } catch {
      // Ignora
    }
  }, [voiceListenPolicy]);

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
        setUiNotice('Token recebido do launcher — validando conexão real em 127.0.0.1:8765...');
      }
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    };

    parseHash();
    window.addEventListener('hashchange', parseHash);
    return () => window.removeEventListener('hashchange', parseHash);
  }, []);

  useEffect(() => {
    if (leftDrawerOpen) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, sending, leftDrawerOpen]);

  // Arquivamento automatico de episodios completos no Cerebro v2
  const persistCurrentEpisode = useCallback(
    async (msgList: ChatMessage[]) => {
      const currentUid = latestContextRef.current.userUid;
      if (!currentUid) return;
      const substantive = msgList.filter((m) => m.id !== 'msg_welcome');
      if (substantive.length < 2) return;
      if (substantive.length === lastArchivedCountRef.current) return;

      lastArchivedCountRef.current = substantive.length;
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
          isNew: sessionEpisodeIsNewRef.current,
        });
        sessionEpisodeIsNewRef.current = false;
        setEpisodes((prev) => {
          const exists = prev.some((e) => e.id === savedEp.id);
          return exists
            ? prev.map((e) => (e.id === savedEp.id ? savedEp : e))
            : [savedEp, ...prev];
        });
      } catch {
        // Nao interrompe a conversa se arquivamento falhar
      }
    },
    []
  );

  useEffect(() => {
    const substantiveCount = messages.filter((m) => m.id !== 'msg_welcome').length;
    if (user?.uid && substantiveCount >= 2 && substantiveCount % 2 === 0) {
      persistCurrentEpisode(messages);
    }
  }, [messages, user, persistCurrentEpisode]);

  // Auth listener & carregamento sequencial seguro do Cerebro v4 / Skills / MCP / Auditoria
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      setAuthReady(true);
      if (fbUser && fbUser.emailVerified) {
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

          const [mems, eps, loadedSkills, mcps, logs, evos, ranks, rems] = await Promise.all([
            loadCerebroMemories(fbUser.uid),
            loadEpisodes(fbUser.uid),
            loadSkills(fbUser.uid),
            loadMcpServers(fbUser.uid),
            loadAuditLogs(fbUser.uid),
            loadEvolutionProposals(fbUser.uid),
            loadModelRankings(fbUser.uid),
            loadReminders(fbUser.uid),
          ]);
          setMemories(mems);
          setEpisodes(eps);
          setSkills(loadedSkills);
          setMcpServers(mcps);
          if (logs.length > 0) setAuditLog(logs);
          setEvolutionProposals(evos);
          setModelRankings(ranks);
          setReminders(rems);
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Erro ao carregar dados do Cerebro.';
          setUiNotice(msg);
        }
      }
    });
    return unsub;
  }, []);

  const stopPlaybackQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Fonte ja encerrada
      }
    }
    activeSourcesRef.current.clear();
    nextStartTimeRef.current = 0;
    outputLevelRef.current = 0;
  }, []);

  const stopLocalWakeStandby = useCallback(() => {
    if (wakeListenerRef.current) {
      wakeListenerRef.current.stop();
      wakeListenerRef.current = null;
    }
    if (voiceGestureArmCleanupRef.current) {
      voiceGestureArmCleanupRef.current();
      voiceGestureArmCleanupRef.current = null;
    }
  }, []);

  const stopLiveAudioResourcesOnly = useCallback(() => {
    stopPlaybackQueue();
    if (micCaptureRef.current) {
      micCaptureRef.current.stop();
      micCaptureRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // WS ja fechado
      }
      wsRef.current = null;
    }
    inputLevelRef.current = 0;
    outputLevelRef.current = 0;
    isHoldPausedRef.current = false;
    setIsHoldPaused(false);
  }, [stopPlaybackQueue]);

  const stopLiveVoice = useCallback(
    (manual = false) => {
      manualVoiceStopRef.current = manual;
      stopLocalWakeStandby();
      stopLiveAudioResourcesOnly();
      setVoiceState('disconnected');
    },
    [stopLiveAudioResourcesOnly, stopLocalWakeStandby]
  );

  useEffect(() => {
    return () => {
      stopLocalWakeStandby();
      stopLiveAudioResourcesOnly();
    };
  }, [stopLocalWakeStandby, stopLiveAudioResourcesOnly]);

  const handleSignInGoogle = async () => {
    setUiNotice(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';
      const rawMsg = err instanceof Error ? err.message : '';
      if (code === 'auth/unauthorized-domain' || rawMsg.includes('unauthorized-domain')) {
        setUiNotice(
          `Aviso da nuvem (Firebase): o domínio "${window.location.hostname}" não está na lista de domínios autorizados do Firebase Auth. O Agente Local do PC (127.0.0.1:8765) e os comandos continuam funcionando normalmente sem login.`
        );
      } else if (code === 'auth/popup-closed-by-user') {
        setUiNotice('Login Google cancelado — o Agente Local do PC segue funcionando normalmente.');
      } else {
        setUiNotice(rawMsg || 'Não foi possível concluir o login Google (o Agente Local continua operacional).');
      }
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setMemories([]);
    setEpisodes([]);
    setSkills([]);
    setMcpServers([]);
  };

  const handleUpdateSettings = async (updates: {
    personalityMode?: PersonalityMode;
    voiceName?: string;
    vadSensitivity?: VadSensitivity;
    cognitiveMode?: CognitiveMode;
    visualTheme?: VisualTheme;
    defaultMissionCycles?: number;
    openRoutingPriority?: OpenRoutingPriority;
    preferredOpenFamily?: PreferredOpenFamily;
    crossReviewEnabled?: boolean;
    autoEvolutionEnabled?: boolean;
    dailyBriefingEnabled?: boolean;
  }) => {
    const nextPersonality = updates.personalityMode ?? personalityMode;
    const nextVoice = updates.voiceName ?? voiceName;
    const nextVad = updates.vadSensitivity ?? vadSensitivity;
    const nextCognitive = updates.cognitiveMode ?? cognitiveMode;
    const nextTheme = updates.visualTheme ?? visualTheme;
    const nextCycles =
      updates.defaultMissionCycles !== undefined
        ? Math.min(5, Math.max(1, Math.round(updates.defaultMissionCycles)))
        : defaultMissionCycles;
    const nextRoutingPriority = updates.openRoutingPriority ?? openRoutingPriority;
    const nextPreferredFamily = updates.preferredOpenFamily ?? preferredOpenFamily;
    const nextCrossReview = updates.crossReviewEnabled ?? crossReviewEnabled;
    const nextAutoEvolution = updates.autoEvolutionEnabled ?? autoEvolutionEnabled;
    const nextDailyBriefing = updates.dailyBriefingEnabled ?? dailyBriefingEnabled;

    setPersonalityMode(nextPersonality);
    setVoiceName(nextVoice);
    setVadSensitivity(nextVad);
    setCognitiveMode(nextCognitive);
    setVisualTheme(nextTheme);
    setDefaultMissionCycles(nextCycles);
    setOpenRoutingPriority(nextRoutingPriority);
    setPreferredOpenFamily(nextPreferredFamily);
    setCrossReviewEnabled(nextCrossReview);
    setAutoEvolutionEnabled(nextAutoEvolution);
    setDailyBriefingEnabled(nextDailyBriefing);

    try {
      localStorage.setItem('jarvis_open_routing_priority', nextRoutingPriority);
      localStorage.setItem('jarvis_preferred_open_family', nextPreferredFamily);
    } catch {
      // Ignore storage errors
    }

    if (!user) return;
    setSavingProfile(true);
    try {
      await updateUserProfileSettings(user.uid, {
        displayName: user.displayName || 'Operador',
        personalityMode: nextPersonality,
        voiceName: nextVoice,
        vadSensitivity: nextVad,
        cognitiveMode: nextCognitive,
        visualTheme: nextTheme,
        defaultMissionCycles: nextCycles,
        openRoutingPriority: nextRoutingPriority,
        preferredOpenFamily: nextPreferredFamily,
        crossReviewEnabled: nextCrossReview,
        autoEvolutionEnabled: nextAutoEvolution,
        dailyBriefingEnabled: nextDailyBriefing,
      });
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Erro ao salvar preferências.');
    } finally {
      setSavingProfile(false);
    }
  };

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

  const fetchCloudProviders = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshingProviders(true);
    try {
      const res = await fetch(
        forceRefresh ? '/api/jarvis/providers/refresh' : '/api/jarvis/providers',
        { method: forceRefresh ? 'POST' : 'GET' }
      );
      const data = (await res.json()) as { providers?: CloudProviderStatus[] };
      if (Array.isArray(data.providers)) {
        setCloudProviders(data.providers);
      }
    } catch {
      // Silencioso
    } finally {
      setRefreshingProviders(false);
    }
  }, []);

  useEffect(() => {
    void fetchCloudProviders(false);
  }, [fetchCloudProviders]);

  useEffect(() => {
    if (leftDrawerOpen) {
      void fetchCloudProviders(false);
    }
  }, [leftDrawerOpen, fetchCloudProviders]);

  const handleAddMemory = async (inputMem: {
    category: CerebroMemory['category'];
    title: string;
    content: string;
    aliases?: string;
    sourceUrl?: string;
  }) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid) {
      const saved = await saveCerebroMemory(currentUid, inputMem);
      setMemories((prev) => [saved, ...prev]);
    } else {
      const now = new Date().toISOString();
      setMemories((prev) => [
        {
          id: `local_${Date.now()}`,
          ...inputMem,
          createdAt: now,
          updatedAt: now,
        },
        ...prev,
      ]);
    }
  };

  const handleDeleteMemory = async (id: string) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid && !id.startsWith('local_')) {
      await deleteCerebroMemory(currentUid, id);
    }
    setMemories((prev) => prev.filter((m) => m.id !== id));
  };

  const handleDeleteEpisode = async (id: string) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid) {
      await deleteEpisode(currentUid, id);
    }
    setEpisodes((prev) => prev.filter((e) => e.id !== id));
  };

  const handleDeleteSkill = async (id: string) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid && !id.startsWith('local_sk_')) {
      await deleteSkill(currentUid, id);
    }
    setSkills((prev) => prev.filter((s) => s.id !== id));
  };

  const handleAddMcpServer = async (inputMcp: {
    name: string;
    transport: 'remote_http' | 'local_stdio';
    endpointOrCommand: string;
    args: string[];
    description: string;
    requireConcession: boolean;
  }): Promise<McpServerConfig> => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid) {
      const saved = await saveMcpServer(currentUid, inputMcp);
      setMcpServers((prev) => [saved, ...prev]);
      return saved;
    }
    const now = new Date().toISOString();
    const localSrv: McpServerConfig = {
      id: `local_mcp_${Date.now()}`,
      ...inputMcp,
      enabled: true,
      createdAt: now,
      updatedAt: now,
    };
    setMcpServers((prev) => [localSrv, ...prev]);
    return localSrv;
  };

  const handleUpdateDiscoveredTools = (
    serverId: string,
    tools: McpToolSchema[],
    status: 'ok' | 'error',
    message?: string
  ) => {
    setMcpServers((prev) =>
      prev.map((srv) =>
        srv.id === serverId
          ? {
              ...srv,
              discoveredTools: tools,
              lastTestStatus: status,
              lastTestMessage: message,
            }
          : srv
      )
    );
  };

  const handleToggleMcpEnabled = async (serverId: string, enabled: boolean) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid && !serverId.startsWith('local_mcp_')) {
      await toggleMcpServerEnabled(currentUid, serverId, enabled);
    }
    setMcpServers((prev) => prev.map((s) => (s.id === serverId ? { ...s, enabled } : s)));
  };

  const handleDeleteMcpServer = async (serverId: string) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid && !serverId.startsWith('local_mcp_')) {
      await deleteMcpServer(currentUid, serverId);
    }
    setMcpServers((prev) => prev.filter((s) => s.id !== serverId));
  };

  const schedulePcmPlayback = (base64Pcm: string) => {
    if (isHoldPausedRef.current) return;
    const ctx = outputAudioCtxRef.current;
    if (!ctx) return;

    const floatSamples = pcm16Base64ToFloat32(base64Pcm);
    if (floatSamples.length === 0) return;

    outputLevelRef.current = Math.max(outputLevelRef.current * 0.4, computeRmsLevel(floatSamples));
    setVoiceState('speaking');

    const buffer = ctx.createBuffer(1, floatSamples.length, 24000);
    buffer.getChannelData(0).set(floatSamples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + buffer.duration;

    activeSourcesRef.current.add(source);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        outputLevelRef.current = 0;
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          setVoiceState(isHoldPausedRef.current ? 'paused' : 'listening');
        }
      }
    };
  };

  const toggleHoldPause = () => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (isHoldPausedRef.current) {
      isHoldPausedRef.current = false;
      setIsHoldPaused(false);
      setVoiceState('listening');
      wsRef.current.send(JSON.stringify({ type: 'hold_resume' }));
    } else {
      isHoldPausedRef.current = true;
      setIsHoldPaused(true);
      stopPlaybackQueue();
      setVoiceState('paused');
      wsRef.current.send(JSON.stringify({ type: 'hold_pause' }));
    }
  };

  const startLiveVoice = useCallback(
    async (initialWakeTrailingText?: string) => {
      if (wsRef.current || voiceStateRef.current === 'connecting') {
        return;
      }

      manualVoiceStopRef.current = false;
      stopLocalWakeStandby();
      setNeedsMicGesture(false);
      setUiNotice(null);
      setLiveInputSubtitle('');
      setLiveOutputSubtitle('');
      setVoiceState('connecting');
      lastLiveActivityRef.current = Date.now();

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        mediaStreamRef.current = stream;

        const inputCtx = new AudioContext({ sampleRate: 16000 });
        const outputCtx = new AudioContext({ sampleRate: 24000 });
        await inputCtx.resume();
        await outputCtx.resume();
        inputAudioCtxRef.current = inputCtx;
        outputAudioCtxRef.current = outputCtx;

        const lastTopic =
          messages
            .filter((m) => m.id !== 'msg_welcome')
            .slice(-3)
            .map((m) => m.text)
            .join(' ') || 'contexto geral';
        const recall = await retrieveRelevantRecall(lastTopic, memories, episodes, skills);

        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${proto}//${window.location.host}/live`);
        wsRef.current = ws;

        let pendingUserTranscript = '';
        let pendingModelTranscript = '';

        const flushTranscripts = () => {
          if (pendingUserTranscript.trim()) {
            const txt = pendingUserTranscript.trim();
            pendingUserTranscript = '';
            setMessages((prev) => [
              ...prev,
              {
                id: `msg_${Date.now()}_lu`,
                role: 'user',
                text: txt,
                timestamp: new Date().toISOString(),
                isLiveTranscript: true,
              },
            ]);
          }
          if (pendingModelTranscript.trim()) {
            const txt = pendingModelTranscript.trim();
            pendingModelTranscript = '';
            setMessages((prev) => [
              ...prev,
              {
                id: `msg_${Date.now()}_lm`,
                role: 'model',
                text: txt,
                timestamp: new Date().toISOString(),
                isLiveTranscript: true,
              },
            ]);
          }
        };

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: 'init',
              ...latestContextRef.current,
              memoriesSummary: recall.memoriesSummary || latestContextRef.current.memoriesSummary,
              recallContext: recall.recallContext,
              skillsSummary: recall.skillsSummary || latestContextRef.current.skillsSummary,
            })
          );
        };

        ws.onmessage = async (event) => {
          const msg = JSON.parse(event.data as string) as {
            type?: string;
            data?: string;
            text?: string;
            status?: string;
            paused?: boolean;
            error?: string;
            transcript?: string;
            action?: ProposedAction;
            mission?: AutonomousMission;
            deliverable?: StudioDeliverable;
            job?: BackgroundJob;
            deals?: ShoppingDealOption[];
            copyBlocks?: CopyableBlock[];
            sources?: Array<{ title: string; uri: string }>;
            bestDealUrl?: string;
            reminder?: {
              title: string;
              details?: string;
              targetTimeIso: string;
              notifyAtIso?: string;
            };
            memory?: {
              category: CerebroMemory['category'];
              title: string;
              content: string;
              sourceUrl?: string;
            };
          };

          if (msg.type === 'ready') {
            lastLiveActivityRef.current = Date.now();
            lastActivityAtRef.current = Date.now();
            setVoiceState('listening');
            micCaptureRef.current = await createMicCapture(inputCtx, stream, (channel) => {
              if (ws.readyState !== WebSocket.OPEN) return;
              const rms = computeRmsLevel(channel);
              inputLevelRef.current = rms;
              if (rms > 0.025) {
                lastLiveActivityRef.current = Date.now();
                lastActivityAtRef.current = Date.now();
              }
              const base64 = float32ToPcm16Base64(channel);
              ws.send(JSON.stringify({ type: 'audio', audio: base64 }));
            });
            if (initialWakeTrailingText && initialWakeTrailingText.trim().length > 1) {
              ws.send(JSON.stringify({ type: 'text', text: initialWakeTrailingText.trim() }));
            } else if (latestContextRef.current.pendingEvolutionsSummary) {
              ws.send(
                JSON.stringify({
                  type: 'proactive_alert',
                  text:
                    '[SISTEMA EVOLUTION] Há propostas de melhoria pendentes na Fila de Concessão. Pergunte educadamente em 1 frase curta se o senhor deseja que você apresente agora.',
                })
              );
            }
            return;
          }

          if (msg.type === 'hold_state') {
            const paused = Boolean(msg.paused);
            isHoldPausedRef.current = paused;
            setIsHoldPaused(paused);
            lastLiveActivityRef.current = Date.now();
            if (paused) {
              stopPlaybackQueue();
              setVoiceState('paused');
            } else {
              setVoiceState('listening');
            }
            return;
          }

          if (msg.type === 'audio' && msg.data) {
            lastLiveActivityRef.current = Date.now();
            schedulePcmPlayback(msg.data);
            return;
          }

          if (msg.type === 'interrupted') {
            lastLiveActivityRef.current = Date.now();
            stopPlaybackQueue();
            setVoiceState(isHoldPausedRef.current ? 'paused' : 'listening');
            return;
          }

          if (msg.type === 'verbal_confirmation') {
            void handleVoiceOrTextConfirmationRef.current();
            return;
          }

          if (msg.type === 'input_transcript' && msg.text) {
            lastLiveActivityRef.current = Date.now();
            lastActivityAtRef.current = Date.now();
            pendingUserTranscript += msg.text;
            setLiveInputSubtitle(pendingUserTranscript);
            if (/(fecha\s+os\s+olhos|fechar\s+os\s+olhos|parar\s+monitor)/i.test(pendingUserTranscript)) {
              setLiveScreenMonitor(false);
            }
            if (/\bmodo\s+espera\b|\bpode\s+descansar\b/i.test(pendingUserTranscript)) {
              setTimeout(() => {
                if (voiceListenPolicyRef.current === 'wake_standby') {
                  stopLiveVoice(false);
                }
              }, 1200);
            }
            return;
          }

          if (msg.type === 'output_transcript' && msg.text) {
            lastLiveActivityRef.current = Date.now();
            pendingModelTranscript += msg.text;
            setLiveOutputSubtitle(pendingModelTranscript);
            return;
          }

          if (msg.type === 'status') {
            lastLiveActivityRef.current = Date.now();
            if (msg.status === 'thinking') {
              if (!isHoldPausedRef.current) setVoiceState('thinking');
            } else if (msg.status === 'idle') {
              flushTranscripts();
              if (activeSourcesRef.current.size === 0) {
                setVoiceState(isHoldPausedRef.current ? 'paused' : 'listening');
              }
            }
            return;
          }

          if (msg.type === 'job_dispatch' && msg.job) {
            const dispatched = msg.job;
            setBackgroundJobs((prev) => [dispatched, ...prev.filter((j) => j.id !== dispatched.id)].slice(0, 12));
            return;
          }

          if (msg.type === 'job_progress' && msg.job) {
            const updated = msg.job;
            setBackgroundJobs((prev) =>
              prev.some((j) => j.id === updated.id)
                ? prev.map((j) => (j.id === updated.id ? updated : j))
                : [updated, ...prev]
            );
            return;
          }

          if (msg.type === 'job_completed' && msg.job) {
            const done = msg.job;
            setBackgroundJobs((prev) => prev.map((j) => (j.id === done.id ? done : j)));
            if (done.deliverable) {
              setActiveStudioDeliverable(done.deliverable);
            }
            setMessages((prev) => [
              ...prev,
              {
                id: `msg_${Date.now()}_job`,
                role: 'model',
                text: done.resultReply || `Tarefa "${done.title}" concluída.`,
                timestamp: new Date().toISOString(),
                providerLabel: done.providerLabel || 'Pista 2 · Jarvis',
                studioDeliverable: done.deliverable,
                crossReview: done.crossReview,
                sources: done.sources,
                copyBlocks: done.copyBlocks,
                jobId: done.id,
              },
            ]);
            setLeftDrawerOpen(true);
            setUiNotice(`Pronto: "${done.title}" foi entregue em segundo plano.`);
            return;
          }

          if (msg.type === 'job_failed' && msg.job) {
            const failed = msg.job;
            setBackgroundJobs((prev) => prev.map((j) => (j.id === failed.id ? failed : j)));
            setUiNotice(`Falha em "${failed.title}": ${failed.error || 'erro inesperado'}`);
            return;
          }

          if (msg.type === 'studio_deliverable' && msg.deliverable) {
            const deliv = msg.deliverable;
            setActiveStudioDeliverable(deliv);
            setMessages((prev) => [
              ...prev,
              {
                id: `msg_${Date.now()}_stu`,
                role: 'model',
                text: `Prévia pronta no Estúdio Visual: "${deliv.title}". ${deliv.summary}`,
                timestamp: new Date().toISOString(),
                studioDeliverable: deliv,
              },
            ]);
            return;
          }

          if (msg.type === 'schedule_reminder' && msg.reminder) {
            await persistReminderRecord(msg.reminder);
            return;
          }

          if (msg.type === 'shopping_deals' && Array.isArray(msg.deals)) {
            setMessages((prev) => [
              ...prev,
              {
                id: `msg_${Date.now()}_shop`,
                role: 'model',
                text: `Encontrei ${msg.deals!.length} oferta(s) verificada(s) em tempo real para Campo Maior - PI.`,
                timestamp: new Date().toISOString(),
                providerLabel: 'Motor de Compras Verificado',
                shoppingDeals: msg.deals,
                copyBlocks: msg.copyBlocks,
                sources: msg.sources,
              },
            ]);
            return;
          }

          if (msg.type === 'proposed_action' && msg.action) {
            const action: ProposedAction = {
              ...msg.action,
              autoExecute: computeShouldAutoExecute(msg.action, policyRef.current),
            };
            setProposedActions((prev) => [action, ...prev]);
            if (action.autoExecute) {
              void handleApproveActionRef.current(action);
            } else {
              setRightDrawerOpen(true);
            }
            return;
          }

          if (msg.type === 'proposed_mission' && msg.mission) {
            const mission = {
              ...msg.mission,
              maxCycles: defaultMissionCycles,
            };
            setMissions((prev) => [mission, ...prev]);
            setRightDrawerOpen(true);
            return;
          }

          if (msg.type === 'cerebro_memory_add' && msg.memory) {
            try {
              await handleAddMemory(msg.memory);
            } catch {
              // Silencioso
            }
            return;
          }

          if (msg.type === 'error') {
            setUiNotice(msg.error || 'Erro na chamada de voz ao vivo.');
            stopLiveVoice(false);
            return;
          }

          if (msg.type === 'closed') {
            flushTranscripts();
            stopLiveVoice(false);
          }
        };

        ws.onerror = () => {
          setUiNotice('Conexão de áudio ao vivo interrompida — tentando rearmar escuta local.');
          stopLiveVoice(false);
        };

        ws.onclose = () => {
          flushTranscripts();
          if (wsRef.current === ws) {
            const shouldAttemptReconnect =
              !manualVoiceStopRef.current &&
              voiceListenPolicyRef.current === 'always_connected' &&
              navigator.onLine;
            stopLiveAudioResourcesOnly();
            setVoiceState('disconnected');
            if (shouldAttemptReconnect) {
              setTimeout(() => {
                if (
                  !manualVoiceStopRef.current &&
                  voiceListenPolicyRef.current === 'always_connected' &&
                  voiceStateRef.current === 'disconnected'
                ) {
                  void startLiveVoice();
                }
              }, 2200);
            }
          }
        };
      } catch (err: unknown) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setNeedsMicGesture(true);
        } else {
          const msg =
            err instanceof Error
              ? err.message
              : 'Permita o uso do microfone no navegador para iniciar a conversa ao vivo.';
          setUiNotice(msg);
        }
        stopLiveVoice(false);
      }
    },
    [
      defaultMissionCycles,
      episodes,
      memories,
      messages,
      skills,
      stopLiveAudioResourcesOnly,
      stopLiveVoice,
      stopLocalWakeStandby,
      stopPlaybackQueue,
    ]
  );

  const armLocalWakeStandby = useCallback(async () => {
    if (voiceStateRef.current !== 'disconnected' || wsRef.current || wakeListenerRef.current) {
      return;
    }

    const bindOneShotGestureUnlock = () => {
      setNeedsMicGesture(true);
      if (voiceGestureArmCleanupRef.current) return;
      const unlockHandler = () => {
        voiceGestureArmCleanupRef.current?.();
        voiceGestureArmCleanupRef.current = null;
        setNeedsMicGesture(false);
        if (pendingHashWakeRef.current) {
          pendingHashWakeRef.current = false;
          void startLiveVoice();
        } else if (voiceListenPolicyRef.current === 'always_connected') {
          void startLiveVoice();
        } else if (voiceListenPolicyRef.current === 'wake_standby') {
          void armLocalWakeStandby();
        }
      };
      window.addEventListener('pointerdown', unlockHandler, { once: true });
      window.addEventListener('keydown', unlockHandler, { once: true });
      voiceGestureArmCleanupRef.current = () => {
        window.removeEventListener('pointerdown', unlockHandler);
        window.removeEventListener('keydown', unlockHandler);
      };
    };

    if (!isBrowserSpeechWakeSupported()) {
      // Mesmo sem Web Speech API no navegador (ex: Firefox), o Agente Windows SAPI continua ouvindo "Jarvis"
      setVoiceState('standby_wake');
      setNeedsMicGesture(false);
      return;
    }

    setVoiceState('standby_wake');
    const handle = await startLocalWakeListener({
      onWakeDetected: (_phrase, trailing) => {
        wakeListenerRef.current = null;
        setNeedsMicGesture(false);
        void startLiveVoice(trailing);
      },
      onLevel: (rms) => {
        inputLevelRef.current = rms;
      },
      onPermissionNeeded: () => {
        wakeListenerRef.current = null;
        bindOneShotGestureUnlock();
      },
      onError: (msg) => {
        wakeListenerRef.current = null;
        if (agentStatus.connected && agentStatus.wakeListenerActive) {
          setNeedsMicGesture(false);
          setVoiceState('standby_wake');
        } else {
          setUiNotice(msg);
        }
      },
    });
    wakeListenerRef.current = handle;
  }, [startLiveVoice, agentStatus.connected, agentStatus.wakeListenerActive]);

  // Auto-armagem ao abrir ou recarregar o aplicativo de acordo com a politica escolhida
  useEffect(() => {
    if (pendingHashWakeRef.current) {
      pendingHashWakeRef.current = false;
      void startLiveVoice();
      return;
    }
    if (voiceListenPolicy === 'manual') {
      stopLocalWakeStandby();
      if (voiceState === 'standby_wake') {
        setVoiceState('disconnected');
      }
      return;
    }
    if (manualVoiceStopRef.current) return;
    if (voiceState === 'disconnected') {
      if (voiceListenPolicy === 'always_connected') {
        void startLiveVoice();
      } else {
        void armLocalWakeStandby();
      }
    }
  }, [voiceListenPolicy, voiceState, armLocalWakeStandby, startLiveVoice, stopLocalWakeStandby]);

  // Retorna suavemente para escuta local "Jarvis" apos 75s de silencio na chamada ao vivo (economiza nuvem)
  useEffect(() => {
    if (voiceListenPolicy !== 'wake_standby') return;
    if (voiceState !== 'listening') return;
    const timer = setInterval(() => {
      if (
        voiceListenPolicyRef.current === 'wake_standby' &&
        voiceStateRef.current === 'listening' &&
        Date.now() - lastLiveActivityRef.current > 75_000
      ) {
        stopLiveVoice(false);
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [voiceListenPolicy, voiceState, stopLiveVoice]);

  const handleVoiceButtonAction = () => {
    if (voiceState === 'disconnected' || voiceState === 'standby_wake') {
      void startLiveVoice();
    } else {
      stopLiveVoice(true);
    }
  };

  const handleTestAgentConnection = useCallback(
    async (silent = false) => {
      let activeToken = agentToken.trim();
      let pairedJustNow = false;
      const preferredCockpit = isValidAiStudioAppUrl(aiStudioAppUrl)
        ? aiStudioAppUrl.trim().split('#')[0]
        : undefined;

      if (!activeToken) {
        const claimed = await claimLocalAgentPair(agentUrl, preferredCockpit);
        if (claimed.ok && claimed.token) {
          activeToken = claimed.token;
          pairedJustNow = true;
          setAgentToken(activeToken);
          try {
            localStorage.setItem(STORAGE_KEYS.agentToken, activeToken);
          } catch {}
        } else {
          const health = await probeLocalAgentHealth(agentUrl);
          if (!silent || health.status === 401) {
            const diagError =
              health.status === 401
                ? 'Uma versão ANTIGA do agente ainda está travada na porta 8765 (até /health retornou HTTP 401). Baixe o ZIP v5.6.1, extraia em C:\\JarvisAgente e execute Conectar-Jarvis.bat como Administrador para encerrar o processo antigo.'
                : health.ok
                  ? `Agente ativo em 127.0.0.1:8765 (v${health.version || '?'}), mas a janela de pareamento automático expirou (${claimed.error || 'sem token'}). Execute Conectar-Jarvis.bat ou cole o .jarvis-token.`
                  : 'Agente não detectado em 127.0.0.1:8765. Execute Conectar-Jarvis.bat no PC ou libere "Acesso à rede local" neste site no ícone à esquerda da URL do Chrome.';
            setAgentStatus({
              connected: false,
              url: agentUrl,
              error: diagError,
              lastCheckedAt: new Date().toISOString(),
            });
          }
          return;
        }
      }
      if (!silent) {
        setCheckingAgent(true);
        setUiNotice(null);
      }
      try {
        let status = await checkLocalAgentStatus(agentUrl, activeToken, !silent);
        if (
          !status.connected &&
          status.error &&
          (status.error.toLowerCase().includes('token') || status.error.toLowerCase().includes('cors'))
        ) {
          const reclaimed = await claimLocalAgentPair(agentUrl, preferredCockpit);
          if (reclaimed.ok && reclaimed.token && reclaimed.token !== activeToken) {
            activeToken = reclaimed.token;
            pairedJustNow = true;
            setAgentToken(activeToken);
            try {
              localStorage.setItem(STORAGE_KEYS.agentToken, activeToken);
            } catch {}
            status = await checkLocalAgentStatus(agentUrl, activeToken, !silent);
          }
        }
        setAgentStatus(status);
        if (status.connected && pairedJustNow) {
          setUiNotice('Agente Local conectado e pareado automaticamente na porta 8765!');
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
                stopLiveVoice(false);
              }
            } else if (
              voiceStateRef.current === 'disconnected' ||
              voiceStateRef.current === 'standby_wake'
            ) {
              void startLiveVoice();
            }
          }
        }
      } finally {
        if (!silent) setCheckingAgent(false);
      }
    },
    [agentToken, agentUrl, aiStudioAppUrl, startLiveVoice, stopLiveVoice]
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
      setUiNotice('Informe uma URL válida do app no Google AI Studio (https://aistudio.google.com/apps/...).');
      return;
    }
    const clean = aiStudioAppUrl.trim().split('#')[0];
    setAiStudioAppUrl(clean);
    setSyncingAiStudioUrl(true);
    try {
      const res = await syncLocalAgentCockpitUrl(agentUrl, agentToken, clean);
      if (res.ok) {
        setUiNotice('URL do AI Studio salva no agente local! O atalho Jarvis Central abrirá este app.');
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

  const trackBackgroundJobSse = useCallback(
    (initialJob: BackgroundJob) => {
      setBackgroundJobs((prev) => [initialJob, ...prev.filter((j) => j.id !== initialJob.id)].slice(0, 12));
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
              setUiNotice(`Tarefa "${updated.title}" falhou: ${updated.error || 'erro inesperado.'}`);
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
    [agentStatus.connected, agentToken, agentUrl, pushProactiveAlert]
  );

  const handleFetchDailyBriefing = useCallback(
    async (isBoot = false) => {
      setBriefingLoading(true);
      try {
        const res = await fetch('/api/jarvis/briefing', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemTelemetry: latestContextRef.current.systemTelemetry,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          briefing?: string;
          sources?: Array<{ title: string; uri: string }>;
          copyBlocks?: CopyableBlock[];
        };
        if (res.ok && data.briefing) {
          try {
            localStorage.setItem(STORAGE_KEYS.briefingLastDate, new Date().toISOString().slice(0, 10));
          } catch {
            // Ignora
          }
          setMessages((prev) => [
            ...prev,
            {
              id: `msg_${Date.now()}_brief`,
              role: 'model',
              text: data.briefing!,
              timestamp: new Date().toISOString(),
              providerLabel: 'Briefing Diário Jarvis',
              sources: data.sources,
              copyBlocks: data.copyBlocks,
            },
          ]);
          if (!isBoot) {
            setLeftDrawerOpen(true);
          }
          setUiNotice('Briefing diário atualizado no diálogo.');
        }
      } catch {
        if (!isBoot) setUiNotice('Não foi possível gerar o Briefing Diário agora.');
      } finally {
        setBriefingLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    const streams = jobStreamsRef.current;
    return () => {
      for (const es of streams.values()) {
        es.close();
      }
      streams.clear();
    };
  }, []);

  // Verifica versao do agente (v5.1), varre discos 1x ao conectar e ajusta caca 24h pela RAM (8 GB Guard)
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

    if (isVersionBelow(agentStatus.version, '5.3.0') && !outdatedAgentWarnedRef.current) {
      outdatedAgentWarnedRef.current = true;
      setUiNotice(
        `Seu Agente PC está na v${agentStatus.version || 'antiga'}. Baixe o ZIP v5.3 em "Agente PC" para corrigir o instalador sem erro no PowerShell, remover o bloqueio de 60s e atualizar a extensão Chrome.`
      );
    }

    if (!initialDrivesScannedRef.current) {
      initialDrivesScannedRef.current = true;
      if (!agentStatus.drives || agentStatus.drives.length === 0) {
        void handleScanDrives(true);
      }
    }
  }, [agentStatus.connected, agentStatus.version, agentStatus.hardwareTier, agentStatus.drives, handleScanDrives]);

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
      const first = pendingEvos[0];
      const listSummary = pendingEvos
        .slice(0, 3)
        .map(
          (e, i) =>
            `${i + 1}. **${e.title}** (${e.sector || e.category}, ~${e.ramEstimateMb} MB): ${e.howItImprovesJarvis}`
        )
        .join('\n');
      setMessages((prev) => [
        ...prev,
        { id: `msg_${Date.now()}_u`, role: 'user', text: textToSend, timestamp: new Date().toISOString() },
        {
          id: `msg_${Date.now()}_evopres`,
          role: 'model',
          text: `Temos ${pendingEvos.length} proposta(s) na Fila de Concessão:\n\n${listSummary}\n\nQuer que eu integre "${first.title}" ao sistema agora? É só dizer "Sim, integra".`,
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
      const recall = await retrieveRelevantRecall(textToSend, memories, episodes, skills);
      const res = await fetch('/api/jarvis/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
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
          pendingActionsSummary,
          activeMcpTools,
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

      const modelMsg: ChatMessage = {
        id: `msg_${Date.now()}_m`,
        role: 'model',
        text: data.reply || 'Tudo certo por aqui.',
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

  const recordAudit = async (entry: Omit<AuditEntry, 'id' | 'timestamp'>) => {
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
  };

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

  const handleApproveAction = async (action: ProposedAction) => {
    setExecutingId(action.id);
    setUiNotice(null);

    try {
      let output = '';
      let screenshotDataUrl: string | undefined;

      if (action.category === 'mcp') {
        const srv =
          mcpServers.find((s) => s.id === action.args.serverId) ||
          mcpServers.find(
            (s) =>
              s.name.toLowerCase() === String(action.args.serverName || '').toLowerCase()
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

        if (transport === 'remote_http') {
          output = await executeRemoteMcpToolClient(endpointOrCommand, mcpToolName, mcpArguments);
        } else {
          if (!agentStatus.connected) {
            throw new Error('Conecte o Agente Local v5.3 para executar plugins MCP locais (stdio).');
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
        output = url
          ? `Link liberado para o navegador: ${url}`
          : 'Conecte o Agente Local v5.3 para acionar play/pausa/tela cheia direto no Chrome.';
        if (activeTab !== 'chat') setLeftDrawerOpen(true);
      } else {
        throw new Error(
          'Para executar esta ação no seu PC, conecte o Agente Local v5.3 na aba "Agente PC".'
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
    } finally {
      setExecutingId(null);
    }
  };

  const handleApproveActionRef = useRef(handleApproveAction);
  handleApproveActionRef.current = handleApproveAction;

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

  const handleVoiceOrTextConfirmationRef = useRef(handleVoiceOrTextConfirmation);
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
      target: String(action.args.targetPath || action.args.resolvedUrl || action.args.serverName || 'PC'),
      details: 'Execução cancelada pelo usuário na Fila de Concessão.',
    });
    await reportExecutionFeedback(action.title, 'denied', 'Negado pelo usuário.');
  };

  const handleLocateOnScreenshot = async (screenshotDataUrl: string, goal: string) => {
    setUiNotice(null);
    try {
      const base64 = screenshotDataUrl.replace(/^data:image\/\w+;base64,/, '');
      const res = await fetch('/api/jarvis/vision-locate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          screenshotBase64: base64,
          mimeType: 'image/png',
          goal,
          screenWidth: window.screen.width || 1920,
          screenHeight: window.screen.height || 1080,
        }),
      });
      const data = (await res.json()) as {
        found?: boolean;
        x?: number;
        y?: number;
        elementLabel?: string;
        explanation?: string;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Erro ao mapear elemento na tela.');
      if (!data.found) {
        setUiNotice(`Ghost Pilot não encontrou "${goal}" na captura atual: ${data.explanation || ''}`);
        return;
      }

      const clickProposal: ProposedAction = {
        id: `act_vis_${Date.now()}`,
        toolName: 'propose_screen_vision_action',
        category: 'vision_input',
        title: `Ghost Pilot: Clicar em "${data.elementLabel || goal}"`,
        summary: data.explanation || `Mover cursor e clicar em (${data.x}, ${data.y}).`,
        riskLevel: 'medium',
        requiresLocalAgent: true,
        args: {
          action: 'click_xy',
          x: data.x,
          y: data.y,
        },
        previewCode: `CLICK_XY em X=${data.x}, Y=${data.y}`,
        previewLanguage: 'powershell',
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      setProposedActions((prev) => [clickProposal, ...prev]);
      setRightDrawerOpen(true);
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Erro na visão computacional.');
    }
  };

  const executeAutonomousMission = async (
    mission: AutonomousMission,
    maxCyclesOverride?: number
  ) => {
    if (!agentStatus.connected) {
      setUiNotice(
        'Conecte o Agente Local v5.3 na aba "Agente PC" para rodar missões autônomas na sandbox.'
      );
      return;
    }

    const maxCycles = Math.min(
      5,
      Math.max(1, maxCyclesOverride ?? mission.maxCycles ?? defaultMissionCycles)
    );
    const startCycle =
      mission.status === 'paused_quota' && mission.currentCycle > 0 ? mission.currentCycle : 1;

    setRunningMissionId(mission.id);
    setUiNotice(null);

    let activeScript = mission.currentScript;
    let activeVerifyCmd = mission.verifyCommand;

    try {
      for (let cycle = startCycle; cycle <= maxCycles; cycle++) {
        setMissions((prev) =>
          prev.map((m) =>
            m.id === mission.id
              ? {
                  ...m,
                  status: 'executing',
                  currentCycle: cycle,
                  maxCycles,
                  currentScript: activeScript,
                  errorMessage: undefined,
                }
              : m
          )
        );

        let execRes: {
          exitCode: number;
          stdout: string;
          stderr: string;
          previewImageBase64?: string;
          blendOutputPath?: string;
        };

        if (mission.missionType === 'blender_3d') {
          execRes = await runLocalMissionBlender(agentUrl, agentToken, {
            workspaceFolder: mission.workspaceFolder,
            targetFileName: mission.targetFileName,
            script: activeScript,
          });
        } else {
          execRes = await runLocalMissionCheck(agentUrl, agentToken, {
            workspaceFolder: mission.workspaceFolder,
            targetFileName: mission.targetFileName,
            script: activeScript,
            verifyCommand: activeVerifyCmd,
          });
        }

        const previewDataUrl = execRes.previewImageBase64
          ? `data:image/png;base64,${execRes.previewImageBase64}`
          : undefined;

        setMissions((prev) =>
          prev.map((m) =>
            m.id === mission.id
              ? {
                  ...m,
                  status: 'inspecting',
                  previewDataUrl: previewDataUrl ?? m.previewDataUrl,
                  blendOutputPath: execRes.blendOutputPath ?? m.blendOutputPath,
                }
              : m
          )
        );

        const iterRes = await fetch('/api/jarvis/mission/iterate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: mission.title,
            goal: mission.goal,
            missionType: mission.missionType,
            workspaceFolder: mission.workspaceFolder,
            targetFileName: mission.targetFileName,
            cycle,
            maxCycles,
            currentScript: activeScript,
            exitCode: execRes.exitCode,
            stdout: execRes.stdout,
            stderr: execRes.stderr,
            previewImageBase64: execRes.previewImageBase64,
            skillsSummary: skillsSummaryFallback,
            cognitiveMode,
            openRoutingPriority,
            preferredOpenFamily,
          }),
        });

        const iterData = (await iterRes.json()) as {
          status?: 'completed' | 'self_correcting' | 'failed';
          passed?: boolean;
          critique?: string;
          nextScript?: string;
          verifyCommand?: string;
          providerLabel?: string;
          quotaPaused?: boolean;
          error?: string;
          skillCandidate?: {
            title: string;
            domain: SkillDomain;
            summary: string;
            validatedScript: string;
          };
        };

        if (iterRes.status === 429 || iterData.quotaPaused) {
          const pauseMsg =
            iterData.error ||
            'Limite momentâneo de cota atingido. Clique em "Retomar Ciclo" para continuar de onde parou.';
          setMissions((prev) =>
            prev.map((m) =>
              m.id === mission.id
                ? {
                    ...m,
                    status: 'paused_quota',
                    currentCycle: cycle,
                    maxCycles,
                    errorMessage: pauseMsg,
                  }
                : m
            )
          );
          setUiNotice(pauseMsg);
          return;
        }

        if (!iterRes.ok) {
          throw new Error(iterData.error || 'Erro ao avaliar ciclo da missão autônoma.');
        }

        if (iterData.passed || iterData.status === 'completed') {
          const critiqueText = iterData.critique || 'Missão validada com sucesso na sandbox.';
          setMissions((prev) =>
            prev.map((m) =>
              m.id === mission.id
                ? {
                    ...m,
                    status: 'completed',
                    currentCycle: cycle,
                    maxCycles,
                    lastCritique: critiqueText,
                    errorMessage: undefined,
                  }
                : m
            )
          );

          if (iterData.skillCandidate) {
            try {
              const currentUid = latestContextRef.current.userUid;
              if (currentUid) {
                const savedSkill = await saveValidatedSkill(currentUid, iterData.skillCandidate);
                setSkills((prev) => [savedSkill, ...prev]);
              } else {
                const nowIso = new Date().toISOString();
                setSkills((prev) => [
                  {
                    id: `local_sk_${Date.now()}`,
                    ...iterData.skillCandidate!,
                    usageCount: 1,
                    createdAt: nowIso,
                    updatedAt: nowIso,
                  },
                  ...prev,
                ]);
              }
            } catch {
              // Nao interrompe a conclusao se o salvamento da skill falhar
            }
          }

          if (
            mission.missionType === 'blender_3d' &&
            mission.openGuiOnComplete !== false &&
            execRes.blendOutputPath
          ) {
            try {
              await openBlenderGui(agentUrl, agentToken, execRes.blendOutputPath);
            } catch {
              // Usuario ainda pode abrir pelo botao na gaveta
            }
          }

          await recordAudit({
            title: mission.title,
            category: 'mission',
            riskLevel: 'medium',
            decision: 'Autorizado',
            target: `~/${mission.workspaceFolder}/${mission.targetFileName}`,
            details: `${critiqueText} (${cycle}/${maxCycles} ciclos)`.slice(0, 220),
          });

          setMessages((prev) => [
            ...prev,
            {
              id: `msg_${Date.now()}_msn`,
              role: 'model',
              text: `Missão "${mission.title}" concluída em ${cycle}/${maxCycles} ciclo(s): ${critiqueText} Skill salva na Biblioteca do Cérebro.`,
              timestamp: new Date().toISOString(),
            },
          ]);
          return;
        }

        if (iterData.status === 'self_correcting' && iterData.nextScript) {
          activeScript = iterData.nextScript;
          if (iterData.verifyCommand) activeVerifyCmd = iterData.verifyCommand;
          setMissions((prev) =>
            prev.map((m) =>
              m.id === mission.id
                ? {
                    ...m,
                    status: 'self_correcting',
                    currentCycle: cycle,
                    maxCycles,
                    currentScript: activeScript,
                    verifyCommand: activeVerifyCmd,
                    lastCritique: iterData.critique || 'Aplicando autocorreção...',
                  }
                : m
            )
          );
          continue;
        }

        const failCritique = iterData.critique || 'A missão encerrou sem passar na validação.';
        setMissions((prev) =>
          prev.map((m) =>
            m.id === mission.id
              ? {
                  ...m,
                  status: 'failed',
                  currentCycle: cycle,
                  maxCycles,
                  lastCritique: failCritique,
                }
              : m
          )
        );
        await recordAudit({
          title: mission.title,
          category: 'mission',
          riskLevel: 'medium',
          decision: 'Falha',
          target: `~/${mission.workspaceFolder}/${mission.targetFileName}`,
          details: failCritique.slice(0, 220),
        });
        return;
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Falha na missão autônoma.';
      setMissions((prev) =>
        prev.map((m) =>
          m.id === mission.id
            ? {
                ...m,
                status: 'failed',
                errorMessage: msg,
              }
            : m
        )
      );
      setUiNotice(msg);
    } finally {
      setRunningMissionId(null);
    }
  };

  const handleStartMission = (mission: AutonomousMission, maxCycles: number) => {
    void executeAutonomousMission(mission, maxCycles);
  };

  const handleResumeMission = (mission: AutonomousMission) => {
    void executeAutonomousMission(mission, mission.maxCycles);
  };

  const handleDenyMission = async (mission: AutonomousMission) => {
    setMissions((prev) =>
      prev.map((m) => (m.id === mission.id ? { ...m, status: 'denied' } : m))
    );
    await recordAudit({
      title: mission.title,
      category: 'mission',
      riskLevel: 'medium',
      decision: 'Negado',
      target: `~/${mission.workspaceFolder}/${mission.targetFileName}`,
      details: 'Missão autônoma cancelada pelo usuário na Fila de Concessão.',
    });
  };

  const handleOpenBlenderGui = async (mission: AutonomousMission) => {
    if (!mission.blendOutputPath) return;
    setUiNotice(null);
    try {
      await openBlenderGui(agentUrl, agentToken, mission.blendOutputPath);
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Erro ao abrir Blender GUI.');
    }
  };

  // Monitoramento continuo opcional com frame-diff e timeout de 10 minutos
  useEffect(() => {
    if (!liveScreenMonitor || !agentStatus.connected) return;
    const startedAt = Date.now();
    const tick = async () => {
      if (Date.now() - startedAt > 10 * 60 * 1000) {
        setLiveScreenMonitor(false);
        setUiNotice('Monitoramento ao vivo encerrado automaticamente após 10 min para poupar seu PC e cota.');
        return;
      }
      try {
        const peek = await captureScreenPeekClient(agentUrl, agentToken);
        if (peek.changed && peek.screenshotDataUrl) {
          const snapAction: ProposedAction = {
            id: `act_peek_${Date.now()}`,
            toolName: 'propose_screen_vision_action',
            category: 'vision_input',
            title: 'Monitoramento Contínuo (Frame alterado)',
            summary: `Tela atualizada em DPI real (${peek.screenWidth || '?'}x${peek.screenHeight || '?'}).`,
            riskLevel: 'low',
            requiresLocalAgent: true,
            args: { action: 'capture_screen' },
            status: 'executed',
            createdAt: new Date().toISOString(),
            executedAt: new Date().toISOString(),
            screenshotDataUrl: peek.screenshotDataUrl,
          };
          setProposedActions((prev) => [
            snapAction,
            ...prev.filter((a) => !a.id.startsWith('act_peek_')).slice(0, 20),
          ]);
        }
      } catch {
        // Silencioso em ciclo de monitoramento leve
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 8000);
    return () => window.clearInterval(id);
  }, [liveScreenMonitor, agentStatus.connected, agentUrl, agentToken]);

  const handleRunGitHubEvolutionScan = useCallback(
    async (force = false): Promise<number> => {
      const existingRepos = evolutionProposals.map((e) => e.repoFullName);
      const res = await fetch('/api/jarvis/evolution/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ existingRepos, force }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        proposals?: Array<Omit<EvolutionProposal, 'id' | 'status' | 'createdAt' | 'updatedAt'>>;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Falha na varredura do GitHub.');
      }
      const incoming = Array.isArray(data.proposals) ? data.proposals : [];
      let addedCount = 0;
      const currentUid = latestContextRef.current.userUid;
      for (const draft of incoming) {
        if (existingRepos.some((r) => r.toLowerCase() === draft.repoFullName.toLowerCase())) {
          continue;
        }
        if (currentUid) {
          const saved = await saveEvolutionProposal(currentUid, draft);
          setEvolutionProposals((prev) => [saved, ...prev]);
        } else {
          const now = new Date().toISOString();
          setEvolutionProposals((prev) => [
            {
              id: `local_evo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              ...draft,
              status: 'pending',
              createdAt: now,
              updatedAt: now,
            },
            ...prev,
          ]);
        }
        addedCount++;
      }
      if (addedCount > 0) {
        const sectors = Array.from(
          new Set(incoming.map((d) => d.sector || d.category))
        ).slice(0, 3);
        const promptText = `Senhor, encontrei ${addedCount} proposta(s) de melhoria para ${sectors.join(', ')}. Posso apresentar agora?`;
        pushProactiveAlert(promptText, promptText);
      }
      return addedCount;
    },
    [evolutionProposals, pushProactiveAlert]
  );

  // Varredura silenciosa respeitando Guarda 8GB (reduz ou pausa em amarelo/vermelho)
  const initialEvoScannedRef = useRef(false);
  useEffect(() => {
    if (!authReady || !autoEvolutionEnabled || initialEvoScannedRef.current) return;
    if (huntThrottleLevel === 'paused') return;
    initialEvoScannedRef.current = true;
    const delayMs = huntThrottleLevel === 'reduced' ? 12000 : 3500;
    const t = window.setTimeout(() => {
      void handleRunGitHubEvolutionScan(false).catch(() => {});
    }, delayMs);
    return () => window.clearTimeout(t);
  }, [authReady, autoEvolutionEnabled, huntThrottleLevel, handleRunGitHubEvolutionScan]);

  // Briefing Diario automatico no boot (1x ao dia quando ativado)
  useEffect(() => {
    if (!authReady || !dailyBriefingEnabled || briefingTriggeredRef.current) return;
    briefingTriggeredRef.current = true;
    try {
      const todayKey = new Date().toISOString().slice(0, 10);
      const lastDate = localStorage.getItem(STORAGE_KEYS.briefingLastDate);
      if (lastDate === todayKey) return;
    } catch {
      // Ignora
    }
    const t = window.setTimeout(() => {
      void handleFetchDailyBriefing(true);
    }, 2800);
    return () => window.clearTimeout(t);
  }, [authReady, dailyBriefingEnabled, handleFetchDailyBriefing]);

  // Poll de lembretes (a cada 20s): dispara "Senhor, tenho um recado para o senhor." 2h antes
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

  // Calibragem automatica de modelos em momentos ociosos (>= 45s parado, max 1x a cada 10min)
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

  const handleApproveEvolution = async (proposal: EvolutionProposal) => {
    setUiNotice(null);
    try {
      const currentUid = latestContextRef.current.userUid;
      if (currentUid && !proposal.id.startsWith('local_evo_')) {
        await updateEvolutionProposalStatus(currentUid, proposal.id, 'approved');
      }
      setEvolutionProposals((prev) =>
        prev.map((e) => (e.id === proposal.id ? { ...e, status: 'approved' } : e))
      );

      if (proposal.installMethod !== 'reference_only' && proposal.suggestedEndpointOrCmd) {
        const createdMcp = await handleAddMcpServer({
          name: proposal.title,
          transport: proposal.installMethod === 'remote_mcp' ? 'remote_http' : 'local_stdio',
          endpointOrCommand: proposal.suggestedEndpointOrCmd,
          args: proposal.suggestedArgs || [],
          description: `${proposal.whatItDoes} (${proposal.repoFullName})`.slice(0, 280),
          requireConcession: true,
        });
        try {
          if (createdMcp.transport === 'remote_http') {
            const tools = await discoverRemoteMcpToolsClient(createdMcp.endpointOrCommand);
            handleUpdateDiscoveredTools(
              createdMcp.id,
              tools,
              'ok',
              `${tools.length} ferramenta(s) descoberta(s) automaticamente.`
            );
          } else if (agentStatus.connected) {
            const tools = await discoverLocalMcpToolsClient(
              agentUrl,
              agentToken,
              createdMcp.endpointOrCommand,
              createdMcp.args
            );
            handleUpdateDiscoveredTools(
              createdMcp.id,
              tools,
              'ok',
              `${tools.length} ferramenta(s) local(is) descoberta(s).`
            );
          }
        } catch {
          // Servidor registrado; usuario pode re-descobrir na aba MCP & Modulos
        }
      }

      // Pipeline Global de Integracao: destila Skill + Memoria no Cerebro para Voz, Chat e Comando
      let integratedSummary = '';
      try {
        const intRes = await fetch('/api/jarvis/evolution/integrate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ proposal }),
        });
        const intData = (await intRes.json()) as {
          ok?: boolean;
          skill?: { title: string; domain: SkillDomain; summary: string; validatedScript: string };
          memory?: { category: CerebroMemory['category']; title: string; content: string; sourceUrl?: string };
        };
        if (intRes.ok && intData.ok) {
          if (intData.skill) {
            if (currentUid) {
              const savedSk = await saveValidatedSkill(currentUid, intData.skill);
              setSkills((prev) => [savedSk, ...prev]);
            } else {
              const nowIso = new Date().toISOString();
              setSkills((prev) => [
                {
                  id: `local_sk_${Date.now()}`,
                  ...intData.skill!,
                  usageCount: 1,
                  createdAt: nowIso,
                  updatedAt: nowIso,
                },
                ...prev,
              ]);
            }
          }
          if (intData.memory) {
            await handleAddMemory(intData.memory);
          }
          integratedSummary = ' Skill e memória de protocolo integradas ao Cérebro e à Voz ao Vivo.';
        }
      } catch {
        // Nao bloqueia a aprovacao se a destilacao offline falhar
      }

      await recordAudit({
        title: `Auto-Evolução: ${proposal.title}`,
        category: 'evolution',
        riskLevel: proposal.compatibility8Gb === 'safe' ? 'low' : 'medium',
        decision: 'Autorizado',
        target: proposal.repoFullName,
        details: `${proposal.installMethod} (~${proposal.ramEstimateMb} MB)${integratedSummary}`,
      });

      const doneMsg = `Proposta "${proposal.title}" aprovada e integrada em todo o sistema.${integratedSummary}`;
      setUiNotice(doneMsg);
      setMessages((prev) => [
        ...prev,
        {
          id: `msg_${Date.now()}_evo`,
          role: 'model',
          text: doneMsg,
          timestamp: new Date().toISOString(),
          providerLabel: 'Auto-Evolução Global',
        },
      ]);
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Erro ao aprovar proposta.');
    }
  };

  const handleApproveEvolutionRef = useRef(handleApproveEvolution);
  handleApproveEvolutionRef.current = handleApproveEvolution;

  const handleRejectEvolution = async (proposal: EvolutionProposal) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid && !proposal.id.startsWith('local_evo_')) {
      await updateEvolutionProposalStatus(currentUid, proposal.id, 'rejected');
    }
    setEvolutionProposals((prev) =>
      prev.map((e) => (e.id === proposal.id ? { ...e, status: 'rejected' } : e))
    );
    await recordAudit({
      title: `Auto-Evolução: ${proposal.title}`,
      category: 'evolution',
      riskLevel: 'low',
      decision: 'Negado',
      target: proposal.repoFullName,
      details: 'Rejeitada na Fila de Concessão (Quarentena).',
    });
  };

  const handleCaptureHdNow = async (cropCenter = false) => {
    if (!agentStatus.connected) {
      setUiNotice('Conecte o Agente Local v5.3 para capturar a tela em HD.');
      return;
    }
    setUiNotice(null);
    const w = window.screen.width || 1920;
    const h = window.screen.height || 1080;
    const region = cropCenter
      ? {
          x: Math.round(w * 0.2),
          y: Math.round(h * 0.15),
          width: Math.round(w * 0.6),
          height: Math.round(h * 0.65),
        }
      : undefined;

    const action: ProposedAction = {
      id: `act_vis_${Date.now()}`,
      toolName: 'propose_screen_vision_action',
      category: 'vision_input',
      title: cropCenter ? 'Ghost Pilot: Zoom HD Centro (DPI 1:1)' : 'Ghost Pilot: Captura HD da Tela',
      summary: cropCenter
        ? 'Recorte nítido da região central da tela em DPI real.'
        : 'Captura nítida da tela inteira em DPI 1:1.',
      riskLevel: 'low',
      requiresLocalAgent: true,
      args: { action: 'capture_screen', ...(region ? { region } : {}) },
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    setProposedActions((prev) => [action, ...prev]);
    setRightDrawerOpen(true);
    await handleApproveAction(action);
  };

  const handleExportBackup = useCallback(() => {
    const payload = {
      schemaVersion: '5.3.0',
      exportedAt: new Date().toISOString(),
      settings: {
        personalityMode,
        voiceName,
        vadSensitivity,
        cognitiveMode,
        visualTheme,
        defaultMissionCycles,
        openRoutingPriority,
        preferredOpenFamily,
        crossReviewEnabled,
        autoEvolutionEnabled,
        dailyBriefingEnabled,
      },
      permissionPolicy: policy,
      memories,
      episodes,
      skills,
      mcpServers,
      chatThreads,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `jarvis-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setUiNotice('Backup JSON do Cérebro exportado com sucesso.');
  }, [
    autoEvolutionEnabled,
    chatThreads,
    cognitiveMode,
    crossReviewEnabled,
    dailyBriefingEnabled,
    defaultMissionCycles,
    episodes,
    mcpServers,
    memories,
    openRoutingPriority,
    personalityMode,
    policy,
    preferredOpenFamily,
    skills,
    vadSensitivity,
    visualTheme,
    voiceName,
  ]);

  const handleImportBackup = useCallback(
    async (rawJson: unknown): Promise<{ ok: boolean; message: string }> => {
      if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
        return { ok: false, message: 'Estrutura de backup JSON inválida.' };
      }
      const data = rawJson as {
        settings?: Partial<{
          personalityMode: PersonalityMode;
          voiceName: string;
          vadSensitivity: VadSensitivity;
          cognitiveMode: CognitiveMode;
          visualTheme: VisualTheme;
          defaultMissionCycles: number;
          openRoutingPriority: OpenRoutingPriority;
          preferredOpenFamily: PreferredOpenFamily;
          crossReviewEnabled: boolean;
          autoEvolutionEnabled: boolean;
          dailyBriefingEnabled: boolean;
        }>;
        permissionPolicy?: Partial<PermissionPolicy>;
        memories?: CerebroMemory[];
        episodes?: ConversationEpisode[];
        skills?: ValidatedSkill[];
        mcpServers?: McpServerConfig[];
        chatThreads?: ChatThread[];
      };

      const uid = user && user.emailVerified ? user.uid : null;
      let restoredMems = 0;
      let restoredEps = 0;
      let restoredSkills = 0;
      let restoredMcps = 0;

      if (data.settings && typeof data.settings === 'object') {
        const s = data.settings;
        if (s.personalityMode) setPersonalityMode(s.personalityMode);
        if (s.voiceName) setVoiceName(s.voiceName);
        if (s.vadSensitivity) setVadSensitivity(s.vadSensitivity);
        if (s.cognitiveMode) setCognitiveMode(s.cognitiveMode);
        if (s.visualTheme) setVisualTheme(s.visualTheme);
        if (typeof s.defaultMissionCycles === 'number') setDefaultMissionCycles(s.defaultMissionCycles);
        if (s.openRoutingPriority) setOpenRoutingPriority(s.openRoutingPriority);
        if (s.preferredOpenFamily) setPreferredOpenFamily(s.preferredOpenFamily);
        if (typeof s.crossReviewEnabled === 'boolean') setCrossReviewEnabled(s.crossReviewEnabled);
        if (typeof s.autoEvolutionEnabled === 'boolean') setAutoEvolutionEnabled(s.autoEvolutionEnabled);
        if (typeof s.dailyBriefingEnabled === 'boolean') setDailyBriefingEnabled(s.dailyBriefingEnabled);
        if (uid) {
          void updateUserProfileSettings(uid, s).catch(() => {});
        }
      }

      if (data.permissionPolicy && typeof data.permissionPolicy === 'object') {
        const mergedPolicy: PermissionPolicy = { ...DEFAULT_PERMISSION_POLICY, ...data.permissionPolicy };
        setPolicy(mergedPolicy);
        try {
          localStorage.setItem(STORAGE_KEYS.permissionPolicy, JSON.stringify(mergedPolicy));
        } catch {
          // Ignora
        }
      }

      if (Array.isArray(data.chatThreads) && data.chatThreads.length > 0) {
        const validThreads = data.chatThreads.filter(
          (t) => t && typeof t.id === 'string' && Array.isArray(t.messages)
        );
        if (validThreads.length > 0) {
          setChatThreads((prev) => {
            const seen = new Set(prev.map((t) => t.id));
            const merged = [...prev, ...validThreads.filter((t) => !seen.has(t.id))].slice(0, 40);
            try {
              localStorage.setItem(STORAGE_KEYS.chatThreads, JSON.stringify(merged));
            } catch {
              // Ignora
            }
            return merged;
          });
        }
      }

      if (Array.isArray(data.memories)) {
        const existingKeys = new Set(memories.map((m) => `${m.title.toLowerCase()}::${m.content.slice(0, 60)}`));
        const newlyAdded: CerebroMemory[] = [];
        for (const item of data.memories.slice(0, 60)) {
          if (!item || !item.title || !item.content) continue;
          const key = `${String(item.title).toLowerCase()}::${String(item.content).slice(0, 60)}`;
          if (existingKeys.has(key)) continue;
          existingKeys.add(key);
          if (uid) {
            try {
              const saved = await saveCerebroMemory(uid, {
                category: item.category || 'knowledge',
                title: item.title,
                content: item.content,
                aliases: item.aliases,
                sourceUrl: item.sourceUrl,
              });
              newlyAdded.push(saved);
              restoredMems++;
              continue;
            } catch {
              // Fallback local
            }
          }
          newlyAdded.push({
            ...item,
            id: item.id || `local_${Date.now()}_${restoredMems}`,
            createdAt: item.createdAt || new Date().toISOString(),
            updatedAt: item.updatedAt || new Date().toISOString(),
          });
          restoredMems++;
        }
        if (newlyAdded.length > 0) {
          setMemories((prev) => [...newlyAdded, ...prev]);
        }
      }

      if (Array.isArray(data.episodes)) {
        const existingEpIds = new Set(episodes.map((e) => e.id));
        const newlyAddedEps: ConversationEpisode[] = [];
        for (const ep of data.episodes.slice(0, 30)) {
          if (!ep || !ep.transcriptText) continue;
          const epId = ep.id || `ep_imp_${Date.now()}_${restoredEps}`;
          if (existingEpIds.has(epId)) continue;
          existingEpIds.add(epId);
          if (uid) {
            try {
              const saved = await upsertConversationEpisode(uid, epId, {
                sessionLabel: ep.sessionLabel || 'Sessão Restaurada',
                summary: ep.summary || 'Diálogo restaurado via backup JSON',
                transcriptText: ep.transcriptText,
                turnCount: ep.turnCount || 1,
                isNew: true,
              });
              newlyAddedEps.push(saved);
              restoredEps++;
              continue;
            } catch {
              // Fallback local
            }
          }
          newlyAddedEps.push({
            ...ep,
            id: epId,
            createdAt: ep.createdAt || new Date().toISOString(),
            updatedAt: ep.updatedAt || new Date().toISOString(),
          });
          restoredEps++;
        }
        if (newlyAddedEps.length > 0) {
          setEpisodes((prev) => [...newlyAddedEps, ...prev]);
        }
      }

      if (Array.isArray(data.skills)) {
        const existingSk = new Set(skills.map((s) => s.title.toLowerCase()));
        const newlyAddedSk: ValidatedSkill[] = [];
        for (const sk of data.skills.slice(0, 40)) {
          if (!sk || !sk.title || !sk.validatedScript) continue;
          if (existingSk.has(sk.title.toLowerCase())) continue;
          existingSk.add(sk.title.toLowerCase());
          if (uid) {
            try {
              const saved = await saveValidatedSkill(uid, {
                title: sk.title,
                domain: sk.domain || 'code',
                summary: sk.summary || 'Skill restaurada',
                validatedScript: sk.validatedScript,
              });
              newlyAddedSk.push(saved);
              restoredSkills++;
              continue;
            } catch {
              // Fallback local
            }
          }
          newlyAddedSk.push({
            ...sk,
            id: sk.id || `local_sk_${Date.now()}_${restoredSkills}`,
            createdAt: sk.createdAt || new Date().toISOString(),
            updatedAt: sk.updatedAt || new Date().toISOString(),
          });
          restoredSkills++;
        }
        if (newlyAddedSk.length > 0) {
          setSkills((prev) => [...newlyAddedSk, ...prev]);
        }
      }

      if (Array.isArray(data.mcpServers)) {
        const existingMcp = new Set(mcpServers.map((m) => `${m.name.toLowerCase()}::${m.endpointOrCommand}`));
        const newlyAddedMcp: McpServerConfig[] = [];
        for (const srv of data.mcpServers.slice(0, 20)) {
          if (!srv || !srv.name || !srv.endpointOrCommand) continue;
          const key = `${srv.name.toLowerCase()}::${srv.endpointOrCommand}`;
          if (existingMcp.has(key)) continue;
          existingMcp.add(key);
          if (uid) {
            try {
              const saved = await saveMcpServer(uid, {
                name: srv.name,
                transport: srv.transport === 'local_stdio' ? 'local_stdio' : 'remote_http',
                endpointOrCommand: srv.endpointOrCommand,
                args: Array.isArray(srv.args) ? srv.args : [],
                description: srv.description || 'Plugin MCP restaurado',
                requireConcession: srv.requireConcession !== false,
              });
              newlyAddedMcp.push(saved);
              restoredMcps++;
              continue;
            } catch {
              // Fallback local
            }
          }
          newlyAddedMcp.push({
            ...srv,
            id: srv.id || `local_mcp_${Date.now()}_${restoredMcps}`,
            createdAt: srv.createdAt || new Date().toISOString(),
            updatedAt: srv.updatedAt || new Date().toISOString(),
          });
          restoredMcps++;
        }
        if (newlyAddedMcp.length > 0) {
          setMcpServers((prev) => [...newlyAddedMcp, ...prev]);
        }
      }

      return {
        ok: true,
        message: `Backup restaurado: ${restoredMems} memórias, ${restoredEps} episódios, ${restoredSkills} skills e ${restoredMcps} plugins MCP.`,
      };
    },
    [episodes, mcpServers, memories, skills, user]
  );

  const handleVideoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setAnalyzingVideo(true);
    setUiNotice(null);
    setLeftDrawerOpen(true);

    try {
      const bundle = await extractVideoKeyframes(file, 8);
      const res = await fetch('/api/jarvis/analyze-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          frames: bundle.frames,
          fileName: bundle.fileName,
          durationSec: bundle.durationSec,
          width: bundle.width,
          height: bundle.height,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        summary?: string;
        deliverable?: StudioDeliverable;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.deliverable) {
        throw new Error(data.error || 'Falha ao analisar vídeo quadro a quadro.');
      }
      const deliverable = data.deliverable;
      setActiveStudioDeliverable(deliverable);
      setMessages((prev) => [
        ...prev,
        {
          id: `msg_${Date.now()}_vid`,
          role: 'model',
          text: `Vídeo "${bundle.fileName}" analisado frame a frame (${bundle.durationSec}s):\n\n${data.summary || deliverable.summary}`,
          timestamp: new Date().toISOString(),
          studioDeliverable: deliverable,
        },
      ]);
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Erro ao inspecionar vídeo.');
    } finally {
      setAnalyzingVideo(false);
    }
  };

  const handleSendBlenderScriptToConcession = (title: string, pythonScript: string) => {
    const hwWarning =
      agentStatus.hardwareTier === 'red'
        ? `ALERTA 8 GB RAM CRÍTICO (${agentStatus.ramFreeGb?.toFixed(1)} GB livres): feche apps pesados antes de abrir no Blender.`
        : agentStatus.hardwareTier === 'yellow'
          ? `Aviso (${agentStatus.ramFreeGb?.toFixed(1)} GB livres): Blender será aberto em prioridade baixa.`
          : undefined;

    const proposal: ProposedAction = {
      id: `act_bld_${Date.now()}`,
      toolName: 'propose_blender_modeling',
      category: 'blender',
      title: `Enviar para Blender: ${title}`,
      summary: 'Executa o script Python 3D correspondente à cena aprovada no Estúdio Web.',
      hardwareGuardWarning: hwWarning,
      riskLevel: 'medium',
      requiresLocalAgent: true,
      args: { projectTitle: title, pythonScript, openGui: true },
      previewCode: pythonScript,
      previewLanguage: 'python',
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    setActiveStudioDeliverable(null);
    setProposedActions((prev) => [proposal, ...prev]);
    setRightDrawerOpen(true);
  };

  const handleSendFfmpegToConcession = (title: string, command: string) => {
    const proposal: ProposedAction = {
      id: `act_ff_${Date.now()}`,
      toolName: 'run_ffmpeg_light',
      category: 'studio',
      title: `FFmpeg Leve: ${title}`,
      summary: 'Processamento leve de mídia (-threads 2, BelowNormal) na sandbox Jarvis_Workspace.',
      riskLevel: 'medium',
      requiresLocalAgent: true,
      args: { operation: 'probe', inputPath: '~/Videos', outputName: 'saida_jarvis.mp4' },
      previewCode: command,
      previewLanguage: 'powershell',
      status: 'pending',
      createdAt: new Date().toISOString(),
    };
    setActiveStudioDeliverable(null);
    setProposedActions((prev) => [proposal, ...prev]);
    setRightDrawerOpen(true);
  };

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
    setChatThreads((prev) => [
      {
        id: newId,
        title: 'Nova Conversa',
        messages: freshMessages,
        createdAt: now,
        updatedAt: now,
      },
      ...prev,
    ].slice(0, 40));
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

  // Notifica Voz ao Vivo quando novas propostas surgem durante chamada aberta
  useEffect(() => {
    const pendingEvos = evolutionProposals.filter((e) => e.status === 'pending');
    const unannounced = pendingEvos.filter((e) => !announcedEvolutionIdsRef.current.has(e.id));
    if (unannounced.length === 0) return;
    if (
      wsRef.current &&
      wsRef.current.readyState === WebSocket.OPEN &&
      voiceState !== 'disconnected' &&
      voiceState !== 'standby_wake'
    ) {
      unannounced.forEach((e) => announcedEvolutionIdsRef.current.add(e.id));
      const sectors = Array.from(new Set(unannounced.map((e) => e.sector || e.category))).slice(0, 3);
      wsRef.current.send(
        JSON.stringify({
          type: 'proactive_alert',
          text: `[SISTEMA EVOLUTION] Encontrei ${unannounced.length} proposta(s) de melhoria para ${sectors.join(', ')}. Pergunte ao senhor: "Senhor, encontrei ${unannounced.length} proposta(s) de melhoria para ${sectors.join(', ')}. Posso apresentar agora?"`,
        })
      );
    }
  }, [evolutionProposals, voiceState]);

  const pendingEvoCount = evolutionProposals.filter((e) => e.status === 'pending').length;
  const pendingCount =
    proposedActions.filter((a) => a.status === 'pending').length +
    missions.filter((m) => m.status === 'awaiting_concession' || m.status === 'paused_quota').length +
    pendingEvoCount;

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

            {/* Subtle live transcription overlay above bottom dock */}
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

              {/* Monitor compacto de cotas e teto gratuito */}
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
                      {cloudProviders.filter((p) => p.configured).length}/{cloudProviders.length || 5} ativos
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
                            .replace(/\[BLOCO COPI[ÁA]VEL(?:\s*:[^\]]*)?\][\s\S]*?\[\/BLOCO COPI[ÁA]VEL\]/gi, '')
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
                                onClick={() => void sendMessageToJarvis('Não, mantém o que eu pedi')}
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
                                msg.crossReview.passed ? 'text-emerald-400 font-medium' : 'text-amber-300 font-medium'
                              }
                            >
                              Revisor Cruzado ({msg.crossReview.reviewerLabel} · {msg.crossReview.qualityScore}/10)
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
                    <p className="text-[11px] font-medium text-slate-400">
                      Sugestões para começar:
                    </p>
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
                  agentConnected={agentStatus.connected}
                  browserFolderName={browserFolderHandle?.name ?? null}
                  executingId={executingId}
                  runningMissionId={runningMissionId}
                  visualTheme={visualTheme}
                  defaultMissionCycles={defaultMissionCycles}
                  onApprove={handleApproveAction}
                  onDeny={handleDenyAction}
                  onStartMission={handleStartMission}
                  onResumeMission={handleResumeMission}
                  onDenyMission={handleDenyMission}
                  onOpenBlenderGui={handleOpenBlenderGui}
                  onOpenAgentSetup={() => setActiveTab('agent')}
                  onLocateOnScreenshot={handleLocateOnScreenshot}
                  onCropScreenshot={() => void handleCaptureHdNow(true)}
                  onApproveEvolution={(evo) => void handleApproveEvolution(evo)}
                  onRejectEvolution={(evo) => void handleRejectEvolution(evo)}
                />
              </div>
            </div>
          </div>

          {/* Unified Bottom Live Voice & Command Dock (Collapsible capsule, no backdrop-blur) */}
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
            personalityMode={personalityMode}
            voiceName={voiceName}
            vadSensitivity={vadSensitivity}
            cognitiveMode={cognitiveMode}
            visualTheme={visualTheme}
            defaultMissionCycles={defaultMissionCycles}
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
            onExportBackup={handleExportBackup}
            onImportBackup={handleImportBackup}
          />
        </main>
      )}

      {activeTab === 'modules' && (
        <main className="flex-1 overflow-y-auto">
          <ModulesView
            mcpServers={mcpServers}
            agentConnected={agentStatus.connected}
            agentUrl={agentUrl}
            agentToken={agentToken}
            pendingEvolutionCount={pendingEvoCount}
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
