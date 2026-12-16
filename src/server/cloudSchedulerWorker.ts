import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { CloudWorkerStatus, CustomEvolutionSector } from '../types/jarvis.ts';
import {
  DEFAULT_EVOLUTION_SECTOR_SUGGESTIONS,
  getHuntThrottleIntervalMs,
  scanGitHubEvolutionSandbox,
  type SectorQuerySpec,
} from './evolutionRadar.ts';
import { routeCognitiveChat } from './cloudRouter.ts';

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

let cachedConfig: FirebaseAppletConfig | null = null;
let lastTickAtIso: string | undefined;
let lastTickErrorMsg: string | undefined;

function loadFirebaseAppletConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const raw = fs.readFileSync(cfgPath, 'utf8');
    const parsed = JSON.parse(raw) as FirebaseAppletConfig;
    cachedConfig = parsed;
    return parsed;
  } catch {
    return {};
  }
}

export function getAdminApp(): App | null {
  const cfg = loadFirebaseAppletConfig();
  const projectId = cfg.projectId || process.env.GOOGLE_CLOUD_PROJECT || '';
  if (!projectId || projectId === 'remixed-project-id') return null;
  try {
    return getApps().length ? getApp() : initializeApp({ projectId });
  } catch {
    return null;
  }
}

export function getAdminFirestore(): Firestore | null {
  const app = getAdminApp();
  if (!app) return null;
  const cfg = loadFirebaseAppletConfig();
  const dbId = cfg.firestoreDatabaseId;
  if (dbId && dbId !== '(default)' && dbId !== 'remixed-firestore-database-id') {
    return getFirestore(app, dbId);
  }
  return getFirestore(app);
}

export function getSchedulerSecret(): string {
  return String(
    process.env.CLOUD_SCHEDULER_SECRET || process.env.SCHEDULER_SECRET || ''
  ).trim();
}

export function isValidSchedulerSecretHeader(reqSecret: string | undefined): boolean {
  const configured = getSchedulerSecret();
  if (!configured || !reqSecret) return false;
  const a = Buffer.from(configured, 'utf8');
  const b = Buffer.from(reqSecret.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function verifyCallerFirebaseUid(authHeader: string | undefined): Promise<string | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice('Bearer '.length).trim();
  if (!idToken) return null;
  const app = getAdminApp();
  if (!app) return null;
  try {
    const decoded = await getAuth(app).verifyIdToken(idToken);
    return decoded.uid || null;
  } catch {
    return null;
  }
}

export function isIamPermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const code = typeof (err as { code?: unknown })?.code === 'number'
    ? (err as { code: number }).code
    : typeof (err as { code?: unknown })?.code === 'string'
      ? (err as { code: string }).code
      : '';
  return (
    code === 7 ||
    code === 'PERMISSION_DENIED' ||
    /PERMISSION_DENIED|Missing or insufficient permissions|Could not load the default credentials|Unable to detect a Project Id/i.test(
      msg
    )
  );
}

