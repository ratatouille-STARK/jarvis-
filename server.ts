import 'dotenv/config';
if (!process.env.GEMINI_API_KEY && process.env.API_KEY) {
  process.env.GEMINI_API_KEY = process.env.API_KEY;
}
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { ThinkingLevel, Type } from '@google/genai';
import {
  classifyComplexityZeroToken,
  classifyDomainZeroToken,
  critiqueBlenderPreviewRender,
  distillSkillFromMission,
  embedText,
  getCloudProvidersStatus,
  getOptionalGeminiClient,
  invokeDistinctReviewer,
  isGeminiConfigured,
  isQuotaError,
  planOrFixMissionStep,
  QuotaExhaustedBenchError,
  raceOpenModelsParallel,
  resolveExternalBench,
  routeCognitiveChat,
  runIdleBenchmarkProbe,
} from './src/server/cloudRouter.ts';
import type {
  AlternativeRouteProposal,
  CognitiveMode,
  CrossReviewReport,
  DriveVolumeInfo,
  MissionType,
  ModelCategoryRanking,
  OpenRoutingPriority,
  PreferredOpenFamily,
  ProposedAction,
  ShoppingDealOption,
  StudioDeliverable,
} from './src/types/jarvis.ts';
import { discoverRemoteMcpTools, executeRemoteMcpTool } from './src/server/mcpHub.ts';
import {
  analyzeVideoMultimodal,
  generateMusicCompositionDeliverable,
  inspectTargetUrlDeep,
  runCrossReviewGate,
} from './src/server/studioEngine.ts';
import {
  cancelBackgroundJob,
  dispatchBackgroundJob,
  extractCopyableBlocksFromText,
  getBackgroundJob,
  sanitizeCleanDeliverableText,
  subscribeBackgroundJob,
} from './src/server/backgroundJobs.ts';
import {
  scanGitHubEvolutionSandbox,
  startEvolutionBackgroundTimer,
  UNIVERSAL_MCP_CATALOG,
  type SectorQuerySpec,
} from './src/server/evolutionRadar.ts';
import {
  getCloudWorkerStatus,
  isIamPermissionError,
  isValidSchedulerSecretHeader,
  runCloudSchedulerTick,
  verifyCallerFirebaseUid,
} from './src/server/cloudSchedulerWorker.ts';
import { searchBestProductDeals } from './src/server/shoppingEngine.ts';
import {
  listResearchEvidenceLogs,
  runCapabilityDiagnostics,
  runDeepResearch,
} from './src/server/deepResearchEngine.ts';
import {
  evidenceEngine,
  startEvidenceIntegrityTimer,
} from './src/server/evidenceEngine.ts';
import {
  getOpenPendingItems,
  getUniversalResearchReport,
  listUniversalResearchReports,
  probeAllResearchAdapters,
  resumeUniversalResearch,
  runUniversalResearch,
} from './src/server/universalResearch.ts';
import type {
  EvidenceBackupBundle,
  EvidenceEventStatus,
  ResearchAdapterId,
} from './src/types/jarvisV3.ts';
import { CHAT_TOOLS } from './src/server/jarvisTools.ts';
import {
  type ActiveMcpSummary,
  buildReminderFromArgs,
  buildStudioDeliverableFromArgs,
  buildSystemInstruction,
  type ChatHistoryInput,
  enrichProposedActionsWithYouTube,
  mapToolCallToMission,
  mapToolCallToProposalWithAdvice,
} from './src/server/proposalMappers.ts';
import { registerLiveVoiceWs } from './src/server/liveVoiceWs.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '10mb' }));

const PORT = Number(process.env.PORT) || 3000;

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    service: 'jarvis-cognitive-hub-v4',
    geminiConfigured: isGeminiConfigured(),
  });
});

app.get('/api/jarvis/providers', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const providers = await getCloudProvidersStatus(forceRefresh);
    res.json({ providers });
  } catch (err: unknown) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao consultar catálogos gratuitos.',
    });
  }
});

app.post('/api/jarvis/providers/refresh', async (_req, res) => {
  try {
    const providers = await getCloudProvidersStatus(true);
    res.json({ providers });
  } catch (err: unknown) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao atualizar catálogos gratuitos.',
    });
  }
});

app.post('/api/jarvis/embed', async (req, res) => {
  try {
    const body = req.body as { text?: string };
    if (!body?.text || typeof body.text !== 'string') {
      res.status(400).json({ error: 'Texto obrigatório para gerar vetor.' });
      return;
    }
    const vector = await embedText(body.text);
    res.json({ vector });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao gerar embedding.' });
  }
});

app.post('/api/jarvis/mcp/discover', async (req, res) => {
  try {
    const body = req.body as { url?: string };
    if (!body?.url || typeof body.url !== 'string') {
      res.status(400).json({ error: 'Informe a URL https:// do servidor MCP remoto.' });
      return;
    }
    const tools = await discoverRemoteMcpTools(body.url);
    res.json({ ok: true, tools });
  } catch (err: unknown) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao conectar no servidor MCP remoto.',
    });
  }
});

app.post('/api/jarvis/mcp/execute', async (req, res) => {
  try {
    const body = req.body as {
      url?: string;
      toolName?: string;
      arguments?: Record<string, unknown>;
    };
    if (!body?.url || !body?.toolName) {
      res.status(400).json({ error: 'URL do servidor MCP e nome da ferramenta são obrigatórios.' });
      return;
    }
    const output = await executeRemoteMcpTool(body.url, body.toolName, body.arguments || {});
    res.json({ ok: true, output });
  } catch (err: unknown) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao executar ferramenta MCP.',
    });
  }
});

app.get('/api/jarvis/mcp/catalog', (_req, res) => {
  res.json({ catalog: UNIVERSAL_MCP_CATALOG });
});

app.post('/api/jarvis/reverse-engineer', async (req, res) => {
  try {
    const body = req.body as { url?: string };
    if (!body?.url || typeof body.url !== 'string') {
      res.status(400).json({ error: 'Informe uma URL pública válida para engenharia reversa.' });
      return;
    }
    const report = await inspectTargetUrlDeep(body.url);
    res.json({ ok: true, report });
  } catch (err: unknown) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Falha na engenharia reversa da URL.',
    });
  }
});

app.post('/api/jarvis/analyze-video', async (req, res) => {
  try {
    const body = req.body as {
      frames?: Array<{ timeSec: number; dataUrl: string }>;
      fileName?: string;
      durationSec?: number;
      width?: number;
      height?: number;
      userGoal?: string;
    };
    if (!body || !Array.isArray(body.frames) || body.frames.length === 0) {
      res.status(400).json({ error: 'Envie os keyframes extraídos do vídeo para análise.' });
      return;
    }
    const ai = getOptionalGeminiClient();
    const analyzed = await analyzeVideoMultimodal({
      geminiClient: ai,
      frames: body.frames,
      fileName: body.fileName,
      durationSec: body.durationSec,
      width: body.width,
      height: body.height,
      userGoal: body.userGoal,
    });
    res.json({
      ok: true,
      summary: analyzed.summary,
      deliverable: analyzed.deliverable,
    });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao analisar vídeo quadro a quadro.',
    });
  }
});

app.get('/api/jarvis/scheduler/status', async (req, res) => {
  try {
    const uid = await verifyCallerFirebaseUid(req.headers.authorization);
    const status = await getCloudWorkerStatus(uid);
    res.json({ ok: true, status });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao consultar status do Cloud Scheduler.',
    });
  }
});

app.post('/api/jarvis/scheduler/tick', async (req, res) => {
  try {
    const headerSecret =
      typeof req.headers['x-jarvis-scheduler-secret'] === 'string'
        ? req.headers['x-jarvis-scheduler-secret']
        : undefined;
    const bearerRaw =
      typeof req.headers.authorization === 'string' && req.headers.authorization.startsWith('Bearer ')
        ? req.headers.authorization.slice('Bearer '.length).trim()
        : undefined;

    const secretAuthorized =
      isValidSchedulerSecretHeader(headerSecret) || isValidSchedulerSecretHeader(bearerRaw);
    const callerUid = !secretAuthorized
      ? await verifyCallerFirebaseUid(req.headers.authorization)
      : null;

    if (!secretAuthorized && !callerUid) {
      res.status(401).json({
        ok: false,
        error:
          'Acesso negado ao worker agendado. Envie X-Jarvis-Scheduler-Secret válido (Cloud Scheduler) ou token Firebase autenticado.',
      });
      return;
    }

    const body = (req.body || {}) as { forceEvolution?: boolean };
    const summary = await runCloudSchedulerTick({
      onlyUid: callerUid || undefined,
      forceEvolution: Boolean(body.forceEvolution),
    });
    res.json(summary);
  } catch (err: unknown) {
    const iamBlocked = isIamPermissionError(err);
    res.status(iamBlocked ? 403 : 500).json({
      ok: false,
      iamMissing: iamBlocked,
      error: iamBlocked
        ? 'Automação com aba fechada INATIVA: falta permissão IAM roles/datastore.user na conta de serviço do servidor para gravar no Firestore.'
        : err instanceof Error
          ? err.message
          : 'Erro ao executar ciclo agendado.',
    });
  }
});

app.post('/api/jarvis/evolution/scan', async (req, res) => {
  try {
    const body = (req.body || {}) as {
      existingRepos?: string[];
      extraSectors?: SectorQuerySpec[];
      force?: boolean;
    };
    const result = await scanGitHubEvolutionSandbox({
      existingRepos: Array.isArray(body.existingRepos) ? body.existingRepos : [],
      extraSectors: Array.isArray(body.extraSectors) ? body.extraSectors : [],
      force: Boolean(body.force),
    });
    res.json({ ok: true, ...result });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro na varredura de auto-evolução.',
    });
  }
});

