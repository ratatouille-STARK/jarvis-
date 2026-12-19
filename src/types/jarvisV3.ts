export type EvidenceEventStatus =
  | 'SUCCESS'
  | 'ERROR'
  | 'PARTIAL'
  | 'AUTH_REQUIRED'
  | 'PERMISSION_DENIED'
  | 'BLOCKED'
  | 'TAMPER_ATTEMPT';

export type EvidenceSyncStatus = 'synced' | 'pending_sync' | 'conflict';

export type EvidenceKeySource = 'env' | 'disk_file' | 'ephemeral';

export interface EvidencePublicKeyRecord {
  keyId: string;
  algorithm: 'ed25519';
  publicKeyPem: string;
  fingerprint: string;
  source: EvidenceKeySource;
  createdAt: string;
  active: boolean;
}

export interface EvidenceEventPayload {
  id: string;
  schemaVersion: '3.0';
  seq: number;
  ownerId: string;
  taskId: string;
  idempotencyKey?: string;
  source: 'backend' | 'tool' | 'research' | 'diagnostics' | 'auditor' | 'security';
  toolName: string;
  operation: string;
  paramsSanitized: Record<string, unknown>;
  startedAt: string;
  completedAt: string;
  durationMs: number;
  status: EvidenceEventStatus;
  resultSummary: string;
  externalRefs: string[];
  errorMessage?: string;
  prevHash: string;
  keyId: string;
}

export interface EvidenceEvent extends EvidenceEventPayload {
  eventHash: string;
  signature: string;
  syncStatus?: EvidenceSyncStatus;
  createdAt: string;
}

export interface TamperAttemptRecord {
  id: string;
  schemaVersion: '3.0';
  timestamp: string;
  ownerId: string;
  targetEventId: string;
  attemptType:
    | 'forbidden_update'
    | 'forbidden_delete'
    | 'duplicate_payload_mismatch'
    | 'hash_chain_break'
    | 'invalid_signature'
    | 'owner_spoof_attempt'
    | 'unknown_key';
  reason: string;
  detailsSanitized: string;
  keyId: string;
  signature: string;
}

export interface EvidenceIntegrityReport {
  checkedAt: string;
  ok: boolean;
  totalEvents: number;
  validSignatures: number;
  validChainLinks: number;
  brokenLinks: Array<{ eventId: string; seq: number; expectedPrevHash: string; actualPrevHash: string }>;
  invalidHashEvents: string[];
  invalidSignatures: string[];
  unknownKeys: Array<{ eventId: string; keyId: string }>;
  tamperAttemptsCount: number;
  activeKeyId: string;
  activeKeySource: EvidenceKeySource;
  activeKeyFingerprint: string;
  keyringCount: number;
}

export interface EvidenceBackupBundle {
  schemaVersion: '3.0';
  exportedAt: string;
  ownerId: string;
  activeKeyId: string;
  activeKeyFingerprint: string;
  publicKeyring: EvidencePublicKeyRecord[];
  events: EvidenceEvent[];
  tamperAttempts: TamperAttemptRecord[];
  bundleSha256: string;
  bundleSignature: string;
}

export interface EvidenceAppendResult {
  event: EvidenceEvent;
  duplicate: boolean;
}

export interface EvidenceSyncStatusSummary {
  firestoreAvailable: boolean;
  localMirrorReady: boolean;
  serverJournalReady: boolean;
  pendingSyncCount: number;
  conflictCount: number;
  lastSyncedAt?: string;
  lastIntegrityCheckAt?: string;
  lastIntegrityOk?: boolean;
  authorityModel: {
    cryptographicOrigin: string;
    primaryCloudStore: string;
    browserLocalMirror: string;
    serverDiskMirror: string;
  };
}

// ---------- Fase 3: Universal Research & Research Quality Engine ----------

export type ResearchAdapterId =
  | 'github'
  | 'gitlab'
  | 'npm'
  | 'huggingface'
  | 'arxiv'
  | 'reddit'
  | 'google_search';

export type AdapterExecutionStatus =
  | 'ok'
  | 'rate_limited'
  | 'auth_required'
  | 'error'
  | 'unavailable'
  | 'skipped';

export type QualityTier =
  | 'ALTAMENTE_RELEVANTE'
  | 'RELEVANTE'
  | 'POSSIVELMENTE_UTIL'
  | 'EXPERIMENTAL'
  | 'DESATUALIZADO'
  | 'INCOMPATIVEL'
  | 'NAO_VERIFICADO';

