import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { signInWithPopup, signOut, type User } from 'firebase/auth';
import { DEFAULT_PERMISSION_POLICY, STORAGE_KEYS } from '../lib/appHelpers';
import {
  createScheduledTask,
  createWorkspace,
  deleteCerebroMemory,
  deleteEpisode,
  deleteMcpServer,
  deleteScheduledTask,
  deleteSkill,
  deleteWorkspace,
  loadEvolutionProposals,
  loadEvolutionSectors,
  loadScheduledTasks,
  saveCerebroMemory,
  saveEvolutionProposal,
  saveEvolutionSector,
  saveMcpServer,
  saveValidatedSkill,
  toggleMcpServerEnabled,
  toggleScheduledTaskEnabled,
  updateEvolutionProposalStatus,
  updateEvolutionSectorStatus,
  updateUserProfileSettings,
  upsertConversationEpisode,
} from '../lib/cerebroStore';
import { auth, googleProvider } from '../lib/firebase';
import { discoverLocalMcpToolsClient, discoverRemoteMcpToolsClient } from '../lib/localBridge';
import { mergeById, vaultLoadBundle } from '../lib/localVault';
import type {
  AuditEntry,
  CerebroMemory,
  ChatMessage,
  ChatThread,
  CloudProviderStatus,
  CloudWorkerStatus,
  CognitiveMode,
  ConversationEpisode,
  CopyableBlock,
  CustomEvolutionSector,
  EvolutionProposal,
  HuntThrottleLevel,
  McpServerConfig,
  McpToolSchema,
  OpenRoutingPriority,
  PermissionPolicy,
  PersonalityMode,
  PreferredOpenFamily,
  ProjectWorkspace,
  ScheduledTask,
  ScheduledTaskType,
  SkillDomain,
  VadSensitivity,
  ValidatedSkill,
  VisualTheme,
} from '../types/jarvis';

interface UseCerebroActionsParams {
  user: User | null;
  authReady: boolean;
  userUidRef: MutableRefObject<string | null>;
  latestContextRef: MutableRefObject<{ userUid: string | null; systemTelemetry: unknown }>;
  agentConnected: boolean;
  agentUrl: string;
  agentToken: string;
  activeWorkspaceId: string;
  setActiveWorkspaceId: Dispatch<SetStateAction<string>>;
  defaultWorkspaceId: string;
  setDefaultWorkspaceId: Dispatch<SetStateAction<string>>;
  workspaces: ProjectWorkspace[];
  setWorkspaces: Dispatch<SetStateAction<ProjectWorkspace[]>>;
  memories: CerebroMemory[];
  setMemories: Dispatch<SetStateAction<CerebroMemory[]>>;
  episodes: ConversationEpisode[];
  setEpisodes: Dispatch<SetStateAction<ConversationEpisode[]>>;
  skills: ValidatedSkill[];
  setSkills: Dispatch<SetStateAction<ValidatedSkill[]>>;
  mcpServers: McpServerConfig[];
  setMcpServers: Dispatch<SetStateAction<McpServerConfig[]>>;
  evolutionProposals: EvolutionProposal[];
  setEvolutionProposals: Dispatch<SetStateAction<EvolutionProposal[]>>;
  evolutionSectors: CustomEvolutionSector[];
  setEvolutionSectors: Dispatch<SetStateAction<CustomEvolutionSector[]>>;
  scheduledTasks: ScheduledTask[];
  setScheduledTasks: Dispatch<SetStateAction<ScheduledTask[]>>;
  chatThreads: ChatThread[];
  setChatThreads: Dispatch<SetStateAction<ChatThread[]>>;
  policy: PermissionPolicy;
  setPolicy: Dispatch<SetStateAction<PermissionPolicy>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setUiNotice: Dispatch<SetStateAction<string | null>>;
  setAuthDomainNotice: Dispatch<SetStateAction<{ hostname: string; message: string } | null>>;
  setLeftDrawerOpen: Dispatch<SetStateAction<boolean>>;
  setCloudWorkerStatus: Dispatch<SetStateAction<CloudWorkerStatus | null>>;
  getAuthHeaders: (extra?: Record<string, string>) => Promise<Record<string, string>>;
  fetchCloudWorkerStatus: () => Promise<void>;
  pushProactiveAlert: (noticeText: string, chatText?: string) => void;
  recordAudit: (entry: Omit<AuditEntry, 'id' | 'timestamp'>) => Promise<void>;
  personalityMode: PersonalityMode;
  setPersonalityMode: Dispatch<SetStateAction<PersonalityMode>>;
  voiceName: string;
  setVoiceName: Dispatch<SetStateAction<string>>;
  vadSensitivity: VadSensitivity;
  setVadSensitivity: Dispatch<SetStateAction<VadSensitivity>>;
  cognitiveMode: CognitiveMode;
  setCognitiveMode: Dispatch<SetStateAction<CognitiveMode>>;
  visualTheme: VisualTheme;
  setVisualTheme: Dispatch<SetStateAction<VisualTheme>>;
  defaultMissionCycles: number;
  setDefaultMissionCycles: Dispatch<SetStateAction<number>>;
  ghostPilotMaxSteps: number;
  setGhostPilotMaxSteps: Dispatch<SetStateAction<number>>;
  disabledModules: string[];
  setDisabledModules: Dispatch<SetStateAction<string[]>>;
  openRoutingPriority: OpenRoutingPriority;
  setOpenRoutingPriority: Dispatch<SetStateAction<OpenRoutingPriority>>;
  preferredOpenFamily: PreferredOpenFamily;
  setPreferredOpenFamily: Dispatch<SetStateAction<PreferredOpenFamily>>;
  crossReviewEnabled: boolean;
  setCrossReviewEnabled: Dispatch<SetStateAction<boolean>>;
  autoEvolutionEnabled: boolean;
  setAutoEvolutionEnabled: Dispatch<SetStateAction<boolean>>;
  dailyBriefingEnabled: boolean;
  setDailyBriefingEnabled: Dispatch<SetStateAction<boolean>>;
  huntThrottleLevel: HuntThrottleLevel;
  onMemorySaved?: (latestMemories?: CerebroMemory[]) => void;
}