app.post('/api/jarvis/research/deep', async (req, res) => {
  try {
    const body = (req.body || {}) as {
      objective?: string;
      includeWeb?: boolean;
      includeHuggingFace?: boolean;
      includeNpm?: boolean;
      maxReadmeInspect?: number;
    };
    const objective = String(body.objective || '').trim();
    if (!objective) {
      res.status(400).json({ ok: false, error: 'Informe o objetivo da pesquisa em "objective".' });
      return;
    }
    const record = await runDeepResearch({
      objective,
      includeWeb: body.includeWeb,
      includeHuggingFace: body.includeHuggingFace,
      includeNpm: body.includeNpm,
      maxReadmeInspect: body.maxReadmeInspect,
    });
    res.json({ ok: true, record });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Falha na pesquisa profunda.',
    });
  }
});

app.get('/api/jarvis/research/capabilities', async (_req, res) => {
  try {
    const report = await runCapabilityDiagnostics();
    res.json({ ok: true, report });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Falha no diagnóstico de capacidades.',
    });
  }
});

app.get('/api/jarvis/research/logs', (req, res) => {
  const limitRaw = Number(req.query.limit || 20);
  const logs = listResearchEvidenceLogs(Number.isFinite(limitRaw) ? limitRaw : 20);
  res.json({ ok: true, count: logs.length, logs });
});

// ---------- Evidence Engine V3.0 (Ed25519 + SHA-256 encadeado + append-only) ----------

async function resolveEvidenceCallerOwner(req: express.Request): Promise<{
  ownerId: string;
  authenticated: boolean;
}> {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const uid = await verifyCallerFirebaseUid(authHeader);
    if (uid) return { ownerId: uid, authenticated: true };
    return { ownerId: '', authenticated: false };
  }
  return { ownerId: '__local_operator__', authenticated: false };
}

app.get('/api/jarvis/v3/evidence/keys', (_req, res) => {
  const ring = evidenceEngine.getPublicKeyring();
  const keyInfo = evidenceEngine.getKeyLocationInfo();
  res.json({
    ok: true,
    ...ring,
    keyFileExists: keyInfo.keyFileExists,
    serverDiskReady: evidenceEngine.isDiskMirrorReady(),
  });
});

app.get('/api/jarvis/v3/evidence/events', async (req, res) => {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const caller = await resolveEvidenceCallerOwner(req);
  if (authHeader && !caller.ownerId) {
    res.status(401).json({ ok: false, error: 'Token de autenticação inválido ou expirado.' });
    return;
  }
  const taskId = typeof req.query.taskId === 'string' && req.query.taskId.trim() ? req.query.taskId.trim() : undefined;
  const limitRaw = Number(req.query.limit || 100);
  const events = evidenceEngine.listEvents({
    ownerId: caller.ownerId,
    taskId,
    limit: Number.isFinite(limitRaw) ? limitRaw : 100,
  });
  const tamperAttempts = evidenceEngine.listTamperAttempts({ ownerId: caller.ownerId, limit: 20 });
  res.json({
    ok: true,
    ownerId: caller.ownerId,
    authenticated: caller.authenticated,
    serverDiskReady: evidenceEngine.isDiskMirrorReady(),
    count: events.length,
    tamperAttemptsCount: tamperAttempts.length,
    events,
  });
});

app.post('/api/jarvis/v3/evidence/events', async (req, res) => {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const caller = await resolveEvidenceCallerOwner(req);
  if (authHeader && !caller.ownerId) {
    res.status(401).json({ ok: false, error: 'Token de autenticação inválido ou expirado.' });
    return;
  }
  try {
    const body = (req.body || {}) as {
      id?: string;
      ownerId?: string;
      taskId?: string;
      idempotencyKey?: string;
      source?: 'backend' | 'tool' | 'research' | 'diagnostics' | 'auditor' | 'security';
      toolName?: string;
      operation?: string;
      params?: Record<string, unknown>;
      status?: EvidenceEventStatus;
      resultSummary?: string;
      externalRefs?: string[];
      errorMessage?: string;
      durationMs?: number;
    };

    // Bloqueia tentativa explícita de falsificar ownerId diferente do chamador autenticado
    if (body.ownerId && String(body.ownerId).trim() !== caller.ownerId) {
      const rec = evidenceEngine.recordTamperAttempt({
        ownerId: caller.ownerId || '__unknown__',
        targetEventId: body.id || 'new_event',
        attemptType: 'owner_spoof_attempt',
        reason: 'Tentativa bloqueada de gravar evento com ownerId diferente do usuário autenticado.',
        details: `caller=${caller.ownerId}, requestedOwner=${String(body.ownerId).slice(0, 64)}`,
      });
      res.status(403).json({
        ok: false,
        error: 'Isolamento violado: ownerId não corresponde ao chamador.',
        tamperRecord: rec,
      });
      return;
    }

    const allowedSources = new Set(['backend', 'tool', 'research', 'diagnostics', 'auditor', 'security']);
    const allowedStatuses = new Set<EvidenceEventStatus>([
      'SUCCESS',
      'ERROR',
      'PARTIAL',
      'AUTH_REQUIRED',
      'PERMISSION_DENIED',
      'BLOCKED',
      'TAMPER_ATTEMPT',
    ]);
    const source = body.source && allowedSources.has(body.source) ? body.source : 'backend';
    const status = body.status && allowedStatuses.has(body.status) ? body.status : 'SUCCESS';
    const appended = evidenceEngine.appendEvent({
      id: body.id,
      ownerId: caller.ownerId,
      taskId: String(body.taskId || 'task_manual'),
      idempotencyKey: body.idempotencyKey,
      source,
      toolName: String(body.toolName || 'jarvis_backend'),
      operation: String(body.operation || 'recorded_operation'),
      params: body.params,
      status,
      resultSummary: String(body.resultSummary || ''),
      externalRefs: body.externalRefs,
      errorMessage: body.errorMessage,
      durationMs: body.durationMs,
    });
    res.status(appended.duplicate ? 200 : 201).json({
      ok: true,
      duplicate: appended.duplicate,
      event: appended.event,
    });
  } catch (err: unknown) {
    res.status(409).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Conflito ao registrar evidência.',
    });
  }
});

app.put('/api/jarvis/v3/evidence/events/:id', async (req, res) => {
  const caller = await resolveEvidenceCallerOwner(req);
  const blocked = evidenceEngine.attemptForbiddenMutation({
    eventId: String(req.params.id || 'unknown'),
    ownerId: caller.ownerId || '__unknown__',
    action: 'update',
    reason: 'Requisição HTTP PUT bloqueada: eventos do Evidence Engine são append-only.',
  });
  res.status(403).json(blocked);
});

app.patch('/api/jarvis/v3/evidence/events/:id', async (req, res) => {
  const caller = await resolveEvidenceCallerOwner(req);
  const blocked = evidenceEngine.attemptForbiddenMutation({
    eventId: String(req.params.id || 'unknown'),
    ownerId: caller.ownerId || '__unknown__',
    action: 'update',
    reason: 'Requisição HTTP PATCH bloqueada: eventos do Evidence Engine são append-only.',
  });
  res.status(403).json(blocked);
});

app.delete('/api/jarvis/v3/evidence/events/:id', async (req, res) => {
  const caller = await resolveEvidenceCallerOwner(req);
  const blocked = evidenceEngine.attemptForbiddenMutation({
    eventId: String(req.params.id || 'unknown'),
    ownerId: caller.ownerId || '__unknown__',
    action: 'delete',
    reason: 'Requisição HTTP DELETE bloqueada: eventos originais não podem ser excluídos.',
  });
  res.status(403).json(blocked);
});

app.post('/api/jarvis/v3/evidence/verify', async (req, res) => {
  const caller = await resolveEvidenceCallerOwner(req);
  const body = (req.body || {}) as { recordTamperOnFailure?: boolean };
  const report = evidenceEngine.verifyIntegrity({
    recordTamperOnFailure: body.recordTamperOnFailure !== false,
    ownerId: caller.ownerId || undefined,
  });
  res.json({ ok: true, report });
});

app.get('/api/jarvis/v3/evidence/tamper-attempts', async (req, res) => {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const caller = await resolveEvidenceCallerOwner(req);
  if (authHeader && !caller.ownerId) {
    res.status(401).json({ ok: false, error: 'Token de autenticação inválido ou expirado.' });
    return;
  }
  const limitRaw = Number(req.query.limit || 50);
  const records = evidenceEngine.listTamperAttempts({
    ownerId: caller.ownerId,
    limit: Number.isFinite(limitRaw) ? limitRaw : 50,
  });
  res.json({ ok: true, count: records.length, records });
});

app.get('/api/jarvis/v3/evidence/export', async (req, res) => {
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const caller = await resolveEvidenceCallerOwner(req);
  if (authHeader && !caller.ownerId) {
    res.status(401).json({ ok: false, error: 'Token de autenticação inválido ou expirado.' });
    return;
  }
  const bundle = evidenceEngine.exportBackup(caller.ownerId);
  res.json({ ok: true, bundle });
});

app.post('/api/jarvis/v3/evidence/verify-backup', (req, res) => {
  const body = (req.body || {}) as { bundle?: EvidenceBackupBundle };
  if (!body.bundle) {
    res.status(400).json({ ok: false, error: 'Envie o campo "bundle" para validação.' });
    return;
  }
  const result = evidenceEngine.verifyBackupBundle(body.bundle);
  res.json(result);
});

app.post('/api/jarvis/v3/evidence/recover', (_req, res) => {
  const recovered = evidenceEngine.recoverEventsFromDisk();
  const report = evidenceEngine.verifyIntegrity({ recordTamperOnFailure: false });
  res.json({ ok: true, recovered, integrity: report });
});

// ---------- Jarvis V3.0 — Fase 3: Universal Research & Open Pending Items ----------

app.get('/api/jarvis/v3/pending-items', (_req, res) => {
  const items = getOpenPendingItems();
  res.json({ ok: true, count: items.length, items });
});

app.get('/api/jarvis/v3/research/adapters', async (_req, res) => {
  try {
    const result = await probeAllResearchAdapters();
    res.json({ ok: true, ...result });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao diagnosticar adaptadores de pesquisa.',
    });
  }
});

