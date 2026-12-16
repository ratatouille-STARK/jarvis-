import { EventEmitter } from 'node:events';
import type {
  BackgroundJob,
  BackgroundJobKind,
  CopyableBlock,
  CrossReviewReport,
  GroundingSource,
  StudioDeliverable,
} from '../types/jarvis.ts';
import { persistBackgroundJobToFirestore } from './cloudSchedulerWorker.ts';

const jobStore = new Map<string, BackgroundJob>();
const jobAbortControllers = new Map<string, AbortController>();
const jobEmitter = new EventEmitter();
jobEmitter.setMaxListeners(50);

const MAX_JOBS_STORED = 40;

const ROBOTIC_PHRASE_PATTERNS: RegExp[] = [
  /^\s*(compreendo perfeitamente (a )?sua frustra[cç][aã]o|entendo perfeitamente sua frustra[cç][aã]o|pe[cç]o mil desculpas|pe[cç]o perd[aã]o|sinto muito por|estou empenhado em|farei o meu melhor para)[^.!?\n]*[.!?]?\s*/gim,
  /^\s*(aguarde um momento|estou processando|processando em segundo plano|iniciando execu[cç][aã]o)[^.!?\n]*[.!?]?\s*/gim,
];

export function sanitizeCleanDeliverableText(raw: string): string {
  let out = String(raw || '').trim();
  for (const rx of ROBOTIC_PHRASE_PATTERNS) {
    out = out.replace(rx, '');
  }
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

export function extractCopyableBlocksFromText(raw: string): CopyableBlock[] {
  const blocks: CopyableBlock[] = [];
  const text = String(raw || '');

  // Blocos explícitos [BLOCO COPIÁVEL: Rótulo] ... [/BLOCO COPIÁVEL]
  const taggedRx = /\[BLOCO COPI[ÁA]VEL(?:\s*:\s*([^\]]+))?\]([\s\S]*?)\[\/BLOCO COPI[ÁA]VEL\]/gi;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = taggedRx.exec(text)) !== null) {
    const content = match[2].trim();
    if (!content) continue;
    blocks.push({
      id: `blk_tag_${idx++}`,
      label: (match[1] || 'Bloco Copiável').trim().slice(0, 60),
      content,
    });
  }

  // Code fences grandes (>= 25 chars)
  const fenceRx = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  while ((match = fenceRx.exec(text)) !== null) {
    const content = match[2].trim();
    if (content.length < 24) continue;
    const lang = match[1]?.trim() || 'texto';
    blocks.push({
      id: `blk_code_${idx++}`,
      label: lang.toUpperCase() === 'TEXTO' ? 'Texto / Roteiro' : `Código (${lang})`,
      language: lang,
      content,
    });
  }

  return blocks.slice(0, 6);
}

function pruneOldJobs() {
  if (jobStore.size <= MAX_JOBS_STORED) return;
  const entries = Array.from(jobStore.values()).sort(
    (a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt)
  );
  const toRemove = entries.length - MAX_JOBS_STORED;
  for (let i = 0; i < toRemove; i++) {
    const id = entries[i].id;
    jobStore.delete(id);
    jobAbortControllers.delete(id);
  }
}

export function getBackgroundJob(jobId: string): BackgroundJob | null {
  return jobStore.get(jobId) || null;
}

export function listBackgroundJobs(): BackgroundJob[] {
  return Array.from(jobStore.values())
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, 20);
}

export function cancelBackgroundJob(jobId: string): BackgroundJob | null {
  const job = jobStore.get(jobId);
  if (!job) return null;
  const ctrl = jobAbortControllers.get(jobId);
  if (ctrl) {
    ctrl.abort();
    jobAbortControllers.delete(jobId);
  }
  if (job.status === 'queued' || job.status === 'running') {
    const updated: BackgroundJob = {
      ...job,
      status: 'cancelled',
      statusText: 'Cancelado pelo operador.',
      updatedAt: new Date().toISOString(),
    };
    jobStore.set(jobId, updated);
    jobEmitter.emit(jobId, updated);
    return updated;
  }
  return job;
}

export function subscribeBackgroundJob(
  jobId: string,
  listener: (job: BackgroundJob) => void
): () => void {
  jobEmitter.on(jobId, listener);
  return () => {
    jobEmitter.off(jobId, listener);
  };
}

export interface DispatchJobOutput {
  replyText: string;
  deliverable?: StudioDeliverable;
  providerLabel?: string;
  crossReview?: CrossReviewReport;
  sources?: GroundingSource[];
  copyBlocks?: CopyableBlock[];
}

export function dispatchBackgroundJob(params: {
  kind: BackgroundJobKind;
  title: string;
  ownerId?: string;
  initialStatusText?: string;
  runner: (ctx: {
    signal: AbortSignal;
    updateProgress: (progressPct: number, statusText: string) => void;
  }) => Promise<DispatchJobOutput>;
}): BackgroundJob {
  const id = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const now = new Date().toISOString();
  const job: BackgroundJob = {
    id,
    kind: params.kind,
    title: params.title.slice(0, 120),
    status: 'running',
    progressPct: 12,
    statusText: params.initialStatusText || 'Iniciado em segundo plano.',
    createdAt: now,
    updatedAt: now,
  };
  const ctrl = new AbortController();
  jobStore.set(id, job);
  jobAbortControllers.set(id, ctrl);
  pruneOldJobs();

  if (params.ownerId) {
    void persistBackgroundJobToFirestore({
      ownerId: params.ownerId,
      jobId: job.id,
      kind: job.kind,
      title: job.title,
      status: job.status,
      progressPct: job.progressPct,
      statusText: job.statusText,
    });
  }

  const emitUpdate = (patch: Partial<BackgroundJob>) => {
    const current = jobStore.get(id);
    if (!current || current.status === 'cancelled') return;
    const next: BackgroundJob = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    jobStore.set(id, next);
    jobEmitter.emit(id, next);
    if (params.ownerId) {
      void persistBackgroundJobToFirestore({
        ownerId: params.ownerId,
        jobId: next.id,
        kind: next.kind,
        title: next.title,
        status: next.status,
        progressPct: next.progressPct,
        statusText: next.statusText,
        resultReply: next.resultReply,
        providerLabel: next.providerLabel,
        error: next.error,
      });
    }
  };

  void (async () => {
    try {
      const output = await params.runner({
        signal: ctrl.signal,
        updateProgress: (pct, statusText) => {
          emitUpdate({
            progressPct: Math.max(5, Math.min(96, Math.round(pct))),
            statusText: statusText.slice(0, 160),
          });
        },
      });

      if (ctrl.signal.aborted) return;
      const cleanReply = sanitizeCleanDeliverableText(output.replyText);
      const copyBlocks =
        output.copyBlocks && output.copyBlocks.length > 0
          ? output.copyBlocks
          : extractCopyableBlocksFromText(cleanReply);

      emitUpdate({
        status: 'completed',
        progressPct: 100,
        statusText: 'Concluído com sucesso.',
        resultReply: cleanReply,
        deliverable: output.deliverable,
        providerLabel: output.providerLabel,
        crossReview: output.crossReview,
        sources: output.sources,
        copyBlocks,
      });
    } catch (err) {
      if (ctrl.signal.aborted) return;
      emitUpdate({
        status: 'failed',
        progressPct: 100,
        statusText: 'Execução interrompida.',
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      jobAbortControllers.delete(id);
    }
  })();

  return job;
}