export interface ResearchItemNormalized {
  id: string;
  canonicalKey: string;
  sourceAdapters: ResearchAdapterId[];
  primaryAdapter: ResearchAdapterId;
  category: 'mcp' | 'library' | 'agent' | 'model' | 'paper' | 'discussion' | 'docs' | 'tool';
  name: string;
  fullName?: string;
  url: string;
  repoUrl?: string;
  description: string;
  language?: string;
  license?: string;
  stars?: number;
  downloads?: number;
  openIssues?: number;
  forks?: number;
  archived?: boolean;
  lastUpdated?: string;
  readmeAnalyzed?: boolean;
  readmeExcerpt?: string;
  authors?: string[];
  topics?: string[];
  dependenciesCount?: number;
  officialSource?: boolean;
}

export interface QualityAssessment {
  relevanceScore: number;
  recencyScore: number;
  maintenanceScore: number;
  docsScore: number;
  licenseScore: number;
  adoptionScore: number;
  compositeScore: number;
  tier: QualityTier;
  isStale: boolean;
  compatibility8Gb: 'COMPATIBLE' | 'COMPATIBLE_WITH_ADAPTATION' | 'REQUIRES_DEPENDENCIES' | 'INCOMPATIBLE' | 'NOT_VERIFIED';
  provenFacts: string[];
  projectClaims: string[];
  jarvisInferences: string[];
  risks: string[];
  recommendationNote: string;
}

export interface EvaluatedResearchItem extends ResearchItemNormalized {
  quality: QualityAssessment;
}

export interface AdapterCoverageReport {
  adapterId: ResearchAdapterId;
  label: string;
  status: AdapterExecutionStatus;
  queriesExecuted: string[];
  pagesFetched: number;
  itemsReturned: number;
  totalReported: number | null;
  cacheHits: number;
  retries: number;
  latencyMs: number;
  httpStatuses: number[];
  rateLimitRemaining?: string | null;
  errors: string[];
  limitations: string[];
  usedAsFallback: boolean;
}

export interface ComparisonMatrixRow {
  name: string;
  url: string;
  sources: string;
  tier: QualityTier;
  functionalityVerified: string;
  maintenance: string;
  documentation: string;
  compatibility: string;
  license: string;
  integrationEffort: 'Baixo' | 'Médio' | 'Alto' | 'Indefinido';
  cost: string;
  compositeScore: number;
}

export interface ContradictionNote {
  topic: string;
  itemName: string;
  sources: ResearchAdapterId[];
  description: string;
}

export interface ResearchGap {
  area: string;
  reason: string;
  suggestedFollowUp: string;
}

export interface ContinuousResearchDiff {
  comparedWithId: string;
  comparedWithTimestamp: string;
  newItems: string[];
  updatedItems: string[];
  unchangedCount: number;
}

export interface UniversalResearchReportV3 {
  id: string;
  schemaVersion: '3.0';
  objective: string;
  status: 'running' | 'completed' | 'partial' | 'interrupted' | 'blocked';
  startedAt: string;
  completedAt?: string;
  durationMs: number;
  queriesPt: string[];
  queriesEn: string[];
  prunedRedundantQueries: string[];
  adapterReports: AdapterCoverageReport[];
  fallbacksTriggered: Array<{
    failedAdapter: ResearchAdapterId;
    errorCode: string;
    reason: string;
    fallbackAdapters: ResearchAdapterId[];
  }>;
  totalRawReturned: number | null;
  totalConsolidatedBeforeDedup: number;
  totalUniqueAfterDedup: number;
  duplicatesMergedCount: number;
  readmeAnalyzedCount: number;
  items: EvaluatedResearchItem[];
  comparisonMatrix: ComparisonMatrixRow[];
  contradictions: ContradictionNote[];
  gaps: ResearchGap[];
  webSources: Array<{ title: string; uri: string }>;
  limitations: string[];
  stepsNotExecuted: string[];
  evidenceEventIds: string[];
  diffFromPrevious?: ContinuousResearchDiff;
  reportMarkdown: string;
}

export interface OpenPendingItem {
  id: string;
  originPhase: string;
  severity: 'high' | 'medium' | 'low';
  title: string;
  status: 'pending';
  details: string;
  requiredAction: string;
}