app.post('/api/jarvis/v3/research/universal', async (req, res) => {
  try {
    const caller = await resolveEvidenceCallerOwner(req);
    const body = (req.body || {}) as {
      objective?: string;
      adapters?: ResearchAdapterId[];
      maxPages?: number;
      maxReadmeInspect?: number;
      compareWithReportId?: string;
      bypassCache?: boolean;
      simulateAdapterFailure?: Partial<Record<ResearchAdapterId, number>>;
    };
    const objective = typeof body.objective === 'string' ? body.objective.trim() : '';
    if (!objective) {
      res.status(400).json({ ok: false, error: 'Informe o campo "objective" para iniciar a pesquisa universal.' });
      return;
    }
    const report = await runUniversalResearch({
      objective,
      adapters: Array.isArray(body.adapters) ? body.adapters : undefined,
      maxPages: typeof body.maxPages === 'number' ? body.maxPages : 1,
      maxReadmeInspect: typeof body.maxReadmeInspect === 'number' ? body.maxReadmeInspect : 4,
      compareWithReportId: typeof body.compareWithReportId === 'string' ? body.compareWithReportId : undefined,
      bypassCache: Boolean(body.bypassCache),
      simulateAdapterFailure:
        body.simulateAdapterFailure && typeof body.simulateAdapterFailure === 'object'
          ? body.simulateAdapterFailure
          : undefined,
      ownerId: caller.ownerId || '__system__',
    });
    res.json({ ok: true, report });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao executar pesquisa universal.',
    });
  }
});

app.get('/api/jarvis/v3/research/reports', (req, res) => {
  const limitRaw = Number(req.query.limit || 20);
  const reports = listUniversalResearchReports(Number.isFinite(limitRaw) ? limitRaw : 20);
  res.json({ ok: true, count: reports.length, reports });
});

app.get('/api/jarvis/v3/research/reports/:id', (req, res) => {
  const report = getUniversalResearchReport(String(req.params.id || ''));
  if (!report) {
    res.status(404).json({ ok: false, error: 'Relatório de pesquisa universal não encontrado.' });
    return;
  }
  res.json({ ok: true, report });
});

app.post('/api/jarvis/v3/research/reports/:id/resume', async (req, res) => {
  try {
    const caller = await resolveEvidenceCallerOwner(req);
    const body = (req.body || {}) as { bypassCache?: boolean };
    const result = await resumeUniversalResearch(String(req.params.id || ''), {
      bypassCache: Boolean(body.bypassCache),
      ownerId: caller.ownerId || '__system__',
    });
    res.json({ ok: true, ...result });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Erro ao retomar pesquisa.';
    const status = msg.includes('não encontrado') ? 404 : 500;
    res.status(status).json({ ok: false, error: msg });
  }
});

app.post('/api/jarvis/evolution/integrate', async (req, res) => {
  try {
    const body = (req.body || {}) as {
      proposal?: {
        title?: string;
        repoFullName?: string;
        repoUrl?: string;
        category?: string;
        sector?: string;
        whatItDoes?: string;
        howItImprovesJarvis?: string;
        installMethod?: string;
        suggestedEndpointOrCmd?: string;
        suggestedArgs?: string[];
      };
    };
    const p = body.proposal;
    if (!p?.title && !p?.repoFullName) {
      res.status(400).json({ ok: false, error: 'Proposta de evolução inválida.' });
      return;
    }

    const sectorStr = String(p.sector || '');
    const textHay = `${p.title || ''} ${p.whatItDoes || ''} ${p.howItImprovesJarvis || ''} ${sectorStr}`.toLowerCase();
    const defaultDomain =
      p.category === 'mcp'
        ? 'mcp'
        : /(video|ffmpeg|remotion|audio|srt)/.test(textHay)
          ? 'video'
          : /(three|3d|blender)/.test(textHay)
            ? 'studio'
            : /(shop|price|search|fetch|pesquisa)/.test(textHay)
              ? 'research'
              : /(windows|chrome|system|browser)/.test(textHay)
                ? 'system'
                : 'code';

    let skillTitle = `${p.title || p.repoFullName} · Padrão Integrado`.slice(0, 118);
    let skillSummary = `${p.howItImprovesJarvis || p.whatItDoes || 'Capacidade integrada via Radar de Evolução.'}`.slice(0, 580);
    let validatedScript = `// Origem: ${p.repoUrl || p.repoFullName || 'GitHub'}\n// Capacidade: ${p.whatItDoes || ''}\n// Aplicação Jarvis: ${p.howItImprovesJarvis || ''}`.slice(0, 5800);

    try {
      const ai = getOptionalGeminiClient();
      if (ai) {
        const resp = await ai.models.generateContent({
          model: 'gemini-3.5-flash-lite',
          contents: `Destile em português técnico direto uma Skill operacional reutilizável para o Jarvis a partir desta evolução aprovada:
Título: ${p.title}
Repositório: ${p.repoFullName} (${p.repoUrl})
O que faz: ${p.whatItDoes}
Como melhora o Jarvis: ${p.howItImprovesJarvis}
Método: ${p.installMethod} (${p.suggestedEndpointOrCmd || ''} ${(p.suggestedArgs || []).join(' ')})

Retorne JSON com:
- skillTitle (até 110 chars)
- skillSummary (até 480 chars explicando QUANDO e COMO o Jarvis deve aplicar isso)
- playbookOrSnippet (até 2500 chars com fluxo operacional, checklist ou comando padrão pronto para reuso).`,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                skillTitle: { type: Type.STRING },
                skillSummary: { type: Type.STRING },
                playbookOrSnippet: { type: Type.STRING },
              },
              required: ['skillTitle', 'skillSummary', 'playbookOrSnippet'],
            },
          },
        });
        const parsed = JSON.parse((resp.text || '{}').trim()) as {
          skillTitle?: string;
          skillSummary?: string;
          playbookOrSnippet?: string;
        };
        if (parsed.skillTitle) skillTitle = parsed.skillTitle.slice(0, 118);
        if (parsed.skillSummary) skillSummary = parsed.skillSummary.slice(0, 580);
        if (parsed.playbookOrSnippet) validatedScript = parsed.playbookOrSnippet.slice(0, 5800);
      } else {
        const bench = await resolveExternalBench({ domain: 'code_git' });
        const openWinner = await raceOpenModelsParallel({
          candidates: bench,
          systemInstruction: 'Destile uma Skill JSON com skillTitle, skillSummary e playbookOrSnippet em pt-BR.',
          messages: [
            {
              role: 'user',
              text: `Evolução: ${p.title} (${p.repoFullName}). O que faz: ${p.whatItDoes}. Como melhora: ${p.howItImprovesJarvis}.`,
            },
          ],
          jsonMode: true,
        });
        if (openWinner?.text) {
          const match = openWinner.text.match(/\{[\s\S]*\}/);
          const parsed = JSON.parse(match ? match[0] : openWinner.text) as {
            skillTitle?: string;
            skillSummary?: string;
            playbookOrSnippet?: string;
          };
          if (parsed.skillTitle) skillTitle = parsed.skillTitle.slice(0, 118);
          if (parsed.skillSummary) skillSummary = parsed.skillSummary.slice(0, 580);
          if (parsed.playbookOrSnippet) validatedScript = parsed.playbookOrSnippet.slice(0, 5800);
        }
      }
    } catch {
      // Usa fallback determinístico já preparado
    }

    res.json({
      ok: true,
      skill: {
        title: skillTitle,
        domain: defaultDomain,
        summary: skillSummary,
        validatedScript,
      },
      memory: {
        category: 'knowledge',
        title: `Evolução Ativa: ${String(p.title || p.repoFullName).slice(0, 95)}`,
        content: `${skillSummary}${p.suggestedEndpointOrCmd ? ` (Integração: ${p.suggestedEndpointOrCmd} ${(p.suggestedArgs || []).join(' ')})` : ''}`.slice(0, 1700),
        sourceUrl: p.repoUrl,
      },
    });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao integrar evolução.',
    });
  }
});

app.post('/api/jarvis/shopping/search', async (req, res) => {
  try {
    const body = (req.body || {}) as { query?: string; locationHint?: string };
    if (!body.query || typeof body.query !== 'string' || !body.query.trim()) {
      res.status(400).json({ ok: false, error: 'Informe o produto que deseja pesquisar.' });
      return;
    }
    const result = await searchBestProductDeals({
      geminiClient: getOptionalGeminiClient(),
      query: body.query,
      locationHint: body.locationHint || 'Campo Maior - PI',
    });
    res.json({ ok: true, ...result });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao pesquisar e verificar preços.',
    });
  }
});