export async function getCloudWorkerStatus(targetUid?: string | null): Promise<CloudWorkerStatus> {
  const db = getAdminFirestore();
  const secretConfigured = Boolean(getSchedulerSecret());

  if (!db) {
    return {
      adminInitialized: false,
      firestoreReachable: false,
      iamGranted: false,
      schedulerSecretConfigured: secretConfigured,
      offlineAutomationReady: false,
      lastTickAt: lastTickAtIso,
      lastTickError: lastTickErrorMsg,
      diagnosticMessage:
        'Firebase Admin SDK não inicializado (verifique projectId em firebase-applet-config.json). Automação com aba fechada está INATIVA.',
    };
  }

  try {
    if (targetUid) {
      await db.collection('users').doc(targetUid).get();
    } else {
      await db.collection('users').limit(1).get();
    }

    const ready = secretConfigured;
    return {
      adminInitialized: true,
      firestoreReachable: true,
      iamGranted: true,
      schedulerSecretConfigured: secretConfigured,
      offlineAutomationReady: ready,
      lastTickAt: lastTickAtIso,
      lastTickError: lastTickErrorMsg,
      diagnosticMessage: ready
        ? 'Worker Cloud Scheduler + Firestore Admin prontos para execução com a aba fechada.'
        : 'Permissão Firestore no servidor OK, mas falta configurar CLOUD_SCHEDULER_SECRET no servidor e criar o job no Google Cloud Scheduler para disparar /api/jarvis/scheduler/tick com a aba fechada.',
    };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    const iamFail = isIamPermissionError(err);
    return {
      adminInitialized: true,
      firestoreReachable: !iamFail,
      iamGranted: !iamFail,
      schedulerSecretConfigured: secretConfigured,
      offlineAutomationReady: false,
      lastTickAt: lastTickAtIso,
      lastTickError: lastTickErrorMsg || errMsg,
      diagnosticMessage: iamFail
        ? 'Automação com aba fechada INATIVA: o servidor não tem permissão IAM (roles/datastore.user) para acessar o Firestore diretamente. Conceda roles/datastore.user à conta de serviço em execução e configure CLOUD_SCHEDULER_SECRET.'
        : `Erro ao validar Firestore no servidor: ${errMsg}`,
    };
  }
}

export async function persistBackgroundJobToFirestore(params: {
  ownerId: string;
  jobId: string;
  kind: string;
  title: string;
  status: string;
  progressPct: number;
  statusText: string;
  resultReply?: string;
  providerLabel?: string;
  error?: string;
}): Promise<void> {
  if (!params.ownerId) return;
  const db = getAdminFirestore();
  if (!db) return;
  try {
    const docRef = db
      .collection('users')
      .doc(params.ownerId)
      .collection('backgroundJobs')
      .doc(params.jobId);
    const snap = await docRef.get();
    const now = Timestamp.now();
    const baseData: Record<string, unknown> = {
      ownerId: params.ownerId,
      jobId: params.jobId.slice(0, 100),
      kind: params.kind,
      title: params.title.slice(0, 140),
      status: params.status,
      progressPct: Math.max(0, Math.min(100, Math.round(params.progressPct))),
      statusText: params.statusText.slice(0, 200),
      updatedAt: now,
    };
    if (params.resultReply) {
      baseData.resultReply = params.resultReply.slice(0, 24000);
    }
    if (params.providerLabel) {
      baseData.providerLabel = params.providerLabel.slice(0, 120);
    }
    if (params.error) {
      baseData.error = params.error.slice(0, 500);
    }
    if (!snap.exists) {
      baseData.createdAt = now;
      await docRef.set(baseData);
    } else {
      await docRef.update(baseData);
    }
  } catch (err) {
    lastTickErrorMsg = err instanceof Error ? err.message : String(err);
  }
}

export interface SchedulerTickSummary {
  ok: boolean;
  ranAt: string;
  processedUsers: number;
  tasksExecuted: number;
  evolutionProposalsCreated: number;
  sectorProposalsCreated: number;
  errors: string[];
}

