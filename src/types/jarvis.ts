export type RiskLevel = 'low' | 'medium' | 'high';

export type ActionCategory =
  | 'files'
  | 'browser'
  | 'chrome_control'
  | 'optimize'
  | 'blender'
  | 'download'
  | 'system'
  | 'git'
  | 'vision_input'
  | 'mcp'
  | 'mission'
  | 'studio'
  | 'reverse_eng'
  | 'evolution';

export type EvolutionSector =
  | 'shopping_research'
  | 'media_video'
  | 'architecture_code'
  | 'windows_browser'
  | (string & {});

export type ApprovalStatus = 'pending' | 'approved' | 'denied' | 'executed' | 'failed';

export type PersonalityMode = 'stark_witty' | 'relaxed_partner' | 'direct_pro';

export type CognitiveMode = 'balanced' | 'rigorous' | 'creative' | 'multi_ai';

export type VisualTheme = 'jarvis' | 'ruby';

export type OpenRoutingPriority = 'open_ceiling_first' | 'gemini_first' | 'auto_domain';

export type PreferredOpenFamily = 'auto' | 'kimi' | 'qwen' | 'deepseek' | 'llama' | 'gpt_oss';

export type SpecialistDomain =
  | 'code_git'
  | 'blender_3d'
  | 'research_legal'
  | 'vision_screen'
  | 'studio_creative'
  | 'music_composition'
  | 'reverse_engineering'
  | 'quick_general';

export type SkillDomain = 'blender' | 'code' | 'system' | 'research' | 'mcp' | 'studio' | 'video';

export type MissionType = 'blender_3d' | 'code_workspace';

export type HardwareTier = 'green' | 'yellow' | 'red';

export type MissionStepStatus =
  | 'awaiting_concession'
  | 'planning'
  | 'executing'
  | 'inspecting'
  | 'self_correcting'
  | 'completed'
  | 'paused_quota'
  | 'failed'
  | 'denied';

export type VadSensitivity = 'fast' | 'natural' | 'reflective';

export type VoiceListenPolicy = 'wake_standby' | 'always_connected' | 'manual';

export type LiveVoiceState =
  | 'disconnected'
  | 'standby_wake'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'paused';

export interface ModelSwitchProposal {
  id: string;
  originalUserPrompt: string;
  requestedLabel: string;
  recommendedLabel: string;
  recommendedProviderId: string;
  recommendedModelId: string;
  recommendedFamily: PreferredOpenFamily | 'gemini';
  whyRequestedSuboptimal: string;
  whyRecommendedSuperior: string;
  howItSolvesBetter: string;
}

export interface AlternativeRouteProposal {
  id: string;
  originalUserPrompt: string;
  blockedProvider: string;
  blockReason: string;
  technicalAndLegalRisks: string;
  openAlternativeLabel: string;
}

export interface CrossReviewReport {
  enabled: boolean;
  executorLabel: string;
  reviewerLabel: string;
  passed: boolean;
  qualityScore: number;
  referenceMatched?: boolean;
  pointByPointMatches?: string[];
  issuesFixed?: string[];
  summaryNote?: string;
}

export interface ThreeScenePart {
  name: string;
  shape: 'box' | 'cylinder' | 'sphere' | 'torus' | 'cone' | 'capsule';
  position: [number, number, number];
  rotation?: [number, number, number];
  scale: [number, number, number];
  color: string;
  metalness: number;
  roughness: number;
  emissive?: string;
  emissiveIntensity?: number;
  layer?: 'primary' | 'secondary' | 'accent';
}

export interface ThreeSceneSpec {
  backgroundColor: string;
  horizonFogColor?: string;
  subjectName: string;
  cameraPos?: [number, number, number];
  parts: ThreeScenePart[];
}

export interface StudioSlide {
  title: string;
  subtitle?: string;
  bullets: string[];
  layout: 'hero' | 'split' | 'grid' | 'quote';
  accent?: string;
}

export interface StudioVideoCut {
  startSec: number;
  endSec: number;
  visual: string;
  caption: string;
  transition: string;
  sfx: string;
}

export interface StudioVideoPlan {
  durationSec: number;
  fps: number;
  aspect: '16:9' | '9:16' | '1:1';
  cuts: StudioVideoCut[];
  srtSubtitles: string;
  ffmpegCommand: string;
}