app.post('/api/jarvis/chat', async (req, res) => {
  try {
    const body = req.body as {
      messages?: ChatHistoryInput[];
      agentConnected?: boolean;
      browserFolderName?: string | null;
      systemTelemetry?: Record<string, unknown> | null;
      personalityMode?: string;
      cognitiveMode?: CognitiveMode;
      openRoutingPriority?: OpenRoutingPriority;
      preferredOpenFamily?: PreferredOpenFamily;
      crossReviewEnabled?: boolean;
      referenceContext?: string;
      modelRankings?: ModelCategoryRanking[];
      asyncTrack2?: boolean;
      pendingModelSwitch?: {
        id: string;
        originalUserPrompt: string;
        requestedLabel: string;
        recommendedLabel: string;
        recommendedProviderId: string;
        recommendedModelId: string;
        recommendedFamily: PreferredOpenFamily | 'gemini';
      } | null;
      pendingAlternativeRoute?: AlternativeRouteProposal | null;
      memoriesSummary?: string;
      recallContext?: string;
      skillsSummary?: string;
      defaultMissionCycles?: number;
      activeMcpTools?: ActiveMcpSummary[];
      pendingEvolutionsSummary?: string;
      evolutionProposals?: Array<{
        id: string;
        title: string;
        sector?: string;
        category?: string;
        repoFullName?: string;
        whatItDoes?: string;
        howItImprovesJarvis?: string;
        ramEstimateMb?: number;
        compatibility8Gb?: string;
        realRisks?: string;
        installMethod?: string;
        status?: string;
      }>;
      pendingActionsSummary?: string;
      disabledModules?: string[];
    };

    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      res.status(400).json({ error: 'Envie ao menos uma mensagem válida para o Jarvis.' });
      return;
    }

    const sanitizedMessages = body.messages
      .slice(-24)
      .filter(
        (m) =>
          (m.role === 'user' || m.role === 'model') &&
          typeof m.text === 'string' &&
          m.text.trim().length > 0
      )
      .map((m) => ({
        role: m.role,
        text: m.text.slice(0, 12000),
      }));

    if (sanitizedMessages.length === 0) {
      res.status(400).json({ error: 'Conteúdo da mensagem inválido.' });
      return;
    }

    const cognitiveMode: CognitiveMode =
      body.cognitiveMode === 'rigorous' ||
      body.cognitiveMode === 'creative' ||
      body.cognitiveMode === 'multi_ai'
        ? body.cognitiveMode
        : 'balanced';

    const openRoutingPriority: OpenRoutingPriority =
      body.openRoutingPriority === 'gemini_first' || body.openRoutingPriority === 'auto_domain'
        ? body.openRoutingPriority
        : 'open_ceiling_first';

    const preferredOpenFamily: PreferredOpenFamily =
      body.preferredOpenFamily === 'kimi' ||
      body.preferredOpenFamily === 'qwen' ||
      body.preferredOpenFamily === 'deepseek' ||
      body.preferredOpenFamily === 'llama' ||
      body.preferredOpenFamily === 'gpt_oss'
        ? body.preferredOpenFamily
        : 'auto';

    const activeMcps = Array.isArray(body.activeMcpTools) ? body.activeMcpTools : [];
    const crossReviewEnabled = body.crossReviewEnabled !== false;

    let overrideDecision: 'accept_switch' | 'keep_requested' | undefined;
    let overrideTargetFamily: PreferredOpenFamily | 'gemini' | undefined;
    let overrideTargetModelId: string | undefined;
    let messagesForRouter = sanitizedMessages;
    let resolvedPendingSwitch = false;
    let forceOpenRoute = false;
    let resolvedPendingAltRoute = false;

    const latestReply = sanitizedMessages[sanitizedMessages.length - 1]?.text.trim() || '';
    const acceptRegex =
      /^(sim|s|ok|aceito|pode trocar|troca|pode ir|vai com ele|usa o melhor|manda ver|concordo|fechado|bora|autorizo|roteia)\b/i;
    const rejectRegex =
      /^(n[aã]o|n|mant[eé]m|manter|usa o que pedi|prefiro o que eu pedi|fica no meu|recuso|cancela)\b/i;

    if (body.pendingAlternativeRoute?.originalUserPrompt) {
      if (acceptRegex.test(latestReply)) {
        forceOpenRoute = true;
        resolvedPendingAltRoute = true;
        messagesForRouter = [
          ...sanitizedMessages.slice(0, -1),
          {
            role: 'user',
            text: body.pendingAlternativeRoute.originalUserPrompt,
          },
        ];
      } else if (rejectRegex.test(latestReply)) {
        resolvedPendingAltRoute = true;
        res.json({
          reply: 'Combinado — rota alternativa cancelada. O que vamos fazer agora?',
          providerLabel: 'Conselheiro Jarvis',
          cognitiveMode,
          proposedActions: [],
          proposedMissions: [],
          memoriesToSave: [],
          remindersToSave: [],
          sources: [],
          clearPendingAlternativeRoute: true,
        });
        return;
      } else {
        resolvedPendingAltRoute = true;
      }
    }

    if (!forceOpenRoute && body.pendingModelSwitch?.originalUserPrompt) {
      if (acceptRegex.test(latestReply)) {
        overrideDecision = 'accept_switch';
        overrideTargetFamily = body.pendingModelSwitch.recommendedFamily;
        overrideTargetModelId = body.pendingModelSwitch.recommendedModelId;
        resolvedPendingSwitch = true;
        const cleanedOriginal = body.pendingModelSwitch.originalUserPrompt
          .replace(/\b(us[ae]|usar|usando|pelo|via|com\s+o)\s+(qwen|kimi|deepseek|llama|ollama|gpt[-\s]?oss|mistral|gemini)\b/gi, '')
          .replace(/\s{2,}/g, ' ')
          .trim();
        messagesForRouter = [
          ...sanitizedMessages.slice(0, -1),
          {
            role: 'user',
            text: `Troca aceita para ${body.pendingModelSwitch.recommendedLabel}. Execute diretamente o pedido original agora sem propor troca novamente: ${cleanedOriginal || body.pendingModelSwitch.originalUserPrompt}`,
          },
        ];
      } else if (rejectRegex.test(latestReply)) {
        overrideDecision = 'keep_requested';
        resolvedPendingSwitch = true;
        messagesForRouter = [
          ...sanitizedMessages.slice(0, -1),
          { role: 'user', text: body.pendingModelSwitch.originalUserPrompt },
        ];
      } else {
        resolvedPendingSwitch = true;
      }
    }

    const systemInstruction = buildSystemInstruction({
      agentConnected: Boolean(body.agentConnected),
      browserFolderName: body.browserFolderName ?? null,
      systemTelemetry: body.systemTelemetry ?? null,
      personalityMode: body.personalityMode,
      cognitiveMode,
      memoriesSummary: body.memoriesSummary,
      recallContext: body.recallContext,
      skillsSummary: body.skillsSummary,
      activeMcpTools: activeMcps,
      pendingEvolutionsSummary: body.pendingEvolutionsSummary,
      pendingActionsSummary: body.pendingActionsSummary,
      disabledModules: Array.isArray(body.disabledModules) ? body.disabledModules : [],
      recentDialogue: sanitizedMessages.slice(-15),
      isLiveVoice: false,
    });

    // Pista 2 automatica (< 1s no chat) para composicao musical ou criacao/pesquisa pesada
    const triage = classifyDomainZeroToken(latestReply);
    const complexityTier = classifyComplexityZeroToken(latestReply, triage.domain, cognitiveMode);
    const hasImmediateLocalCommand =
      /(youtube|abrir\s+site|pasta|disco|pendrive|usb|lembrete|lembrar|me\s+avisa|compromisso|pre[cç]o|comprar|mercado\s+livre|shopee|amazon|magalu|fechar\s+aba|pular\s+an[uú]ncio|tela\s+cheia)/i.test(
        latestReply
      );
    const shouldAutoOffloadTrack2 =
      body.asyncTrack2 !== false &&
      !forceOpenRoute &&
      !body.pendingModelSwitch?.originalUserPrompt &&
      !body.pendingAlternativeRoute?.originalUserPrompt &&
      !hasImmediateLocalCommand &&
      (triage.domain === 'music_composition' ||
        (complexityTier === 'heavy_strategic' &&
          /(criar\s+um\s+site|landing\s+page|reconstruir|engenharia\s+reversa|storyboard|roteiro\s+de\s+v[ií]deo|pesquisa\s+profunda|dossi[eê])/i.test(
            latestReply
          )));

    if (shouldAutoOffloadTrack2) {
      const callerUid = await verifyCallerFirebaseUid(req.headers.authorization);
      const jobKind =
        triage.domain === 'music_composition'
          ? 'music_composition'
          : triage.domain === 'reverse_engineering'
            ? 'reverse_engineering'
            : triage.domain === 'research_legal'
              ? 'research_deep'
              : 'studio_deliverable';
      const job = dispatchBackgroundJob({
        kind: jobKind,
        title: latestReply.slice(0, 80),
        ownerId: callerUid || undefined,
        initialStatusText:
          jobKind === 'music_composition'
            ? 'Compondo letra completa, métrica e arranjo musical...'
            : 'Executando geração profunda em segundo plano...',
        runner: async ({ signal, updateProgress }) => {
          if (jobKind === 'music_composition') {
            updateProgress(25, 'Estruturando versos, refrão, BPM e prompt de áudio...');
            const musicRes = await generateMusicCompositionDeliverable({
              geminiClient: getOptionalGeminiClient(),
              prompt: latestReply,
              crossReviewEnabled,
              referenceContext: body.referenceContext,
              invokeDistinctReviewer,
            });
            updateProgress(88, 'Polindo métrica e finalizando Estúdio Musical...');
            const lyricsText = musicRes.deliverable.musicSpec?.fullLyrics || musicRes.summary;
            return {
              replyText: `${musicRes.deliverable.title} (${musicRes.deliverable.musicSpec?.genre || 'Autoral'} · ${musicRes.deliverable.musicSpec?.bpm || 108} BPM)\n\n[BLOCO COPIÁVEL: Letra Completa]\n${lyricsText}\n[/BLOCO COPIÁVEL]`,
              deliverable: musicRes.deliverable,
              providerLabel: 'Estúdio Musical Jarvis (Pista 2)',
              crossReview: musicRes.crossReview,
            };
          }

          updateProgress(30, 'Acionando melhor modelo na nuvem e preparando entrega...');
          const asyncRouted = await routeCognitiveChat({
            messages: messagesForRouter,
            systemInstruction,
            tools: CHAT_TOOLS,
            cognitiveMode,
            openRoutingPriority,
            preferredOpenFamily,
            crossReviewEnabled,
            referenceContext: body.referenceContext,
            modelRankings: body.modelRankings,
            externalSignal: signal,
          });
          updateProgress(78, 'Validando qualidade e montando prévia...');
          let asyncDeliverable: StudioDeliverable | undefined;
          for (const fc of asyncRouted.functionCalls) {
            if (fc.name === 'deliver_studio_artifact') {
              asyncDeliverable = buildStudioDeliverableFromArgs((fc.args ?? {}) as Record<string, unknown>);
            }
          }
          let asyncReview = asyncRouted.crossReview;
          if (asyncDeliverable && crossReviewEnabled && !asyncReview) {
            const gate = await runCrossReviewGate({
              userPrompt: latestReply,
              executorReply: asyncRouted.replyText || asyncDeliverable.summary,
              executorProvider: asyncRouted.providerLabel,
              domain: asyncRouted.specialistDomain,
              referenceContext: body.referenceContext || asyncDeliverable.referenceNotes,
              studioDeliverable: asyncDeliverable,
              crossReviewEnabled: true,
              invokeDistinctReviewer,
            });
            asyncReview = gate.report;
            asyncDeliverable = { ...asyncDeliverable, crossReview: gate.report };
          } else if (asyncDeliverable && asyncReview) {
            asyncDeliverable = { ...asyncDeliverable, crossReview: asyncReview };
          }
          const finalTxt =
            asyncRouted.replyText ||
            (asyncDeliverable
              ? `Entrega "${asyncDeliverable.title}" pronta no Estúdio Visual: ${asyncDeliverable.summary}`
              : 'Entrega concluída em segundo plano.');
          return {
            replyText: finalTxt,
            deliverable: asyncDeliverable,
            providerLabel: asyncRouted.providerLabel,
            crossReview: asyncReview,
            sources: asyncRouted.sources,
          };
        },
      });

      res.json({
        reply:
          jobKind === 'music_composition'
            ? `Já comecei a compor "${job.title}" em segundo plano. Pode continuar falando ou pedindo qualquer outra coisa que eu te aviso na hora que ficar pronta.`
            : `Já toquei "${job.title}" em segundo plano na Pista 2. A conversa segue 100% livre enquanto eu preparo tudo.`,
        immediateAck: true,
        queuedJob: job,
        providerLabel: 'Pista 2 · Em Segundo Plano',
        specialistLabel: triage.specialistLabel,
        cognitiveMode,
        proposedActions: [],
        proposedMissions: [],
        memoriesToSave: [],
        remindersToSave: [],
        sources: [],
      });
      return;
    }

    let routed = await routeCognitiveChat({
      messages: messagesForRouter,
      systemInstruction,
      tools: CHAT_TOOLS,
      cognitiveMode,
      openRoutingPriority,
      preferredOpenFamily,
      overrideDecision,
      overrideTargetFamily,
      overrideTargetModelId,
      crossReviewEnabled,
      referenceContext: body.referenceContext,
      modelRankings: body.modelRankings,
      forceOpenRoute,
    });

    let capturedReferenceContext = body.referenceContext || '';
    const extraServerNotes: string[] = [];
    let shoppingDeals: ShoppingDealOption[] = [];
    let shoppingCopyBlock = '';
    const shoppingBestActions: ProposedAction[] = [];

    // Execucao server-side segura de ferramentas read-only / compras verificadas / fila real de evolucoes + segunda passada
    const inspectionCalls = routed.functionCalls.filter(
      (fc) =>
        fc.name === 'inspect_target_url' ||
        fc.name === 'analyze_hype_radar' ||
        fc.name === 'search_best_product_deal' ||
        fc.name === 'list_pending_evolutions' ||
        fc.name === 'run_deep_research' ||
        fc.name === 'diagnose_capabilities' ||
        fc.name === 'get_research_evidence_logs'
    );
    const pendingEvolutionList = Array.isArray(body.evolutionProposals)
      ? body.evolutionProposals.filter((p) => !p.status || p.status === 'pending')
      : [];
    if (inspectionCalls.length > 0) {
      for (const fc of inspectionCalls.slice(0, 3)) {
        const args = (fc.args ?? {}) as Record<string, unknown>;
        if (fc.name === 'run_deep_research' && args.objective) {
          try {
            const rec = await runDeepResearch({
              objective: String(args.objective),
              includeWeb: args.includeWeb !== false,
              includeHuggingFace: args.includeHuggingFace !== false,
              includeNpm: args.includeNpm !== false,
            });
            extraServerNotes.push(rec.reportMarkdown);
          } catch (resErr) {
            extraServerNotes.push(
              `Falha real ao executar pesquisa profunda: ${resErr instanceof Error ? resErr.message : 'Erro desconhecido'}`
            );
          }
        } else if (fc.name === 'diagnose_capabilities') {
          try {
            const diag = await runCapabilityDiagnostics();
            extraServerNotes.push(
              `=== DIAGNÓSTICO REAL DE CAPACIDADES (${diag.timestamp}) ===\n` +
                diag.items
                  .map(
                    (it) =>
                      `- **${it.capability}**: ${it.status}\n  Evidência: ${it.evidence}${it.limitation ? `\n  Limitação: ${it.limitation}` : ''}`
                  )
                  .join('\n')
            );
          } catch (diagErr) {
            extraServerNotes.push(
              `Falha no diagnóstico real de capacidades: ${diagErr instanceof Error ? diagErr.message : 'Erro'}`
            );
          }
        } else if (fc.name === 'get_research_evidence_logs') {
          const logs = listResearchEvidenceLogs(Number(args.limit) || 5);
          extraServerNotes.push(
            logs.length > 0
              ? `=== REGISTROS REAIS DE PESQUISAS EXECUTADAS (${logs.length}) ===\n` +
                  logs
                    .map(
                      (l) =>
                        `- [${l.id}] ${l.timestamp} · Status: ${l.status} · Objetivo: "${l.objective}" · Plataformas: ${l.platformsConsulted.join(', ') || 'nenhuma'} · Consultas: ${l.queriesExecuted.length} · Itens únicos: ${l.relevantProjects.length}`
                    )
                    .join('\n')
              : '=== REGISTROS REAIS DE PESQUISAS ===\nNenhuma pesquisa registrada na sessão atual do servidor.'
          );
        } else if (fc.name === 'list_pending_evolutions') {
          if (pendingEvolutionList.length === 0) {
            extraServerNotes.push(
              '=== FILA REAL DE AUTO-EVOLUÇÃO (VERIFICADA AGORA) ===\nTotal pendente: 0 propostas.'
            );
          } else {
            extraServerNotes.push(
              `=== FILA REAL DE AUTO-EVOLUÇÃO (${pendingEvolutionList.length} PROPOSTAS PENDENTES) ===\n` +
                pendingEvolutionList
                  .map(
                    (p, idx) =>
                      `${idx + 1}. [ID: ${p.id}] ${p.title} (${p.category || 'tool'} · setor: ${p.sector || 'geral'})\n` +
                      `   - O que faz na prática: ${p.whatItDoes || p.howItImprovesJarvis || '-'}\n` +
                      `   - RAM/CPU estimada: ~${p.ramEstimateMb ?? 0} MB (${p.compatibility8Gb || 'safe'}) · MCPs aprovados rodam sob demanda (0 MB ociosos)\n` +
                      `   - Riscos/Permissões: ${p.realRisks || 'Escopo controlado'} · Método: ${p.installMethod || 'skill'}`
                  )
                  .join('\n')
            );
          }
        } else if (fc.name === 'search_best_product_deal' && args.query) {
          try {
            const dealRes = await searchBestProductDeals({
              geminiClient: getOptionalGeminiClient(),
              query: String(args.query),
              locationHint: String(args.locationHint || 'Campo Maior - PI'),
            });
            shoppingDeals = [
              ...(dealRes.bestOption ? [dealRes.bestOption] : []),
              ...dealRes.alternatives,
            ];
            shoppingCopyBlock = dealRes.copyBlock;
            extraServerNotes.push(
              `=== COMPARAÇÃO DE COMPRAS VERIFICADAS HTTP (${dealRes.locationHint}) ===\n${dealRes.comparisonSummary}\n\n${dealRes.copyBlock}`
            );
            if (dealRes.bestOption && args.autoOpenBest !== false) {
              shoppingBestActions.push(
                mapToolCallToProposalWithAdvice(
                  {
                    name: 'propose_browser_youtube',
                    args: {
                      action: 'open_url',
                      queryOrUrl: dealRes.bestOption.url,
                      summary: `Abrir melhor oferta verificada (${dealRes.bestOption.store} · ${dealRes.bestOption.priceText}) no Chrome.`,
                    },
                  },
                  activeMcps,
                  body.systemTelemetry
                )
              );
            }
          } catch (shopErr) {
            extraServerNotes.push(
              `Falha na busca verificada de compras: ${shopErr instanceof Error ? shopErr.message : 'Erro'}`
            );
          }
        } else if (fc.name === 'inspect_target_url' && args.url) {
          try {
            const report = await inspectTargetUrlDeep(String(args.url));
            capturedReferenceContext = `${capturedReferenceContext}\n${report.rawSummaryText}`.trim();
            extraServerNotes.push(report.rawSummaryText);
          } catch (inspErr) {
            extraServerNotes.push(
              `Falha ao inspecionar URL (${String(args.url)}): ${inspErr instanceof Error ? inspErr.message : 'Erro de rede'}`
            );
          }
        } else if (fc.name === 'analyze_hype_radar' && args.topic) {
          try {
            const ai = getOptionalGeminiClient();
            const topic = String(args.topic);
            const region = String(args.region || 'Brasil e Global');
            const hypePrompt = `Mapeie o Radar de Hype atual em ${region} para: "${topic}". Separe objetivamente: 1) O que está em ascensão real agora, 2) O que já saturou e deve ser evitado, 3) Ângulos diferenciais práticos.`;
            if (ai) {
              const hypeResp = await ai.models.generateContent({
                model: 'gemini-4-hydrogen',
                contents: hypePrompt,
                config: {
                  tools: [{ googleSearch: {} }],
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                },
              });
              if (hypeResp.text) {
                extraServerNotes.push(`=== RADAR DE HYPE (${topic}) ===\n${hypeResp.text.trim()}`);
              }
            } else {
              const bench = await resolveExternalBench({ domain: 'research_legal' });
              const openHype = await raceOpenModelsParallel({
                candidates: bench,
                systemInstruction: 'Analise tendências de conteúdo e mercado em português brasileiro direto.',
                messages: [{ role: 'user', text: hypePrompt }],
              });
              if (openHype?.text) {
                extraServerNotes.push(`=== RADAR DE HYPE (${topic}) ===\n${openHype.text.trim()}`);
              }
            }
          } catch {
            // Segue mesmo se busca radar falhar
          }
        }
      }

      if (extraServerNotes.length > 0) {
        const followUpMessages: ChatHistoryInput[] = [
          ...messagesForRouter,
          {
            role: 'user',
            text: `DADOS REAIS VERIFICADOS PELAS FERRAMENTAS DO SERVIDOR:\n\n${extraServerNotes.join('\n\n')}\n\nSintetize a resposta objetiva em português brasileiro citando APENAS os dados/links reais acima (se listou melhorias, apresente TODAS com Nome, O que faz, RAM/CPU e Riscos/Permissões, sem omitir nenhuma e sem afirmar que já integrou nada).`,
          },
        ];
        routed = await routeCognitiveChat({
          messages: followUpMessages,
          systemInstruction,
          tools: CHAT_TOOLS,
          cognitiveMode,
          openRoutingPriority,
          preferredOpenFamily,
          overrideDecision: 'accept_switch',
          crossReviewEnabled,
          referenceContext: capturedReferenceContext || undefined,
          modelRankings: body.modelRankings,
        });
      }
    }

    const rawActions: ReturnType<typeof mapToolCallToProposalWithAdvice>[] = [...shoppingBestActions];
    const proposedMissions: ReturnType<typeof mapToolCallToMission>[] = [];
    const memoriesToSave: Array<{
      category: string;
      title: string;
      content: string;
      sourceUrl?: string;
    }> = [];
    const remindersToSave: Array<ReturnType<typeof buildReminderFromArgs>> = [];
    const evolutionDecisionsToApply: Array<{
      mode: 'approve' | 'reject';
      proposalIds: string[];
      applyAll: boolean;
    }> = [];
    let studioDeliverable: StudioDeliverable | undefined;

    for (const fc of routed.functionCalls) {
      const args = (fc.args ?? {}) as Record<string, unknown>;
      if (fc.name === 'save_cerebro_memory') {
        memoriesToSave.push({
          category: String(args.category || 'preference'),
          title: String(args.title || 'Lembrança'),
          content: String(args.content || ''),
          sourceUrl: args.sourceUrl ? String(args.sourceUrl) : undefined,
        });
      } else if (fc.name === 'schedule_reminder') {
        remindersToSave.push(buildReminderFromArgs(args));
      } else if (fc.name === 'deliver_studio_artifact') {
        studioDeliverable = buildStudioDeliverableFromArgs(args);
      } else if (fc.name === 'propose_autonomous_mission') {
        proposedMissions.push(
          mapToolCallToMission(fc, body.defaultMissionCycles, body.systemTelemetry)
        );
      } else if (
        fc.name === 'approve_evolution_proposals' ||
        fc.name === 'reject_evolution_proposals'
      ) {
        evolutionDecisionsToApply.push({
          mode: fc.name === 'approve_evolution_proposals' ? 'approve' : 'reject',
          proposalIds: Array.isArray(args.proposalIds)
            ? args.proposalIds.map((x) => String(x)).filter(Boolean)
            : [],
          applyAll: Boolean(args.approveAll || args.rejectAll),
        });
      } else if (
        fc.name !== 'inspect_target_url' &&
        fc.name !== 'analyze_hype_radar' &&
        fc.name !== 'search_best_product_deal' &&
        fc.name !== 'list_pending_evolutions' &&
        fc.name !== 'run_deep_research' &&
        fc.name !== 'diagnose_capabilities' &&
        fc.name !== 'get_research_evidence_logs'
      ) {
        rawActions.push(
          mapToolCallToProposalWithAdvice(fc, activeMcps, body.systemTelemetry)
        );
      }
    }

    const proposedActions = await enrichProposedActionsWithYouTube(rawActions);

    let finalCrossReview: CrossReviewReport | undefined = routed.crossReview;
    if (studioDeliverable && crossReviewEnabled && !finalCrossReview) {
      const gate = await runCrossReviewGate({
        userPrompt: messagesForRouter[messagesForRouter.length - 1]?.text || '',
        executorReply: routed.replyText || studioDeliverable.summary,
        executorProvider: routed.providerLabel,
        domain: routed.specialistDomain,
        referenceContext: capturedReferenceContext || studioDeliverable.referenceNotes,
        studioDeliverable,
        crossReviewEnabled: true,
        invokeDistinctReviewer,
      });
      finalCrossReview = gate.report;
      studioDeliverable = {
        ...studioDeliverable,
        crossReview: gate.report,
      };
    } else if (studioDeliverable && finalCrossReview) {
      studioDeliverable = {
        ...studioDeliverable,
        crossReview: finalCrossReview,
      };
    }

    let replyText = sanitizeCleanDeliverableText(routed.replyText);
    if (evolutionDecisionsToApply.length > 0) {
      replyText = 'Aplicando e gravando decisões de auto-evolução na nuvem e no Agente Local...';
    } else if (!replyText && studioDeliverable) {
      replyText = `Entregável "${studioDeliverable.title}" pronto no Estúdio Visual: ${studioDeliverable.summary}`;
    } else if (!replyText && remindersToSave.length > 0) {
      const r = remindersToSave[0];
      replyText = `Lembrete salvo: "${r.title}". Vou te dar um toque com 2 horas de antecedência.`;
    } else if (!replyText && proposedMissions.length > 0) {
      replyText = `Estruturei a missão autônoma "${proposedMissions[0].title}" na gaveta de Concessão (até ${proposedMissions[0].maxCycles} ciclos em ${proposedMissions[0].workspaceFolder}). Senhor, você permite esta ação?`;
    } else if (!replyText && proposedActions.length > 0) {
      const hasPendingConcession = proposedActions.some((a) => !a.autoExecute);
      replyText = hasPendingConcession
        ? `Vou executar "${proposedActions[0].title}" porque: ${proposedActions[0].summary}. Enviei para a Fila de Concessão — senhor, você permite esta ação?`
        : `Executando "${proposedActions[0].title}" direto agora.`;
    } else if (!replyText && memoriesToSave.length > 0) {
      replyText = `Registrado no Cérebro: ${memoriesToSave[0].title}.`;
    } else if (!replyText) {
      replyText = 'Às suas ordens. O que vamos fazer agora?';
    }

    const copyBlocks = extractCopyableBlocksFromText(replyText);
    if (shoppingCopyBlock) {
      copyBlocks.unshift({
        id: `shop_${Date.now()}`,
        label: 'Comparativo Verificado (Compras & Frete)',
        language: 'text',
        content: shoppingCopyBlock,
      });
    }

    res.json({
      reply: replyText,
      providerLabel: routed.providerLabel,
      specialistLabel: routed.specialistLabel,
      cognitiveMode,
      proposedActions,
      proposedMissions,
      memoriesToSave,
      remindersToSave,
      evolutionDecisionsToApply,
      copyBlocks,
      shoppingDeals,
      studioDeliverable: studioDeliverable || null,
      crossReview: finalCrossReview || null,
      sources: routed.sources,
      modelTelemetry: {
        domain: routed.specialistDomain,
        modelId: routed.usedModelId || 'gemini-4-hydrogen',
        providerId: routed.usedProviderId || 'gemini',
        providerLabel: routed.providerLabel,
        latencyMs: routed.latencyMs || 800,
        succeeded: true,
      },
      modelSwitchProposal: routed.modelSwitchProposal || null,
      alternativeRouteProposal: routed.alternativeRouteProposal || null,
      clearPendingModelSwitch: resolvedPendingSwitch && !routed.modelSwitchProposal,
      clearPendingAlternativeRoute: resolvedPendingAltRoute && !routed.alternativeRouteProposal,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro interno ao processar comando do Jarvis.';
    if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED')) {
      res.status(403).json({
        error: 'Chave da API inválida ou sem permissão. Verifique Settings > Secrets.',
      });
      return;
    }
    if (isQuotaError(err)) {
      res.status(429).json({
        error:
          'A cota gratuita da API Gemini foi atingida no momento. Configure uma chave adicional gratuita (Groq/OpenRouter) ou chave com faturamento em Settings > Secrets.',
      });
      return;
    }
    console.error('Erro em /api/jarvis/chat:', err);
    res.status(500).json({ error: message });
  }
});