export async function runCloudSchedulerTick(params?: {
  onlyUid?: string;
  forceEvolution?: boolean;
}): Promise<SchedulerTickSummary> {
  const db = getAdminFirestore();
  const ranAt = new Date().toISOString();
  lastTickAtIso = ranAt;

  if (!db) {
    const msg = 'Firebase Admin SDK indisponível para executar ciclo Cloud Scheduler.';
    lastTickErrorMsg = msg;
    throw new Error(msg);
  }

  const summary: SchedulerTickSummary = {
    ok: true,
    ranAt,
    processedUsers: 0,
    tasksExecuted: 0,
    evolutionProposalsCreated: 0,
    sectorProposalsCreated: 0,
    errors: [],
  };

  try {
    const userDocs = params?.onlyUid
      ? [await db.collection('users').doc(params.onlyUid).get()].filter((d) => d.exists)
      : (await db.collection('users').limit(25).get()).docs;

    for (const userSnap of userDocs) {
      const uid = userSnap.id;
      const profile = userSnap.data() || {};
      summary.processedUsers++;

      // 1. Executar tarefas agendadas vencidas no Firestore (/users/{uid}/scheduledTasks)
      const nowMs = Date.now();
      const tasksSnap = await db
        .collection('users')
        .doc(uid)
        .collection('scheduledTasks')
        .where('enabled', '==', true)
        .limit(12)
        .get();

      for (const taskDoc of tasksSnap.docs) {
        const task = taskDoc.data();
        const nextRunMs = Date.parse(String(task.nextRunAtIso || ''));
        if (Number.isFinite(nextRunMs) && nextRunMs > nowMs && !params?.forceEvolution) {
          continue;
        }

        const intervalMin = Math.max(15, Math.min(10080, Number(task.intervalMinutes || 240)));
        const nextIso = new Date(nowMs + intervalMin * 60_000).toISOString();

        try {
          await taskDoc.ref.update({ status: 'running', updatedAt: Timestamp.now() });
          let resultSummary = '';

          if (task.taskType === 'evolution_scan') {
            const scanOut = await runEvolutionForUser(db, uid, true);
            resultSummary = `Radar multi-setor: ${scanOut.proposalsCreated} proposta(s) de ferramenta e ${scanOut.sectorsCreated} novo(s) setor(es).`;
            summary.evolutionProposalsCreated += scanOut.proposalsCreated;
            summary.sectorProposalsCreated += scanOut.sectorsCreated;
          } else {
            const routed = await routeCognitiveChat({
              messages: [
                {
                  role: 'user',
                  text: `[TAREFA AGENDADA: ${String(task.title || '')}]\n${String(task.promptOrQuery || '')}`,
                },
              ],
              systemInstruction:
                'Você é o Jarvis executando uma tarefa periódica agendada em segundo plano. Responda em português brasileiro claro e objetivo, com dados verificáveis.',
              tools: [],
              cognitiveMode: task.taskType === 'research' ? 'rigorous' : 'balanced',
            });
            resultSummary = routed.replyText.slice(0, 1950);
          }

          await taskDoc.ref.update({
            status: 'completed',
            lastRunAtIso: ranAt,
            nextRunAtIso: nextIso,
            lastResultSummary: resultSummary || 'Concluído.',
            lastError: '',
            updatedAt: Timestamp.now(),
          });
          summary.tasksExecuted++;
        } catch (taskErr) {
          const msg = taskErr instanceof Error ? taskErr.message : String(taskErr);
          summary.errors.push(`Task ${taskDoc.id}: ${msg}`);
          await taskDoc.ref.update({
            status: 'error',
            lastRunAtIso: ranAt,
            nextRunAtIso: nextIso,
            lastError: msg.slice(0, 480),
            updatedAt: Timestamp.now(),
          });
        }
      }

      // 2. Caça de evoluções multi-setor automática se autoEvolutionEnabled e janela vencida
      if (profile.autoEvolutionEnabled !== false) {
        const throttle = getHuntThrottleIntervalMs(
          undefined,
          profile.huntThrottleLevel,
          profile.huntPausedUntilIso
        );
        if (throttle.active || params?.forceEvolution) {
          const evoOut = await runEvolutionForUser(
            db,
            uid,
            Boolean(params?.forceEvolution),
            throttle.intervalMs
          );
          summary.evolutionProposalsCreated += evoOut.proposalsCreated;
          summary.sectorProposalsCreated += evoOut.sectorsCreated;
        }
      }
    }

    lastTickErrorMsg = summary.errors.length > 0 ? summary.errors.join(' | ') : undefined;
    return summary;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    lastTickErrorMsg = msg;
    throw err;
  }
}