export function useCerebroActions(params: UseCerebroActionsParams) {
  const {
    user,
    authReady,
    userUidRef,
    latestContextRef,
    agentConnected,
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
    setScheduledTasks,
    chatThreads,
    setChatThreads,
    policy,
    setPolicy,
    setMessages,
    setUiNotice,
    setAuthDomainNotice,
    setLeftDrawerOpen,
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
    onMemorySaved,
  } = params;

  const memoriesRef = useRef<CerebroMemory[]>(memories);
  const inFlightMemoryKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    memoriesRef.current = memories;
  }, [memories]);

  const getMemoryDedupKey = (mem: { workspaceId?: string; title: string; content: string }) => {
    const scope = (mem.workspaceId || 'global').trim().toLowerCase() || 'global';
    const title = String(mem.title || '').trim().toLowerCase();
    const content = String(mem.content || '').trim().toLowerCase().slice(0, 120);
    return `${scope}::${title}::${content}`;
  };

  const [cloudProviders, setCloudProviders] = useState<CloudProviderStatus[]>([]);
  const [refreshingProviders, setRefreshingProviders] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [briefingLoading, setBriefingLoading] = useState(false);

  const initialEvoScannedRef = useRef(false);
  const briefingTriggeredRef = useRef(false);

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

  const handleSignInGoogle = async () => {
    setUiNotice(null);
    setAuthDomainNotice(null);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err: unknown) {
      const code =
        err && typeof err === 'object' && 'code' in err ? String((err as { code?: string }).code) : '';
      const rawMsg = err instanceof Error ? err.message : '';
      if (code === 'auth/unauthorized-domain' || rawMsg.includes('unauthorized-domain')) {
        setAuthDomainNotice({
          hostname: window.location.hostname,
          message:
            'Este domínio dinâmico ainda não está na lista de domínios autorizados do Firebase Auth. O Agente PC, voz e cofre local (IndexedDB + pasta dados/) continuam 100% operacionais mesmo sem login Google.',
        });
      } else if (code === 'auth/popup-closed-by-user') {
        setUiNotice('Login Google cancelado — o Agente Local e o cofre local seguem funcionando normalmente.');
      } else {
        setUiNotice(rawMsg || 'Não foi possível concluir o login Google (o Agente Local continua operacional).');
      }
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    userUidRef.current = null;
    setWorkspaces([]);
    setScheduledTasks([]);
    setEvolutionSectors([]);
    setActiveWorkspaceId('global');
    setDefaultWorkspaceId('global');
    const bundle = await vaultLoadBundle();
    setMemories(bundle.memories || []);
    setEpisodes(bundle.episodes || []);
    setSkills(bundle.skills || []);
    setMcpServers(bundle.mcpServers || []);
  };

  const handleUpdateSettings = async (updates: {
    personalityMode?: PersonalityMode;
    voiceName?: string;
    vadSensitivity?: VadSensitivity;
    cognitiveMode?: CognitiveMode;
    visualTheme?: VisualTheme;
    defaultMissionCycles?: number;
    ghostPilotMaxSteps?: number;
    defaultWorkspaceId?: string;
    disabledModules?: string[];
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
    const nextGhostMax =
      updates.ghostPilotMaxSteps !== undefined
        ? Math.min(15, Math.max(1, Math.round(updates.ghostPilotMaxSteps)))
        : ghostPilotMaxSteps;
    const nextDefaultWs = updates.defaultWorkspaceId ?? defaultWorkspaceId;
    const nextDisabledMods = updates.disabledModules ?? disabledModules;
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
    setGhostPilotMaxSteps(nextGhostMax);
    setDefaultWorkspaceId(nextDefaultWs);
    setDisabledModules(nextDisabledMods);
    setOpenRoutingPriority(nextRoutingPriority);
    setPreferredOpenFamily(nextPreferredFamily);
    setCrossReviewEnabled(nextCrossReview);
    setAutoEvolutionEnabled(nextAutoEvolution);
    setDailyBriefingEnabled(nextDailyBriefing);

    try {
      localStorage.setItem('jarvis_open_routing_priority', nextRoutingPriority);
      localStorage.setItem('jarvis_preferred_open_family', nextPreferredFamily);
      localStorage.setItem(STORAGE_KEYS.ghostPilotMaxSteps, String(nextGhostMax));
      localStorage.setItem(STORAGE_KEYS.disabledModules, JSON.stringify(nextDisabledMods));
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
        ghostPilotMaxSteps: nextGhostMax,
        defaultWorkspaceId: nextDefaultWs,
        disabledModules: nextDisabledMods,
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

  const handleAddMemory = async (inputMem: {
    category: CerebroMemory['category'];
    title: string;
    content: string;
    aliases?: string;
    sourceUrl?: string;
    workspaceId?: string;
  }): Promise<CerebroMemory> => {
    const scopeId = inputMem.workspaceId || activeWorkspaceId || 'global';
    const dedupKey = getMemoryDedupKey({ ...inputMem, workspaceId: scopeId });
    const existing = memoriesRef.current.find(
      (m) => getMemoryDedupKey(m) === dedupKey
    );
    if (existing) return existing;
    if (inFlightMemoryKeysRef.current.has(dedupKey)) {
      const now = new Date().toISOString();
      return {
        id: `pending_${Date.now()}`,
        ...inputMem,
        workspaceId: scopeId,
        createdAt: now,
        updatedAt: now,
      };
    }

    inFlightMemoryKeysRef.current.add(dedupKey);
    try {
      const currentUid = latestContextRef.current.userUid;
      let savedMem: CerebroMemory;
      if (currentUid) {
        try {
          savedMem = await saveCerebroMemory(currentUid, { ...inputMem, workspaceId: scopeId });
        } catch {
          // Fallback local para nunca perder memória em oscilação de rede/Firestore
          const now = new Date().toISOString();
          savedMem = {
            id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            ...inputMem,
            workspaceId: scopeId,
            createdAt: now,
            updatedAt: now,
          };
        }
      } else {
        const now = new Date().toISOString();
        savedMem = {
          id: `local_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          ...inputMem,
          workspaceId: scopeId,
          createdAt: now,
          updatedAt: now,
        };
      }
      memoriesRef.current = [savedMem, ...memoriesRef.current.filter((m) => m.id !== savedMem.id)];
      setMemories((prev) => [savedMem, ...prev.filter((m) => m.id !== savedMem.id)]);
      // Persiste imediatamente no cofre local (IndexedDB) + pasta dados/ + snapshot automático do PC
      queueMicrotask(() => {
        try {
          onMemorySaved?.(memoriesRef.current);
        } catch {
          // Ignora erro de flush secundario
        }
      });
      return savedMem;
    } finally {
      inFlightMemoryKeysRef.current.delete(dedupKey);
    }
  };

  const handleSelectWorkspace = (workspaceId: string) => {
    const clean = workspaceId.trim() || 'global';
    setActiveWorkspaceId(clean);
    try {
      localStorage.setItem(STORAGE_KEYS.activeWorkspaceId, clean);
    } catch {
      // Ignora
    }
  };

  const handleCreateWorkspace = async (inputWs: {
    name: string;
    description?: string;
    isDefault?: boolean;
  }) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid) {
      const created = await createWorkspace(currentUid, inputWs);
      setWorkspaces((prev) => [created, ...prev]);
      handleSelectWorkspace(created.id);
      if (inputWs.isDefault) {
        await handleUpdateSettings({ defaultWorkspaceId: created.id });
      }
      setUiNotice(`Workspace "${created.name}" criado e selecionado.`);
      return;
    }
    const now = new Date().toISOString();
    const localWs: ProjectWorkspace = {
      id: `ws_local_${Date.now()}`,
      slug: inputWs.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'projeto',
      name: inputWs.name.trim() || 'Projeto',
      description: inputWs.description,
      isDefault: Boolean(inputWs.isDefault),
      createdAt: now,
      updatedAt: now,
    };
    setWorkspaces((prev) => [localWs, ...prev]);
    handleSelectWorkspace(localWs.id);
    if (inputWs.isDefault) {
      await handleUpdateSettings({ defaultWorkspaceId: localWs.id });
    }
  };

  const handleDeleteWorkspace = async (workspaceId: string) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid && !workspaceId.startsWith('ws_local_')) {
      await deleteWorkspace(currentUid, workspaceId);
    }
    setWorkspaces((prev) => prev.filter((w) => w.id !== workspaceId));
    if (activeWorkspaceId === workspaceId) {
      handleSelectWorkspace('global');
    }
    if (defaultWorkspaceId === workspaceId) {
      await handleUpdateSettings({ defaultWorkspaceId: 'global' });
    }
  };

  const handleCreateScheduledTask = async (inputTask: {
    title: string;
    taskType: ScheduledTaskType;
    promptOrQuery: string;
    intervalMinutes: number;
    workspaceId?: string;
  }) => {
    const currentUid = latestContextRef.current.userUid;
    if (!currentUid) {
      setUiNotice('Faça login com Google para persistir tarefas agendadas no Firestore.');
      return;
    }
    const created = await createScheduledTask(currentUid, {
      ...inputTask,
      workspaceId: inputTask.workspaceId || activeWorkspaceId,
    });
    setScheduledTasks((prev) => [created, ...prev]);
    setUiNotice(`Tarefa "${created.title}" agendada no Firestore.`);
  };

  const handleToggleScheduledTask = async (task: ScheduledTask, enabled: boolean) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid) {
      await toggleScheduledTaskEnabled(currentUid, task, enabled);
    }
    setScheduledTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, enabled } : t)));
  };

  const handleDeleteScheduledTask = async (taskId: string) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid) {
      await deleteScheduledTask(currentUid, taskId);
    }
    setScheduledTasks((prev) => prev.filter((t) => t.id !== taskId));
  };

  const handleRunSchedulerTickNow = async () => {
    setUiNotice(null);
    try {
      const headers = await getAuthHeaders();
      const res = await fetch('/api/jarvis/scheduler/tick', {
        method: 'POST',
        headers,
        body: JSON.stringify({ forceEvolution: true }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        tasksExecuted?: number;
        evolutionProposalsCreated?: number;
        evolutionProposalsAdded?: number;
        sectorProposalsCreated?: number;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Não foi possível executar o ciclo agendado.');
      }
      const createdProposals = data.evolutionProposalsCreated ?? data.evolutionProposalsAdded ?? 0;
      const createdSectors = data.sectorProposalsCreated ?? 0;
      setUiNotice(
        `Ciclo em nuvem concluído: ${data.tasksExecuted || 0} tarefa(s) executada(s), ${createdProposals} proposta(s) nova(s)${createdSectors > 0 ? ` e ${createdSectors} setor(es) sugerido(s)` : ''}.`
      );
      const currentUid = latestContextRef.current.userUid;
      if (currentUid) {
        const [scheds, evos, sectors] = await Promise.all([
          loadScheduledTasks(currentUid),
          loadEvolutionProposals(currentUid),
          loadEvolutionSectors(currentUid),
        ]);
        setScheduledTasks(scheds);
        setEvolutionProposals((prev) => mergeById(prev, evos));
        setEvolutionSectors(sectors);
      }
      void fetchCloudWorkerStatus();
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Erro ao executar ciclo agendado.');
      void fetchCloudWorkerStatus();
    }
  };

  const handleCreateEvolutionSector = async (inputSec: {
    sectorLabel: string;
    queries: string[];
    improvementNote: string;
  }) => {
    const currentUid = latestContextRef.current.userUid;
    const key =
      inputSec.sectorLabel
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 40) || `setor_${Date.now()}`;

    if (currentUid) {
      const created = await saveEvolutionSector(currentUid, {
        sectorKey: key,
        sectorLabel: inputSec.sectorLabel,
        queries: inputSec.queries,
        improvementNote: inputSec.improvementNote,
        proposedBy: 'user',
        status: 'approved',
      });
      setEvolutionSectors((prev) => [created, ...prev]);
      setUiNotice(`Setor "${created.sectorLabel}" incluído no Radar de Evolução.`);
      return;
    }
    const now = new Date().toISOString();
    setEvolutionSectors((prev) => [
      {
        id: `local_sec_${Date.now()}`,
        sectorKey: key,
        sectorLabel: inputSec.sectorLabel,
        queries: inputSec.queries,
        improvementNote: inputSec.improvementNote,
        status: 'approved',
        proposedBy: 'user',
        createdAt: now,
        updatedAt: now,
      },
      ...prev,
    ]);
  };

  const handleApproveEvolutionSector = async (sector: CustomEvolutionSector) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid && !sector.id.startsWith('local_sec_')) {
      await updateEvolutionSectorStatus(currentUid, sector, 'approved');
    }
    setEvolutionSectors((prev) =>
      prev.map((s) => (s.id === sector.id ? { ...s, status: 'approved' } : s))
    );
    setUiNotice(`Setor "${sector.sectorLabel}" aprovado para as próximas varreduras do GitHub.`);
  };

  const handleRejectEvolutionSector = async (sector: CustomEvolutionSector) => {
    const currentUid = latestContextRef.current.userUid;
    if (currentUid && !sector.id.startsWith('local_sec_')) {
      await updateEvolutionSectorStatus(currentUid, sector, 'rejected');
    }
    setEvolutionSectors((prev) =>
      prev.map((s) => (s.id === sector.id ? { ...s, status: 'rejected' } : s))
    );
  };

  const handleToggleModuleEnabled = (moduleId: string, enabled: boolean) => {
    const next = enabled
      ? disabledModules.filter((id) => id !== moduleId)
      : Array.from(new Set([...disabledModules, moduleId]));
    void handleUpdateSettings({ disabledModules: next });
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
    [latestContextRef, setLeftDrawerOpen, setMessages, setUiNotice]
  );

  const handleRunGitHubEvolutionScan = useCallback(
    async (force = false): Promise<number> => {
      const existingRepos = evolutionProposals.map((e) => e.repoFullName);
      const approvedExtraSectors = evolutionSectors
        .filter((s) => s.status === 'approved')
        .map((s) => ({
          sector: s.sectorKey,
          sectorLabel: s.sectorLabel,
          queries: s.queries,
          improvementNote: s.improvementNote,
        }));
      const res = await fetch('/api/jarvis/evolution/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          existingRepos,
          extraSectors: approvedExtraSectors,
          force,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        proposals?: Array<Omit<EvolutionProposal, 'id' | 'status' | 'createdAt' | 'updatedAt'>>;
        suggestedSectors?: Array<{
          sectorKey: string;
          sectorLabel: string;
          queries: string[];
          improvementNote: string;
        }>;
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

      if (Array.isArray(data.suggestedSectors)) {
        const knownKeys = new Set(evolutionSectors.map((s) => s.sectorKey.toLowerCase()));
        for (const sug of data.suggestedSectors.slice(0, 3)) {
          if (!sug.sectorKey || knownKeys.has(sug.sectorKey.toLowerCase())) continue;
          knownKeys.add(sug.sectorKey.toLowerCase());
          if (currentUid) {
            try {
              const savedSec = await saveEvolutionSector(currentUid, {
                sectorKey: sug.sectorKey,
                sectorLabel: sug.sectorLabel,
                queries: sug.queries,
                improvementNote: sug.improvementNote,
                proposedBy: 'jarvis_radar',
                status: 'pending',
              });
              setEvolutionSectors((prev) => [savedSec, ...prev]);
            } catch {
              // Ignora erro ao sugerir setor
            }
          } else {
            const now = new Date().toISOString();
            setEvolutionSectors((prev) => [
              {
                id: `local_sec_${Date.now()}_${sug.sectorKey}`,
                sectorKey: sug.sectorKey,
                sectorLabel: sug.sectorLabel,
                queries: sug.queries,
                improvementNote: sug.improvementNote,
                status: 'pending',
                proposedBy: 'jarvis_radar',
                createdAt: now,
                updatedAt: now,
              },
              ...prev,
            ]);
          }
        }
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
    [
      evolutionProposals,
      evolutionSectors,
      latestContextRef,
      pushProactiveAlert,
      setEvolutionProposals,
      setEvolutionSectors,
    ]
  );

  // Varredura silenciosa respeitando Guarda 8GB (reduz ou pausa em amarelo/vermelho)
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

  const handleApproveEvolution = async (
    proposal: EvolutionProposal
  ): Promise<{
    createdMcpServer?: McpServerConfig;
    createdSkill?: ValidatedSkill;
    createdMemory?: CerebroMemory;
  } | void> => {
    setUiNotice(null);
    let createdMcpServer: McpServerConfig | undefined;
    let createdSkill: ValidatedSkill | undefined;
    let createdMemory: CerebroMemory | undefined;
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
        createdMcpServer = createdMcp;
        try {
          if (createdMcp.transport === 'remote_http') {
            const tools = await discoverRemoteMcpToolsClient(createdMcp.endpointOrCommand);
            handleUpdateDiscoveredTools(
              createdMcp.id,
              tools,
              'ok',
              `${tools.length} ferramenta(s) descoberta(s) automaticamente.`
            );
            createdMcpServer = {
              ...createdMcp,
              discoveredTools: tools,
              lastTestStatus: 'ok',
              lastTestMessage: `${tools.length} ferramenta(s) descoberta(s) automaticamente.`,
            };
          } else if (agentConnected) {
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
            createdMcpServer = {
              ...createdMcp,
              discoveredTools: tools,
              lastTestStatus: 'ok',
              lastTestMessage: `${tools.length} ferramenta(s) local(is) descoberta(s).`,
            };
          }
        } catch {
          // Servidor registrado; usuario pode re-descobrir na aba MCP & Modulos
        }
      }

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
              const savedSk = await saveValidatedSkill(currentUid, {
                ...intData.skill,
                workspaceId: activeWorkspaceId,
              });
              createdSkill = savedSk;
              setSkills((prev) => [savedSk, ...prev]);
            } else {
              const nowIso = new Date().toISOString();
              const localSk: ValidatedSkill = {
                id: `local_sk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                ...intData.skill,
                workspaceId: activeWorkspaceId,
                usageCount: 1,
                createdAt: nowIso,
                updatedAt: nowIso,
              };
              createdSkill = localSk;
              setSkills((prev) => [localSk, ...prev]);
            }
          }
          if (intData.memory) {
            createdMemory = await handleAddMemory(intData.memory);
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
      return { createdMcpServer, createdSkill, createdMemory };
    } catch (err) {
      setUiNotice(err instanceof Error ? err.message : 'Erro ao aprovar proposta.');
      return { createdMcpServer, createdSkill, createdMemory };
    }
  };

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

  const handleExportBackup = useCallback(() => {
    const payload = {
      schemaVersion: '6.0.0',
      exportedAt: new Date().toISOString(),
      settings: {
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
      },
      permissionPolicy: policy,
      memories,
      episodes,
      skills,
      workspaces,
      mcpServers,
      evolutionProposals,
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
    defaultWorkspaceId,
    disabledModules,
    episodes,
    evolutionProposals,
    ghostPilotMaxSteps,
    mcpServers,
    memories,
    openRoutingPriority,
    personalityMode,
    policy,
    preferredOpenFamily,
    setUiNotice,
    skills,
    vadSensitivity,
    visualTheme,
    voiceName,
    workspaces,
  ]);

  const handleImportBackup = useCallback(
    async (
      rawJson: unknown,
      options?: { mergeOnly?: boolean }
    ): Promise<{
      ok: boolean;
      message: string;
      restoredCounts?: {
        memories: number;
        episodes: number;
        skills: number;
        workspaces: number;
        mcpServers: number;
      };
    }> => {
      if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
        return { ok: false, message: 'Estrutura de backup JSON inválida.' };
      }
      const mergeOnly = Boolean(options?.mergeOnly);
      const data = rawJson as {
        settings?: Partial<{
          personalityMode: PersonalityMode;
          voiceName: string;
          vadSensitivity: VadSensitivity;
          cognitiveMode: CognitiveMode;
          visualTheme: VisualTheme;
          defaultMissionCycles: number;
          ghostPilotMaxSteps: number;
          defaultWorkspaceId: string;
          disabledModules: string[];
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
        workspaces?: ProjectWorkspace[];
        mcpServers?: McpServerConfig[];
        evolutionProposals?: EvolutionProposal[];
        chatThreads?: ChatThread[];
      };

      const uid = user && user.emailVerified ? user.uid : null;
      let restoredMems = 0;
      let restoredEps = 0;
      let restoredSkills = 0;
      let restoredMcps = 0;
      let restoredWorkspaces = 0;

      if (!mergeOnly && data.settings && typeof data.settings === 'object') {
        const s = data.settings;
        if (s.personalityMode) setPersonalityMode(s.personalityMode);
        if (s.voiceName) setVoiceName(s.voiceName);
        if (s.vadSensitivity) setVadSensitivity(s.vadSensitivity);
        if (s.cognitiveMode) setCognitiveMode(s.cognitiveMode);
        if (s.visualTheme) setVisualTheme(s.visualTheme);
        if (typeof s.defaultMissionCycles === 'number') setDefaultMissionCycles(s.defaultMissionCycles);
        if (typeof s.ghostPilotMaxSteps === 'number') setGhostPilotMaxSteps(s.ghostPilotMaxSteps);
        if (typeof s.defaultWorkspaceId === 'string' && s.defaultWorkspaceId.trim()) {
          setDefaultWorkspaceId(s.defaultWorkspaceId);
        }
        if (Array.isArray(s.disabledModules)) {
          setDisabledModules(s.disabledModules);
        }
        if (s.openRoutingPriority) setOpenRoutingPriority(s.openRoutingPriority);
        if (s.preferredOpenFamily) setPreferredOpenFamily(s.preferredOpenFamily);
        if (typeof s.crossReviewEnabled === 'boolean') setCrossReviewEnabled(s.crossReviewEnabled);
        if (typeof s.autoEvolutionEnabled === 'boolean') setAutoEvolutionEnabled(s.autoEvolutionEnabled);
        if (typeof s.dailyBriefingEnabled === 'boolean') setDailyBriefingEnabled(s.dailyBriefingEnabled);
        if (uid) {
          void updateUserProfileSettings(uid, s).catch(() => {});
        }
      }

      if (!mergeOnly && data.permissionPolicy && typeof data.permissionPolicy === 'object') {
        const mergedPolicy: PermissionPolicy = { ...DEFAULT_PERMISSION_POLICY, ...data.permissionPolicy };
        setPolicy(mergedPolicy);
        try {
          localStorage.setItem(STORAGE_KEYS.permissionPolicy, JSON.stringify(mergedPolicy));
        } catch {
          // Ignora
        }
      }

      if (Array.isArray(data.workspaces) && data.workspaces.length > 0) {
        const existingWsNames = new Set(workspaces.map((w) => w.name.toLowerCase()));
        const existingWsIds = new Set(workspaces.map((w) => w.id));
        const newlyAddedWs: ProjectWorkspace[] = [];
        for (const ws of data.workspaces.slice(0, 24)) {
          if (!ws || !ws.name) continue;
          if (existingWsIds.has(ws.id) || existingWsNames.has(ws.name.toLowerCase())) continue;
          existingWsIds.add(ws.id);
          existingWsNames.add(ws.name.toLowerCase());
          if (uid) {
            try {
              const saved = await createWorkspace(uid, {
                name: ws.name,
                description: ws.description,
                isDefault: ws.isDefault,
              });
              newlyAddedWs.push(saved);
              restoredWorkspaces++;
              continue;
            } catch {
              // Fallback local
            }
          }
          newlyAddedWs.push({
            ...ws,
            id: ws.id || `ws_local_${Date.now()}_${restoredWorkspaces}`,
            slug: ws.slug || ws.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'projeto',
            createdAt: ws.createdAt || new Date().toISOString(),
            updatedAt: ws.updatedAt || new Date().toISOString(),
          });
          restoredWorkspaces++;
        }
        if (newlyAddedWs.length > 0) {
          setWorkspaces((prev) => [...newlyAddedWs, ...prev]);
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
        const existingKeys = new Set(memoriesRef.current.map((m) => getMemoryDedupKey(m)));
        const newlyAdded: CerebroMemory[] = [];
        for (const item of data.memories.slice(0, 500)) {
          if (!item || !item.title || !item.content) continue;
          const key = getMemoryDedupKey(item);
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
                workspaceId: item.workspaceId,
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
          memoriesRef.current = [...newlyAdded, ...memoriesRef.current];
          setMemories((prev) => [...newlyAdded, ...prev]);
        }
      }

      if (Array.isArray(data.episodes)) {
        const existingEpIds = new Set(episodes.map((e) => e.id));
        const newlyAddedEps: ConversationEpisode[] = [];
        for (const ep of data.episodes.slice(0, 100)) {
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
                workspaceId: ep.workspaceId,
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
        for (const sk of data.skills.slice(0, 100)) {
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
                workspaceId: sk.workspaceId,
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
        for (const srv of data.mcpServers.slice(0, 50)) {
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

      if (Array.isArray(data.evolutionProposals) && data.evolutionProposals.length > 0) {
        const existingRepos = new Set(evolutionProposals.map((e) => e.repoFullName.toLowerCase()));
        const toAdd = data.evolutionProposals
          .filter((e) => e && e.repoFullName && !existingRepos.has(e.repoFullName.toLowerCase()))
          .slice(0, 100);
        if (toAdd.length > 0) {
          setEvolutionProposals((prev) => mergeById(prev, toAdd));
        }
      }

      return {
        ok: true,
        message: `Backup restaurado: ${restoredMems} memórias, ${restoredEps} episódios, ${restoredSkills} skills, ${restoredWorkspaces} workspaces e ${restoredMcps} plugins MCP.`,
        restoredCounts: {
          memories: restoredMems,
          episodes: restoredEps,
          skills: restoredSkills,
          workspaces: restoredWorkspaces,
          mcpServers: restoredMcps,
        },
      };
    },
    [
      episodes,
      evolutionProposals,
      mcpServers,
      memories,
      setAutoEvolutionEnabled,
      setChatThreads,
      setCognitiveMode,
      setCrossReviewEnabled,
      setDailyBriefingEnabled,
      setDefaultMissionCycles,
      setDefaultWorkspaceId,
      setDisabledModules,
      setEpisodes,
      setEvolutionProposals,
      setGhostPilotMaxSteps,
      setMcpServers,
      setMemories,
      setOpenRoutingPriority,
      setPersonalityMode,
      setPolicy,
      setPreferredOpenFamily,
      setSkills,
      setVadSensitivity,
      setVisualTheme,
      setVoiceName,
      setWorkspaces,
      skills,
      user,
      workspaces,
    ]
  );

  return {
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
  };
}