export interface StudioMusicSection {
  section: string;
  lyrics: string;
  performanceCue?: string;
}

export interface StudioMusicSpec {
  genre: string;
  bpm: number;
  musicalKey: string;
  mood: string;
  instrumentation: string;
  vocalStyle: string;
  audioPrompt: string;
  sections: StudioMusicSection[];
  fullLyrics: string;
}

export type StudioDeliverableKind =
  | 'threejs_3d'
  | 'website_html'
  | 'slides_deck'
  | 'design_svg'
  | 'video_storyboard'
  | 'music_composition';

export interface StudioDeliverable {
  id: string;
  kind: StudioDeliverableKind;
  title: string;
  summary: string;
  htmlOrCode?: string;
  svgMarkup?: string;
  threeSceneSpec?: ThreeSceneSpec;
  slides?: StudioSlide[];
  videoPlan?: StudioVideoPlan;
  musicSpec?: StudioMusicSpec;
  referenceNotes?: string;
  closedAssetsNotice?: string;
  crossReview?: CrossReviewReport;
  createdAt: string;
}

export interface EvolutionProposal {
  id: string;
  repoFullName: string;
  repoUrl: string;
  title: string;
  category: 'mcp' | 'skill' | 'tool';
  sector?: EvolutionSector;
  stars: number;
  license: string;
  ramEstimateMb: number;
  compatibility8Gb: 'safe' | 'caution' | 'heavy_blocked';
  whatItDoes: string;
  howItImprovesJarvis: string;
  realRisks: string;
  installMethod: 'remote_mcp' | 'local_stdio_mcp' | 'reference_only';
  suggestedEndpointOrCmd?: string;
  suggestedArgs?: string[];
  status: 'pending' | 'approved' | 'rejected';
  crossReviewNote?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShoppingDealOption {
  title: string;
  store: string;
  priceText: string;
  shippingNote: string;
  url: string;
  verifiedHttpStatus: number;
  isBestValue: boolean;
  reason?: string;
}

export interface ProposedAction {
  id: string;
  toolName: string;
  category: ActionCategory;
  title: string;
  summary: string;
  advisorRecommendation?: string;
  advisorRiskNote?: string;
  advisorNextStep?: string;
  hardwareGuardWarning?: string;
  riskLevel: RiskLevel;
  requiresLocalAgent: boolean;
  supportsBrowserFolder?: boolean;
  autoExecute?: boolean;
  args: Record<string, unknown>;
  previewCode?: string;
  previewLanguage?: 'python' | 'powershell' | 'text' | 'url' | 'git' | 'json';
  status: ApprovalStatus;
  createdAt: string;
  executedAt?: string;
  executionOutput?: string;
  screenshotDataUrl?: string;
  errorMessage?: string;
}

export interface AutonomousMission {
  id: string;
  title: string;
  goal: string;
  missionType: MissionType;
  workspaceFolder: 'Jarvis_Workspace' | 'Projetos';
  targetFileName: string;
  maxCycles: number;
  currentCycle: number;
  status: MissionStepStatus;
  summary: string;
  advisorRecommendation?: string;
  advisorRiskNote?: string;
  advisorNextStep?: string;
  hardwareGuardWarning?: string;
  currentScript: string;
  verifyCommand?: string;
  lastStdout?: string;
  lastStderr?: string;
  lastCritique?: string;
  previewDataUrl?: string;
  blendOutputPath?: string;
  openGuiOnComplete?: boolean;
  providerLabel?: string;
  createdAt: string;
  updatedAt: string;
  errorMessage?: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface CopyableBlock {
  id: string;
  label: string;
  language?: string;
  content: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  isLiveTranscript?: boolean;
  providerLabel?: string;
  specialistLabel?: string;
  cognitiveMode?: CognitiveMode;
  proposedActionIds?: string[];
  sources?: GroundingSource[];
  shoppingDeals?: ShoppingDealOption[];
  modelSwitchProposal?: ModelSwitchProposal;
  alternativeRouteProposal?: AlternativeRouteProposal;
  crossReview?: CrossReviewReport;
  studioDeliverable?: StudioDeliverable;
  copyBlocks?: CopyableBlock[];
  jobId?: string;
  attachedVisualPreview?: string;
}

export interface ChatThread {
  id: string;
  title: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface AuditEntry {
  id: string;
  timestamp: string;
  title: string;
  category: ActionCategory;
  riskLevel: RiskLevel;
  decision: 'Autorizado' | 'Negado' | 'Falha';
  target: string;
  details: string;
}

export interface PermissionPolicy {
  confirmFileCreateOrEdit: boolean;
  confirmFileDelete: boolean;
  confirmBrowserNavigation: boolean;
  confirmSystemOptimization: boolean;
  confirmBlenderExecution: boolean;
  confirmDownloadsAndInstalls: boolean;
  confirmGitOperations: boolean;
  confirmVisionInput: boolean;
  confirmMcpTools: boolean;
}

export interface AgentDiagnosticStage {
  status: 'ok' | 'warn' | 'fail';
  detail: string;
}

export interface AgentConnectionDiagnostics {
  processPid: AgentDiagnosticStage;
  tcpPort: AgentDiagnosticStage;
  healthCheck: AgentDiagnosticStage;
  statusAuth: AgentDiagnosticStage;
  corsPna: AgentDiagnosticStage;
  dadosSync: AgentDiagnosticStage;
}

export interface LocalAgentStatus {
  connected: boolean;
  url: string;
  version?: string;
  pid?: number;
  port?: number;
  dirHash?: string;
  viaExtension?: boolean;
  dadosSyncReady?: boolean;
  diagnostics?: AgentConnectionDiagnostics;
  platform?: string;
  hostname?: string;
  username?: string;
  cpuModel?: string;
  cpuCores?: number;
  cpuLoadPct?: number;
  ramTotalGb?: number;
  ramFreeGb?: number;
  diskFreeGb?: number;
  diskTotalGb?: number;
  gpuName?: string;
  hardwareTier?: HardwareTier;
  hardwareGuardReason?: string;
  blenderInstalled?: boolean;
  ffmpegInstalled?: boolean;
  pythonInstalled?: boolean;
  ytDlpInstalled?: boolean;
  gitInstalled?: boolean;
  chromeDetected?: boolean;
  chromeBridgeConnected?: boolean;
  mcpStdioSupported?: boolean;
  missionWhitelist?: string[];
  wakeListenerSupported?: boolean;
  wakeListenerActive?: boolean;
  wakeListenerStatus?: string;
  autostartInstalled?: boolean;
  lastWakeEventId?: string;
  lastWakeAt?: number;
  lastWakePhrase?: string;
  lastCheckedAt?: string;
  drives?: DriveVolumeInfo[];
  error?: string;
}

export interface DriveVolumeInfo {
  driveLetter: string;
  rootPath: string;
  label: string;
  driveType: 'fixed' | 'removable' | 'network' | 'optical' | 'unknown';
  fileSystem?: string;
  totalGb: number;
  freeGb: number;
  topEntries: Array<{
    name: string;
    kind: 'file' | 'directory';
    sizeMb?: number;
  }>;
  categoryCounts?: {
    documentos: number;
    midia: number;
    instaladores: number;
    projetos: number;
    outros: number;
  };
}

export interface DriveScanResult {
  scannedAt: string;
  drives: DriveVolumeInfo[];
  blockedNotice?: string;
}

export interface BrowserFolderEntry {
  name: string;
  kind: 'file' | 'directory';
  size?: number;
}

export type MemoryCategory =
  | 'preference'
  | 'project'
  | 'habit'
  | 'shortcut'
  | 'knowledge'
  | 'legal_ref';

export interface CerebroMemory {
  id: string;
  category: MemoryCategory;
  title: string;
  content: string;
  aliases?: string;
  sourceUrl?: string;
  workspaceId?: string;
  embedding?: number[];
  createdAt: string;
  updatedAt: string;
}

export interface ConversationEpisode {
  id: string;
  sessionLabel: string;
  summary: string;
  transcriptText: string;
  turnCount: number;
  workspaceId?: string;
  embedding?: number[];
  createdAt: string;
  updatedAt: string;
}

export interface ValidatedSkill {
  id: string;
  title: string;
  domain: SkillDomain;
  summary: string;
  validatedScript: string;
  usageCount: number;
  workspaceId?: string;
  embedding?: number[];
  createdAt: string;
  updatedAt: string;
}

export interface McpToolSchema {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpServerConfig {
  id: string;
  name: string;
  transport: 'remote_http' | 'local_stdio';
  endpointOrCommand: string;
  args: string[];
  description: string;
  enabled: boolean;
  requireConcession: boolean;
  discoveredTools?: McpToolSchema[];
  lastTestStatus?: 'idle' | 'ok' | 'error';
  lastTestMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CloudModelTelemetry {
  id: string;
  family: string;
  tierScore: number;
  status: 'ready' | 'cooldown' | 'unconfigured';
  cooldownRemainingSec: number;
  successCount: number;
  quotaErrorCount: number;
}

export interface CloudProviderStatus {
  id: string;
  name: string;
  configured: boolean;
  freeTierSummary: string;
  envVarName?: string;
  keySetupUrl?: string;
  setupHint?: string;
  models: string[];
  activeCeilingModel?: string;
  status: 'ready' | 'cooldown' | 'unconfigured';
  cooldownRemainingSec: number;
  discoveredCount: number;
  lastDiscoveredAt?: string;
  modelDetails?: CloudModelTelemetry[];
}

export type BackgroundJobKind =
  | 'chat_heavy'
  | 'studio_deliverable'
  | 'music_composition'
  | 'reverse_engineering'
  | 'research_deep';

export type BackgroundJobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface BackgroundJob {
  id: string;
  kind: BackgroundJobKind;
  title: string;
  status: BackgroundJobStatus;
  progressPct: number;
  statusText: string;
  resultReply?: string;
  deliverable?: StudioDeliverable;
  providerLabel?: string;
  crossReview?: CrossReviewReport;
  sources?: GroundingSource[];
  shoppingDeals?: ShoppingDealOption[];
  copyBlocks?: CopyableBlock[];
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ModelCategoryRanking {
  id: string;
  domain: SpecialistDomain;
  modelId: string;
  providerId: string;
  providerLabel: string;
  score: number;
  avgLatencyMs: number;
  successCount: number;
  failCount: number;
  updatedAt: string;
}

export type ReminderStatus = 'scheduled' | 'pending_permission' | 'delivered' | 'dismissed';

export interface JarvisReminder {
  id: string;
  title: string;
  details: string;
  targetTimeIso: string;
  notifyAtIso: string;
  status: ReminderStatus;
  createdAt: string;
  updatedAt: string;
}

export type HuntThrottleLevel = 'normal' | 'reduced' | 'paused';

export interface ProjectWorkspace {
  id: string;
  slug: string;
  name: string;
  description?: string;
  isDefault: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ScheduledTaskType = 'research' | 'evolution_scan' | 'briefing' | 'custom_prompt';

export interface ScheduledTask {
  id: string;
  title: string;
  taskType: ScheduledTaskType;
  promptOrQuery: string;
  intervalMinutes: number;
  nextRunAtIso: string;
  lastRunAtIso?: string;
  lastResultSummary?: string;
  lastError?: string;
  enabled: boolean;
  status: 'idle' | 'running' | 'completed' | 'error';
  workspaceId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CustomEvolutionSector {
  id: string;
  sectorKey: string;
  sectorLabel: string;
  queries: string[];
  improvementNote: string;
  status: 'pending' | 'approved' | 'rejected';
  proposedBy: 'jarvis_radar' | 'user';
  lastScannedAtIso?: string;
  createdAt: string;
  updatedAt: string;
}

export interface CloudWorkerStatus {
  adminInitialized: boolean;
  firestoreReachable: boolean;
  iamGranted: boolean;
  schedulerSecretConfigured: boolean;
  offlineAutomationReady: boolean;
  lastTickAt?: string;
  lastTickError?: string;
  diagnosticMessage: string;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  personalityMode: PersonalityMode;
  voiceName: string;
  vadSensitivity: VadSensitivity;
  cognitiveMode: CognitiveMode;
  visualTheme: VisualTheme;
  defaultMissionCycles: number;
  openRoutingPriority: OpenRoutingPriority;
  preferredOpenFamily: PreferredOpenFamily;
  crossReviewEnabled?: boolean;
  autoEvolutionEnabled?: boolean;
  huntPausedUntilIso?: string;
  huntThrottleLevel?: HuntThrottleLevel;
  dailyBriefingEnabled?: boolean;
  defaultWorkspaceId?: string;
  ghostPilotMaxSteps?: number;
  disabledModules?: string[];
}