async function runEvolutionForUser(
  db: Firestore,
  uid: string,
  force: boolean,
  minIntervalMs = 4 * 60 * 60 * 1000
): Promise<{ proposalsCreated: number; sectorsCreated: number }> {
  const userRef = db.collection('users').doc(uid);
  const existingEvosSnap = await userRef.collection('evolutionProposals').limit(80).get();
  const existingRepos = existingEvosSnap.docs.map((d) =>
    String(d.data().repoFullName || '').toLowerCase()
  );

  // Checa janela temporal do último scan gravado no Firestore
  if (!force && existingEvosSnap.docs.length > 0) {
    const latestMs = existingEvosSnap.docs.reduce((max, d) => {
      const ts = d.data().createdAt;
      const ms = ts && typeof ts.toMillis === 'function' ? ts.toMillis() : 0;
      return Math.max(max, ms);
    }, 0);
    if (latestMs > 0 && Date.now() - latestMs < minIntervalMs) {
      return { proposalsCreated: 0, sectorsCreated: 0 };
    }
  }

  // Carrega setores customizados aprovados + já existentes
  const sectorsSnap = await userRef.collection('evolutionSectors').limit(30).get();
  const existingSectorKeys = new Set<string>();
  const approvedCustomSectors: SectorQuerySpec[] = [];

  for (const sDoc of sectorsSnap.docs) {
    const s = sDoc.data() as CustomEvolutionSector;
    if (s.sectorKey) existingSectorKeys.add(s.sectorKey);
    if (s.status === 'approved' && Array.isArray(s.queries) && s.queries.length > 0) {
      approvedCustomSectors.push({
        sector: s.sectorKey,
        sectorLabel: s.sectorLabel,
        queries: s.queries,
        improvementNote: s.improvementNote,
      });
    }
  }

  const scanRes = await scanGitHubEvolutionSandbox({
    existingRepos,
    extraSectors: approvedCustomSectors,
    force,
  });

  let proposalsCreated = 0;
  for (const draft of scanRes.proposals.slice(0, 4)) {
    const propId = `evo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const now = Timestamp.now();
    await userRef.collection('evolutionProposals').doc(propId).set({
      ownerId: uid,
      repoFullName: draft.repoFullName.slice(0, 160),
      repoUrl: draft.repoUrl.slice(0, 400),
      title: draft.title.slice(0, 140),
      category: draft.category,
      ...(draft.sector ? { sector: String(draft.sector).slice(0, 80) } : {}),
      stars: draft.stars,
      license: draft.license.slice(0, 60),
      ramEstimateMb: draft.ramEstimateMb,
      compatibility8Gb: draft.compatibility8Gb,
      whatItDoes: draft.whatItDoes.slice(0, 500),
      howItImprovesJarvis: draft.howItImprovesJarvis.slice(0, 500),
      realRisks: draft.realRisks.slice(0, 500),
      installMethod: draft.installMethod,
      ...(draft.suggestedEndpointOrCmd
        ? { suggestedEndpointOrCmd: draft.suggestedEndpointOrCmd.slice(0, 300) }
        : {}),
      ...(draft.suggestedArgs ? { suggestedArgs: draft.suggestedArgs.slice(0, 12) } : {}),
      status: 'pending',
      ...(draft.crossReviewNote ? { crossReviewNote: draft.crossReviewNote.slice(0, 400) } : {}),
      createdAt: now,
      updatedAt: now,
    });
    proposalsCreated++;
  }

  // Propõe 1 novo setor inteiro sugerido pelo Jarvis por ciclo caso ainda não exista
  let sectorsCreated = 0;
  const nextSuggestion = DEFAULT_EVOLUTION_SECTOR_SUGGESTIONS.find(
    (s) => !existingSectorKeys.has(s.sectorKey)
  );
  if (nextSuggestion) {
    const sectorId = `sec_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = Timestamp.now();
    await userRef.collection('evolutionSectors').doc(sectorId).set({
      ownerId: uid,
      sectorKey: nextSuggestion.sectorKey,
      sectorLabel: nextSuggestion.sectorLabel,
      queries: nextSuggestion.queries,
      improvementNote: nextSuggestion.improvementNote,
      status: 'pending',
      proposedBy: 'jarvis_radar',
      createdAt: now,
      updatedAt: now,
    });
    sectorsCreated++;
  }

  return { proposalsCreated, sectorsCreated };
}