app.post('/api/jarvis/jobs/dispatch', async (req, res) => {
  try {
    const body = (req.body || {}) as {
      kind?: 'chat_heavy' | 'studio_deliverable' | 'music_composition' | 'reverse_engineering' | 'research_deep';
      title?: string;
      prompt?: string;
      referenceContext?: string;
      cognitiveMode?: CognitiveMode;
      openRoutingPriority?: OpenRoutingPriority;
      preferredOpenFamily?: PreferredOpenFamily;
      crossReviewEnabled?: boolean;
      modelRankings?: ModelCategoryRanking[];
      systemTelemetry?: Record<string, unknown> | null;
    };
    const prompt = String(body.prompt || '').trim();
    if (!prompt) {
      res.status(400).json({ error: 'Prompt obrigatório para despachar tarefa em segundo plano.' });
      return;
    }
    const kind = body.kind || 'chat_heavy';
    const cognitiveMode: CognitiveMode = body.cognitiveMode || 'balanced';
    const crossReviewEnabled = body.crossReviewEnabled !== false;
    const sysInst = buildSystemInstruction({
      agentConnected: Boolean(body.systemTelemetry),
      systemTelemetry: body.systemTelemetry ?? null,
      cognitiveMode,
      isLiveVoice: false,
    });

    const callerUid = await verifyCallerFirebaseUid(req.headers.authorization);
    const job = dispatchBackgroundJob({
      kind,
      title: String(body.title || prompt).slice(0, 100),
      ownerId: callerUid || undefined,
      initialStatusText: 'Executando na Pista 2 sem travar o canal principal...',
      runner: async ({ signal, updateProgress }) => {
        if (kind === 'music_composition') {
          updateProgress(25, 'Compondo letra completa, métrica e arranjo musical...');
          const musicRes = await generateMusicCompositionDeliverable({
            geminiClient: getOptionalGeminiClient(),
            prompt,
            crossReviewEnabled,
            referenceContext: body.referenceContext,
            invokeDistinctReviewer,
          });
          updateProgress(88, 'Finalizando Estúdio Musical...');
          const lyrics = musicRes.deliverable.musicSpec?.fullLyrics || musicRes.summary;
          return {
            replyText: `${musicRes.deliverable.title}\n\n[BLOCO COPIÁVEL: Letra Completa]\n${lyrics}\n[/BLOCO COPIÁVEL]`,
            deliverable: musicRes.deliverable,
            providerLabel: 'Estúdio Musical Jarvis (Pista 2)',
            crossReview: musicRes.crossReview,
          };
        }

        if (kind === 'research_deep') {
          updateProgress(20, 'Expandindo consultas multiplataforma (GitHub, npm, Hugging Face, Web)...');
          const rec = await runDeepResearch({ objective: prompt });
          updateProgress(92, 'Consolidando relatório de evidências e transparência...');
          return {
            replyText: rec.reportMarkdown,
            providerLabel: 'Jarvis Deep Research Engine v2.0',
            sources: [
              ...rec.webSources,
              ...rec.relevantProjects.slice(0, 8).map((p) => ({ title: `${p.name} (${p.platform})`, uri: p.url })),
            ].slice(0, 12),
          };
        }

        updateProgress(30, 'Acionando melhor especialista da bancada...');
        const routed = await routeCognitiveChat({
          messages: [{ role: 'user', text: prompt }],
          systemInstruction: sysInst,
          tools: CHAT_TOOLS,
          cognitiveMode,
          openRoutingPriority: body.openRoutingPriority || 'open_ceiling_first',
          preferredOpenFamily: body.preferredOpenFamily || 'auto',
          crossReviewEnabled,
          referenceContext: body.referenceContext,
          modelRankings: body.modelRankings,
          externalSignal: signal,
        });
        updateProgress(82, 'Auditando entrega final...');
        let deliv: StudioDeliverable | undefined;
        for (const fc of routed.functionCalls) {
          if (fc.name === 'deliver_studio_artifact') {
            deliv = buildStudioDeliverableFromArgs((fc.args ?? {}) as Record<string, unknown>);
          }
        }
        return {
          replyText: routed.replyText || deliv?.summary || 'Tarefa em segundo plano concluída.',
          deliverable: deliv,
          providerLabel: routed.providerLabel,
          crossReview: routed.crossReview,
          sources: routed.sources,
        };
      },
    });

    res.json({ ok: true, job });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao despachar job.' });
  }
});

app.get('/api/jarvis/jobs/:id', (req, res) => {
  const job = getBackgroundJob(req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Tarefa em segundo plano não encontrada.' });
    return;
  }
  res.json({ ok: true, job });
});

app.get('/api/jarvis/jobs/:id/stream', (req, res) => {
  const jobId = req.params.id;
  const initial = getBackgroundJob(jobId);
  if (!initial) {
    res.status(404).json({ error: 'Tarefa não encontrada para streaming.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (job: ReturnType<typeof getBackgroundJob>) => {
    if (!job || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(job)}\n\n`);
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      res.end();
    }
  };

  sendEvent(initial);
  if (initial.status === 'completed' || initial.status === 'failed' || initial.status === 'cancelled') {
    return;
  }

  const unsub = subscribeBackgroundJob(jobId, sendEvent);
  const keepAlive = setInterval(() => {
    if (!res.writableEnded) res.write(': ping\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(keepAlive);
    unsub();
  });
});

app.post('/api/jarvis/jobs/:id/cancel', (req, res) => {
  const job = cancelBackgroundJob(req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Tarefa não encontrada.' });
    return;
  }
  res.json({ ok: true, job });
});

async function buildDailyBriefingPayload(systemTelemetry?: Record<string, unknown> | null) {
  const telemetry = systemTelemetry as
    | {
        ramFreeGb?: number;
        ramTotalGb?: number;
        diskFreeGb?: number;
        hardwareTier?: string;
        drives?: DriveVolumeInfo[];
      }
    | null
    | undefined;

  const pcStatusLines: string[] = [];
  if (telemetry) {
    pcStatusLines.push(
      `RAM livre: ${telemetry.ramFreeGb ?? '?'} / ${telemetry.ramTotalGb ?? '?'} GB (${telemetry.hardwareTier || 'green'}) · Disco principal livre: ${telemetry.diskFreeGb ?? '?'} GB`
    );
    if (Array.isArray(telemetry.drives) && telemetry.drives.length > 0) {
      pcStatusLines.push(
        `Discos detectados: ${telemetry.drives
          .map((d) => `${d.rootPath} (${d.freeGb}/${d.totalGb} GB livres)`)
          .join(' · ')}`
      );
    }
  } else {
    pcStatusLines.push('Agente Local offline neste instante — conecte o Agente v6.0 para ler RAM e unidades reais.');
  }

  let webSummary = '';
  const sources: Array<{ title: string; uri: string }> = [];

  try {
    const ai = getOptionalGeminiClient();
    const todayStr = new Date().toLocaleDateString('pt-BR');
    const briefingPrompt = `Monte um Briefing Diário objetivo para ${todayStr} em português brasileiro com exatamente estas 3 seções curtas e práticas (sem clichês robóticos):
1. Principais notícias do dia (Brasil, mundo e tecnologia/IA)
2. Investimentos e oportunidades de negócio reais em destaque
3. Nichos e formatos virais em ascensão (vídeo curto, apps e conteúdo)

NÃO invente dados de hardware; seja conciso e direto ao ponto.`;

    if (ai) {
      const resp = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: briefingPrompt,
        config: {
          tools: [{ googleSearch: {} }],
        },
      });
      webSummary = sanitizeCleanDeliverableText(resp.text || '');
      const groundMeta = resp.candidates?.[0]?.groundingMetadata as
        | { groundingChunks?: Array<{ web?: { title?: string; uri?: string } }> }
        | undefined;
      for (const ch of groundMeta?.groundingChunks || []) {
        if (ch.web?.uri) {
          sources.push({
            title: ch.web.title || ch.web.uri,
            uri: ch.web.uri,
          });
        }
      }
    } else {
      const bench = await resolveExternalBench({ domain: 'research_legal' });
      const openBriefing = await raceOpenModelsParallel({
        candidates: bench,
        systemInstruction: 'Você é o Jarvis resumindo um Briefing Diário conciso em pt-BR.',
        messages: [{ role: 'user', text: briefingPrompt }],
      });
      if (openBriefing?.text) {
        webSummary = sanitizeCleanDeliverableText(openBriefing.text);
      } else {
        webSummary =
          '1. Principais notícias: busca web em tempo real aguardando GEMINI_API_KEY (ou chave gratuita OpenRouter/Groq).\n2. Investimentos & oportunidades: foque em ativos de caixa líquido e micro-SaaS B2B enxutos.\n3. Nichos virais: tutoriais práticos de automação e bastidores reais seguem em alta.';
      }
    }
  } catch {
    webSummary =
      '1. Principais notícias: busca web temporariamente indisponível — confira sua chave/conexão.\n2. Investimentos & oportunidades: foque em ativos de caixa líquido e micro-SaaS B2B enxutos.\n3. Nichos virais: tutoriais práticos de automação e bastidores reais seguem em alta.';
  }

  const fullBriefing = `${webSummary}\n\n4. Status do PC, Discos & Agente:\n${pcStatusLines.join('\n')}`;
  return {
    ok: true,
    briefing: fullBriefing,
    sources: sources.slice(0, 6),
    copyBlocks: extractCopyableBlocksFromText(fullBriefing),
    generatedAt: new Date().toISOString(),
  };
}

app.get('/api/jarvis/briefing', async (_req, res) => {
  const payload = await buildDailyBriefingPayload(null);
  res.json(payload);
});

app.post('/api/jarvis/briefing', async (req, res) => {
  const body = (req.body || {}) as { systemTelemetry?: Record<string, unknown> | null };
  const payload = await buildDailyBriefingPayload(body.systemTelemetry ?? null);
  res.json(payload);
});

app.post('/api/jarvis/calibrate-idle', async (req, res) => {
  try {
    const body = (req.body || {}) as { domain?: string };
    const allowedDomains = new Set([
      'code_git',
      'blender_3d',
      'research_legal',
      'vision_screen',
      'studio_creative',
      'music_composition',
      'reverse_engineering',
      'quick_general',
    ]);
    const domain = allowedDomains.has(String(body.domain || ''))
      ? (body.domain as Parameters<typeof runIdleBenchmarkProbe>[0])
      : 'code_git';
    const probe = await runIdleBenchmarkProbe(domain);
    res.json({ ok: true, domain, probe });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro na calibragem ociosa.',
    });
  }
});

app.post('/api/jarvis/feedback', async (req, res) => {
  try {
    const body = req.body as {
      actionTitle?: string;
      decision?: 'executed' | 'denied' | 'failed';
      output?: string;
    };
    if (!body?.actionTitle || !body?.decision) {
      res.status(400).json({ error: 'Dados de retorno da ação incompletos.' });
      return;
    }

    const prompt =
      body.decision === 'denied'
        ? `O usuário NEGOU a execução da ação "${body.actionTitle}". Confirme em 1 frase curta e natural em português que nada foi alterado.`
        : body.decision === 'failed'
          ? `A ação "${body.actionTitle}" falhou com a mensagem: "${String(body.output || 'Erro desconhecido').slice(0, 1000)}". Explique de forma fluida e curta em português o que ocorreu.`
          : `A ação "${body.actionTitle}" foi AUTORIZADA e concluída. Resultado:\n${String(body.output || 'Concluído').slice(0, 3000)}\n\nResuma de forma natural e refinada em português.`;

    const deterministicFallback =
      body.decision === 'denied'
        ? `Confirmado — a ação "${body.actionTitle}" foi negada e nada foi alterado.`
        : body.decision === 'failed'
          ? `A ação "${body.actionTitle}" falhou: ${String(body.output || 'erro na execução').slice(0, 240)}`
          : `Ação "${body.actionTitle}" concluída.${body.output ? ` ${String(body.output).slice(0, 240)}` : ''}`;

    const ai = getOptionalGeminiClient();
    if (ai) {
      const response = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: prompt,
        config: {
          systemInstruction:
            'Você é o Jarvis respondendo em português brasileiro de forma fluida, natural e objetiva.',
        },
      });
      res.json({ reply: (response.text ?? deterministicFallback).trim() });
      return;
    }

    const bench = await resolveExternalBench({ domain: 'quick_general' });
    const openWinner = await raceOpenModelsParallel({
      candidates: bench,
      systemInstruction:
        'Você é o Jarvis respondendo em português brasileiro de forma fluida, natural e objetiva.',
      messages: [{ role: 'user', text: prompt }],
      timeoutMs: 5500,
    });
    res.json({ reply: (openWinner?.text || deterministicFallback).trim() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao resumir resultado.';
    if (isQuotaError(err)) {
      res.status(429).json({ error: 'Cota temporariamente excedida ao resumir a operação.' });
      return;
    }
    res.status(500).json({ error: message });
  }
});

app.post('/api/jarvis/vision-locate', async (req, res) => {
  try {
    const body = req.body as {
      screenshotBase64?: string;
      mimeType?: string;
      goal?: string;
      screenWidth?: number;
      screenHeight?: number;
      stepIndex?: number;
      maxSteps?: number;
      historyNote?: string;
    };
    if (!body?.screenshotBase64 || !body?.goal) {
      res.status(400).json({ error: 'Imagem da tela e objetivo são obrigatórios.' });
      return;
    }

    const ai = getOptionalGeminiClient();
    if (!ai) {
      res.json({
        found: false,
        missionCompleted: false,
        x: 0,
        y: 0,
        elementLabel: '',
        explanation: 'Configure GEMINI_API_KEY no servidor para usar visão multimodal de tela.',
      });
      return;
    }
    const width = Number(body.screenWidth) || 1920;
    const height = Number(body.screenHeight) || 1080;
    const stepHint =
      typeof body.stepIndex === 'number'
        ? ` Este é o passo ${body.stepIndex} de no máximo ${body.maxSteps || 5}. ${body.historyNote ? `Histórico anterior: ${body.historyNote.slice(0, 400)}.` : ''} Se o objetivo final já parecer alcançado na tela atual, defina missionCompleted: true e found: false.`
        : '';

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: body.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png',
              data: body.screenshotBase64,
            },
          },
          {
            text: `Analise esta captura de tela (${width}x${height} pixels). O usuário quer: "${body.goal.slice(0, 400)}". Identifique exatamente onde clicar em pixels absolutos (x, y) considerando a resolução ${width}x${height}.${stepHint}`,
          },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            found: { type: Type.BOOLEAN },
            missionCompleted: { type: Type.BOOLEAN },
            x: { type: Type.INTEGER },
            y: { type: Type.INTEGER },
            elementLabel: { type: Type.STRING },
            explanation: { type: Type.STRING },
          },
          required: ['found', 'x', 'y', 'elementLabel', 'explanation'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      found?: boolean;
      missionCompleted?: boolean;
      x?: number;
      y?: number;
      elementLabel?: string;
      explanation?: string;
    };

    res.json(parsed);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao analisar captura de tela.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/jarvis/mission/iterate', async (req, res) => {
  try {
    const body = req.body as {
      title?: string;
      goal?: string;
      missionType?: MissionType;
      workspaceFolder?: 'Jarvis_Workspace' | 'Projetos';
      targetFileName?: string;
      cycle?: number;
      maxCycles?: number;
      currentScript?: string;
      exitCode?: number;
      stdout?: string;
      stderr?: string;
      previewImageBase64?: string;
      skillsSummary?: string;
      cognitiveMode?: CognitiveMode;
      openRoutingPriority?: OpenRoutingPriority;
      preferredOpenFamily?: PreferredOpenFamily;
    };

    if (!body?.goal || !body?.currentScript) {
      res.status(400).json({ error: 'Dados da missão e script atual são obrigatórios.' });
      return;
    }

    const missionType: MissionType =
      body.missionType === 'code_workspace' ? 'code_workspace' : 'blender_3d';
    const workspaceFolder = body.workspaceFolder === 'Projetos' ? 'Projetos' : 'Jarvis_Workspace';
    const targetFileName = String(body.targetFileName || 'script.py');
    const cycle = Math.max(1, Number(body.cycle) || 1);
    const maxCycles = Math.min(5, Math.max(1, Number(body.maxCycles) || 3));
    const exitCode = Number(body.exitCode ?? 1);
    const cognitiveMode: CognitiveMode =
      body.cognitiveMode === 'rigorous' ||
      body.cognitiveMode === 'creative' ||
      body.cognitiveMode === 'multi_ai'
        ? body.cognitiveMode
        : 'balanced';
    const openRoutingPriority: OpenRoutingPriority =
      body.openRoutingPriority === 'gemini_first' || body.openRoutingPriority === 'auto_domain'
        ? body.openRoutingPriority
        : 'open_ceiling_first';
    const preferredOpenFamily: PreferredOpenFamily =
      body.preferredOpenFamily === 'kimi' ||
      body.preferredOpenFamily === 'qwen' ||
      body.preferredOpenFamily === 'deepseek' ||
      body.preferredOpenFamily === 'llama' ||
      body.preferredOpenFamily === 'gpt_oss'
        ? body.preferredOpenFamily
        : 'auto';

    // 1. Execucao bem-sucedida em Blender 3D com preview visual: passa pela inspecao multimodal antes de aprovar
    if (exitCode === 0 && missionType === 'blender_3d' && body.previewImageBase64) {
      const visual = await critiqueBlenderPreviewRender({
        goal: body.goal,
        previewImageBase64: body.previewImageBase64,
        currentScript: body.currentScript,
      });

      if (visual.passed) {
        const skillCandidate = await distillSkillFromMission({
          title: String(body.title || 'Modelo 3D Validado'),
          goal: body.goal,
          missionType,
          validatedScript: body.currentScript,
        });
        res.json({
          status: 'completed',
          passed: true,
          critique: `Aprovado visualmente (${visual.visualScore}/10): ${visual.issues}`,
          skillCandidate,
        });
        return;
      }

      if (cycle >= maxCycles) {
        res.json({
          status: 'failed',
          passed: false,
          critique: `Limite de ${maxCycles} ciclos atingido. Última crítica (${visual.visualScore}/10): ${visual.issues}`,
        });
        return;
      }

      const patched = await planOrFixMissionStep({
        title: String(body.title || 'Missão Blender'),
        goal: body.goal,
        missionType,
        workspaceFolder,
        targetFileName,
        cycle: cycle + 1,
        maxCycles,
        previousScript: body.currentScript,
        lastCritique: `${visual.issues} — Correção sugerida: ${visual.fixGuidance}`,
        lastStdout: body.stdout,
        skillsSummary: body.skillsSummary,
        cognitiveMode,
        openRoutingPriority,
        preferredOpenFamily,
      });

      res.json({
        status: 'self_correcting',
        passed: false,
        critique: `Ajuste visual (${visual.visualScore}/10): ${visual.issues}`,
        nextScript: patched.script,
        verifyCommand: patched.verifyCommand,
        providerLabel: patched.providerLabel,
      });
      return;
    }

    // 2. Execucao bem-sucedida em codigo (ou Blender sem preview PNG)
    if (exitCode === 0) {
      const skillCandidate = await distillSkillFromMission({
        title: String(body.title || 'Skill Validada'),
        goal: body.goal,
        missionType,
        validatedScript: body.currentScript,
      });
      res.json({
        status: 'completed',
        passed: true,
        critique: 'Execução validada com código de saída 0.',
        skillCandidate,
      });
      return;
    }

    // 3. Falha com codigo != 0
    if (cycle >= maxCycles) {
      res.json({
        status: 'failed',
        passed: false,
        critique: `Limite de ${maxCycles} ciclos atingido com erro de execução.`,
      });
      return;
    }

    const fixed = await planOrFixMissionStep({
      title: String(body.title || 'Correção Autônoma'),
      goal: body.goal,
      missionType,
      workspaceFolder,
      targetFileName,
      cycle: cycle + 1,
      maxCycles,
      previousScript: body.currentScript,
      lastStderr: body.stderr,
      lastStdout: body.stdout,
      skillsSummary: body.skillsSummary,
      cognitiveMode,
      openRoutingPriority,
      preferredOpenFamily,
    });

    res.json({
      status: 'self_correcting',
      passed: false,
      critique: fixed.summary,
      nextScript: fixed.script,
      verifyCommand: fixed.verifyCommand,
      providerLabel: fixed.providerLabel,
    });
  } catch (err: unknown) {
    if (err instanceof QuotaExhaustedBenchError || isQuotaError(err)) {
      res.status(429).json({
        quotaPaused: true,
        error:
          err instanceof Error
            ? err.message
            : 'Cota temporariamente atingida na bancada gratuita. Você pode retomar este ciclo quando desejar.',
      });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro interno no ciclo autônomo.',
    });
  }
});

async function startServer() {
  const server = http.createServer(app);
  registerLiveVoiceWs(server);

  if (process.env.NODE_ENV !== 'production') {
    const vitePromise = createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
        ws: { server, path: '/__vite_ws' },
      },
      appType: 'spa',
    });
    vitePromise.catch((err) => {
      console.error('Erro ao inicializar Vite dev middleware:', err);
    });
    app.use(async (req, res, next) => {
      try {
        const vite = await vitePromise;
        vite.middlewares(req, res, next);
      } catch (err) {
        next(err);
      }
    });
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  startEvolutionBackgroundTimer();
  startEvidenceIntegrityTimer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Jarvis Cognitive Hub v6 listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
