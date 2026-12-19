import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  ADAPTER_BY_ID,
  ALL_RESEARCH_ADAPTERS,
  fetchGitHubReadmeText,
  type AdapterQueryOutcome,
} from './researchAdapters.ts';
import {
  buildComparisonMatrix,
  deduplicateItems,
  detectContradictions,
  diffResearchReports,
  evaluateItemQuality,
  expandBilingualQueries,
  identifyResearchGaps,
} from './researchQualityEngine.ts';
import { evidenceEngine } from './evidenceEngine.ts';
import type {
  AdapterCoverageReport,
  EvaluatedResearchItem,
  EvidenceEventStatus,
  OpenPendingItem,
  ResearchAdapterId,
  ResearchItemNormalized,
  UniversalResearchReportV3,
} from '../types/jarvisV3.ts';

const STATE_DIR = path.resolve(process.cwd(), '.jarvis-state');
const REPORTS_PATH = path.join(STATE_DIR, 'research_reports.jsonl');
const MAX_STORED_REPORTS = 80;

const reportsById = new Map<string, UniversalResearchReportV3>();
let writeChain: Promise<void> = Promise.resolve();
let loadedFromDisk = false;

function ensureStateDir(): boolean {
  try {
    if (!fs.existsSync(STATE_DIR)) {
      fs.mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
    }
    try {
      fs.chmodSync(STATE_DIR, 0o700);
    } catch {
      // ignore chmod failures on restricted filesystems
    }
    return true;
  } catch {
    return false;
  }
}

function loadReportsFromDisk(): void {
  if (loadedFromDisk) return;
  loadedFromDisk = true;
  if (!fs.existsSync(REPORTS_PATH)) return;
  try {
    const lines = fs.readFileSync(REPORTS_PATH, 'utf8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const rec = JSON.parse(trimmed) as UniversalResearchReportV3;
        if (rec && typeof rec.id === 'string' && rec.objective) {
          reportsById.set(rec.id, rec);
        }
      } catch {
        // skip corrupted line safely
      }
    }
  } catch {
    // non-fatal
  }
}

function persistReportToDisk(report: UniversalResearchReportV3): Promise<void> {
  writeChain = writeChain
    .then(async () => {
      if (!ensureStateDir()) return;
      const line = `${JSON.stringify(report)}\n`;
      if (!fs.existsSync(REPORTS_PATH)) {
        fs.writeFileSync(REPORTS_PATH, line, { encoding: 'utf8', mode: 0o600 });
      } else {
        fs.appendFileSync(REPORTS_PATH, line, { encoding: 'utf8', mode: 0o600 });
      }
      try {
        fs.chmodSync(REPORTS_PATH, 0o600);
      } catch {
        // ignore chmod failures
      }
    })
    .catch(() => {
      // never crash request flow on disk write error
    });
  return writeChain;
}

function pruneMemoryCache(): void {
  if (reportsById.size <= MAX_STORED_REPORTS) return;
  const entries = Array.from(reportsById.values()).sort(
    (a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)
  );
  reportsById.clear();
  for (const r of entries.slice(0, MAX_STORED_REPORTS)) {
    reportsById.set(r.id, r);
  }
}

export function getOpenPendingItems(): OpenPendingItem[] {
  return [
    {
      id: 'pend_p2_firestore_rules_deploy',
      originPhase: 'Fase 2',
      severity: 'high',
      title: 'Publicação pendente das regras do Firestore (firestore.rules)',
      status: 'pending',
      details:
        'As regras locais passaram no ESLint com 0 erros, mas o deploy remoto via DeployRules / deploy_firebase retornou "GraphQL errors: The caller does not have permission".',
      requiredAction:
        'O proprietário do projeto Firebase precisa publicar firestore.rules manualmente no console/CLI com permissão adequada.',
    },
    {
      id: 'pend_p2_real_firestore_outage',
      originPhase: 'Fase 2',
      severity: 'medium',
      title: 'Teste de indisponibilidade real do Firestore pendente',
      status: 'pending',
      details:
        'O Teste G da Fase 2 validou recuperação e fila offline por simulação controlada, ainda sem queda real do serviço Firestore.',
      requiredAction:
        'Executar validação real em janela de indisponibilidade controlada após publicação das regras.',
    },
    {
      id: 'pend_p2_independent_verifier',
      originPhase: 'Fase 2',
      severity: 'low',
      title: 'Verificador criptográfico independente recomendado',
      status: 'pending',
      details:
        'Atualmente a verificação de cadeia SHA-256 e assinaturas Ed25519 roda dentro de EvidenceEngine; um verificador desacoplado eleva a auditabilidade externa.',
      requiredAction:
        'Criar script/módulo independente que valide backups assinados sem compartilhar internals de EvidenceEngine.',
    },
    {
      id: 'pend_p2_concurrent_evidence_stress',
      originPhase: 'Fase 2',
      severity: 'medium',
      title: 'Teste de estresse de escrita concorrente no Evidence Engine',
      status: 'pending',
      details:
        'Pendente comprovação empírica sob chamadas simultâneas (seq único, cadeia íntegra, assinaturas Ed25519 e persistência consistente).',
      requiredAction:
        'Executar bateria concorrente (coberta parcialmente no Teste K da Fase 3) e monitorar integridade periódica.',
    },
  ];
}

function mapAdapterStatusToEvidenceStatus(status: AdapterCoverageReport['status']): EvidenceEventStatus {
  if (status === 'ok') return 'SUCCESS';
  if (status === 'rate_limited') return 'BLOCKED';
  if (status === 'auth_required') return 'AUTH_REQUIRED';
  if (status === 'skipped') return 'PARTIAL';
  return 'ERROR';
}

function queriesForAdapter(
  adapterId: ResearchAdapterId,
  perAdapter: ReturnType<typeof expandBilingualQueries>['perAdapter']
): string[] {
  return perAdapter[adapterId] || [];
}

function buildResearchMarkdown(report: Omit<UniversalResearchReportV3, 'reportMarkdown'>): string {
  const lines: string[] = [];
  lines.push(`# JARVIS RESEARCH REPORT — V3.0`);
  lines.push(`- **ID**: \`${report.id}\``);
  lines.push(`- **Objetivo**: ${report.objective}`);
  lines.push(`- **Status**: **${report.status.toUpperCase()}** · Duração: ${report.durationMs} ms`);
  lines.push(`- **Consultas PT**: ${report.queriesPt.join(' | ') || 'nenhuma'}`);
  lines.push(`- **Consultas EN**: ${report.queriesEn.join(' | ') || 'nenhuma'}`);
  if (report.prunedRedundantQueries.length > 0) {
    lines.push(`- **Consultas redundantes podadas**: ${report.prunedRedundantQueries.length}`);
  }
  lines.push('');
  lines.push(`## Cobertura por Plataforma`);
  lines.push(`| Adaptador | Status | Páginas | Itens | HTTP | Cache | Retries | Latência |`);
  lines.push(`| --- | --- | ---: | ---: | --- | ---: | ---: | ---: |`);
  for (const r of report.adapterReports) {
    lines.push(
      `| ${r.label}${r.usedAsFallback ? ' (fallback)' : ''} | ${r.status} | ${r.pagesFetched} | ${r.itemsReturned} | ${r.httpStatuses.join(',') || '-'} | ${r.cacheHits} | ${r.retries} | ${r.latencyMs}ms |`
    );
  }
  lines.push('');
  lines.push(
    `**Totais**: bruto reportado = ${report.totalRawReturned ?? 'não informado'} · consolidado antes dedup = ${report.totalConsolidatedBeforeDedup} · únicos após dedup = ${report.totalUniqueAfterDedup} · duplicatas mescladas = ${report.duplicatesMergedCount} · READMEs lidos = ${report.readmeAnalyzedCount}.`
  );
  lines.push('');

  if (report.fallbacksTriggered.length > 0) {
    lines.push(`## Fallbacks Automáticos Acionados`);
    for (const fb of report.fallbacksTriggered) {
      lines.push(
        `- **${fb.failedAdapter}** (${fb.errorCode}): ${fb.reason} → coberto por: ${fb.fallbackAdapters.join(', ') || 'nenhum disponível'}.`
      );
    }
    lines.push('');
  }

  lines.push(`## Principais Candidatos Avaliados (Top ${Math.min(10, report.items.length)})`);
  for (const item of report.items.slice(0, 10)) {
    lines.push(
      `### ${item.name} — \`${item.quality.tier}\` (score ${item.quality.compositeScore}/100)`
    );
    lines.push(`- **Link**: ${item.url} · **Fontes**: ${item.sourceAdapters.join(', ')}`);
    lines.push(`- **Fatos provados**: ${item.quality.provenFacts.join(' ')}`);
    if (item.quality.projectClaims.length > 0) {
      lines.push(`- **Alegações do projeto**: ${item.quality.projectClaims.join(' ')}`);
    }
    if (item.quality.jarvisInferences.length > 0) {
      lines.push(`- **Inferências do Jarvis**: ${item.quality.jarvisInferences.join(' ')}`);
    }
    if (item.quality.risks.length > 0) {
      lines.push(`- **Riscos**: ${item.quality.risks.join(' ')}`);
    }
    lines.push(`- **Nota**: ${item.quality.recommendationNote}`);
    lines.push('');
  }

  if (report.comparisonMatrix.length > 0) {
    lines.push(`## Matriz Comparativa`);
    lines.push(`| Projeto | Fontes | Classe | Score | Manutenção | Doc | Compat. 8GB | Licença |`);
    lines.push(`| --- | --- | --- | ---: | --- | --- | --- | --- |`);
    for (const row of report.comparisonMatrix) {
      lines.push(
        `| ${row.name} | ${row.sources} | ${row.tier} | ${row.compositeScore} | ${row.maintenance} | ${row.documentation} | ${row.compatibility} | ${row.license} |`
      );
    }
    lines.push('');
  }

  if (report.contradictions.length > 0) {
    lines.push(`## Contradições Detectadas`);
    for (const c of report.contradictions) {
      lines.push(`- **${c.itemName}** (${c.topic}): ${c.description}`);
    }
    lines.push('');
  }

  if (report.gaps.length > 0) {
    lines.push(`## Lacunas Identificadas`);
    for (const g of report.gaps) {
      lines.push(`- **${g.area}**: ${g.reason} *(Próximo passo: ${g.suggestedFollowUp})*`);
    }
    lines.push('');
  }

  if (report.limitations.length > 0) {
    lines.push(`## Limitações Reais`);
    for (const lim of report.limitations) lines.push(`- ${lim}`);
    lines.push('');
  }

  if (report.stepsNotExecuted.length > 0) {
    lines.push(`## Etapas Não Executadas`);
    for (const step of report.stepsNotExecuted) lines.push(`- ${step}`);
    lines.push('');
  }

  lines.push(`## Evidências Criptográficas`);
  lines.push(`- **Eventos assinados no Evidence Engine**: ${report.evidenceEventIds.join(', ') || 'nenhum'}`);
  return lines.join('\n');
}

function finalizeReportObject(params: {
  id: string;
  objective: string;
  startedAt: string;
  t0: number;
  queriesPt: string[];
  queriesEn: string[];
  prunedRedundantQueries: string[];
  adapterReports: AdapterCoverageReport[];
  rawItems: ResearchItemNormalized[];
  webSources: Array<{ title: string; uri: string }>;
  maxReadmeInspect: number;
  evidenceEventIds: string[];
  compareWithReport?: UniversalResearchReportV3;
  extraLimitations?: string[];
  extraStepsNotExecuted?: string[];
}): Promise<UniversalResearchReportV3> {
  return (async () => {
    const { unique, duplicatesMerged } = deduplicateItems(params.rawItems);

    // Inspect real GitHub READMEs for top unique GitHub candidates
    let readmeAnalyzedCount = 0;
    const ghCandidates = unique
      .filter((i) => i.primaryAdapter === 'github' && i.fullName && !i.readmeAnalyzed)
      .sort((a, b) => (b.stars ?? 0) - (a.stars ?? 0))
      .slice(0, Math.max(0, Math.min(6, params.maxReadmeInspect)));

    await Promise.all(
      ghCandidates.map(async (cand) => {
        if (!cand.fullName) return;
        const readme = await fetchGitHubReadmeText(cand.fullName);
        if (readme.ok && readme.excerpt) {
          cand.readmeAnalyzed = true;
          cand.readmeExcerpt = readme.excerpt;
          readmeAnalyzedCount++;
        }
      })
    );

    const evaluated: EvaluatedResearchItem[] = unique
      .map((item) => ({
        ...item,
        quality: evaluateItemQuality(item, params.objective),
      }))
      .sort((a, b) => {
        if (a.quality.isStale !== b.quality.isStale) return a.quality.isStale ? 1 : -1;
        return b.quality.compositeScore - a.quality.compositeScore;
      });

    const totalRawReportedValues = params.adapterReports
      .map((r) => r.totalReported)
      .filter((v): v is number => typeof v === 'number');
    const totalRawReturned =
      totalRawReportedValues.length > 0 ? totalRawReportedValues.reduce((s, v) => s + v, 0) : null;

    const okAdapters = params.adapterReports.filter((r) => r.status === 'ok').map((r) => r.adapterId);
    const failedAdapters = params.adapterReports.filter(
      (r) => r.status === 'rate_limited' || r.status === 'error' || r.status === 'auth_required' || r.status === 'unavailable'
    );

    const fallbacksTriggered: UniversalResearchReportV3['fallbacksTriggered'] = failedAdapters.map((f) => ({
      failedAdapter: f.adapterId,
      errorCode: f.httpStatuses.length > 0 ? `HTTP ${f.httpStatuses.join(',')}` : f.status.toUpperCase(),
      reason: f.errors[0] || f.limitations[0] || `Status ${f.status}`,
      fallbackAdapters: okAdapters.filter((id) => id !== f.adapterId),
    }));

    const contradictions = detectContradictions(evaluated);
    const gaps = identifyResearchGaps(params.adapterReports, evaluated);
    const comparisonMatrix = buildComparisonMatrix(evaluated);

    const limitationsSet = new Set<string>(params.extraLimitations || []);
    for (const r of params.adapterReports) {
      for (const l of r.limitations) limitationsSet.add(`[${r.label}] ${l}`);
    }

    const stepsNotExecutedSet = new Set<string>([
      'Nenhum código externo foi baixado, executado ou instalado.',
      'Nenhuma permissão ou token foi alterado.',
      ...(params.extraStepsNotExecuted || []),
    ]);
    if (!process.env.GITHUB_TOKEN && !process.env.GITHUB_MODELS_TOKEN) {
      stepsNotExecutedSet.add('Pesquisa profunda de código (/search/code) no GitHub não executada (requer GITHUB_TOKEN).');
    }
    const skippedAdapterIds = params.adapterReports.filter((r) => r.status === 'skipped').map((r) => r.adapterId);
    if (skippedAdapterIds.length > 0) {
      stepsNotExecutedSet.add(`Adaptadores ignorados nesta execução: ${skippedAdapterIds.join(', ')}.`);
    }

    const overallStatus: UniversalResearchReportV3['status'] =
      okAdapters.length === 0
        ? 'blocked'
        : failedAdapters.length > 0
          ? 'partial'
          : 'completed';

    const completedAt = new Date().toISOString();
    const durationMs = Math.max(0, Date.now() - params.t0);

    const baseReport: Omit<UniversalResearchReportV3, 'reportMarkdown'> = {
      id: params.id,
      schemaVersion: '3.0',
      objective: params.objective,
      status: overallStatus,
      startedAt: params.startedAt,
      completedAt,
      durationMs,
      queriesPt: params.queriesPt,
      queriesEn: params.queriesEn,
      prunedRedundantQueries: params.prunedRedundantQueries,
      adapterReports: params.adapterReports,
      fallbacksTriggered,
      totalRawReturned,
      totalConsolidatedBeforeDedup: params.rawItems.length,
      totalUniqueAfterDedup: evaluated.length,
      duplicatesMergedCount: duplicatesMerged,
      readmeAnalyzedCount: unique.filter((i) => i.readmeAnalyzed).length,
      items: evaluated,
      comparisonMatrix,
      contradictions,
      gaps,
      webSources: params.webSources,
      limitations: Array.from(limitationsSet),
      stepsNotExecuted: Array.from(stepsNotExecutedSet),
      evidenceEventIds: params.evidenceEventIds,
    };

    if (params.compareWithReport) {
      baseReport.diffFromPrevious = diffResearchReports(
        params.compareWithReport,
        { ...baseReport, reportMarkdown: '' }
      );
    }

    const fullReport: UniversalResearchReportV3 = {
      ...baseReport,
      reportMarkdown: buildResearchMarkdown(baseReport),
    };

    return fullReport;
  })();
}

export async function probeAllResearchAdapters(): Promise<{
  checkedAt: string;
  adapters: AdapterCoverageReport[];
  evidenceEventId: string;
}> {
  const t0 = Date.now();
  const checkedAt = new Date().toISOString();
  const adapters = await Promise.all(ALL_RESEARCH_ADAPTERS.map((a) => a.probe()));
  const okCount = adapters.filter((a) => a.status === 'ok').length;

  const ev = evidenceEngine.appendEvent({
    id: `ev_res_probe_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    ownerId: '__system__',
    taskId: `probe_adapters_${Date.now()}`,
    source: 'diagnostics',
    toolName: 'universal_research_adapters',
    operation: 'probe_all_7_adapters',
    params: { adapterIds: adapters.map((a) => a.adapterId) },
    startedAt: checkedAt,
    completedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    status: okCount === adapters.length ? 'SUCCESS' : okCount > 0 ? 'PARTIAL' : 'BLOCKED',
    resultSummary: `Sonda real de ${adapters.length} adaptadores: ${okCount} OK, ${adapters.length - okCount} com restrição/falha.`,
    externalRefs: [],
  });

  return { checkedAt, adapters, evidenceEventId: ev.event.id };
}

export interface RunUniversalResearchParams {
  objective: string;
  adapters?: ResearchAdapterId[];
  maxPages?: number;
  maxReadmeInspect?: number;
  compareWithReportId?: string;
  bypassCache?: boolean;
  simulateAdapterFailure?: Partial<Record<ResearchAdapterId, number>>;
  ownerId?: string;
}

export async function runUniversalResearch(
  params: RunUniversalResearchParams
): Promise<UniversalResearchReportV3> {
  loadReportsFromDisk();
  const objective = String(params.objective || '').trim();
  if (!objective) {
    throw new Error('Objetivo de pesquisa obrigatório.');
  }

  const t0 = Date.now();
  const startedAt = new Date().toISOString();
  const reportId = `ures_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const ownerId = (params.ownerId || '__system__').trim() || '__system__';
  const maxPages = Math.max(1, Math.min(2, params.maxPages ?? 1));
  const maxReadmeInspect = Math.max(0, Math.min(6, params.maxReadmeInspect ?? 4));

  const expanded = expandBilingualQueries(objective);
  const selectedIds: ResearchAdapterId[] =
    Array.isArray(params.adapters) && params.adapters.length > 0
      ? params.adapters.filter((id): id is ResearchAdapterId => ADAPTER_BY_ID.has(id))
      : ALL_RESEARCH_ADAPTERS.map((a) => a.id);

  const selectedAdapters = selectedIds
    .map((id) => ADAPTER_BY_ID.get(id))
    .filter((a): a is NonNullable<typeof a> => Boolean(a));

  const evidenceEventIds: string[] = [];

  const outcomes: AdapterQueryOutcome[] = await Promise.all(
    selectedAdapters.map(async (adapter) => {
      const qs = queriesForAdapter(adapter.id, expanded.perAdapter);
      const simStatus = params.simulateAdapterFailure?.[adapter.id];
      const out = await adapter.run({
        queries: qs,
        maxPages,
        perPage: 6,
        bypassCache: params.bypassCache,
        simulateFailureStatus: simStatus,
      });

      const ev = evidenceEngine.appendEvent({
        ownerId,
        taskId: reportId,
        source: 'research',
        toolName: `adapter_${adapter.id}`,
        operation: 'search_platform',
        params: {
          objective: objective.slice(0, 180),
          queries: qs,
          maxPages,
          simulatedFailure: simStatus ?? null,
        },
        durationMs: out.report.latencyMs,
        status: mapAdapterStatusToEvidenceStatus(out.report.status),
        resultSummary: `${adapter.label}: status=${out.report.status}, itens=${out.report.itemsReturned}, páginas=${out.report.pagesFetched}, http=[${out.report.httpStatuses.join(',')}].`,
        externalRefs: out.items.slice(0, 5).map((i) => i.url),
        errorMessage: out.report.errors[0],
      });
      evidenceEventIds.push(ev.event.id);
      return out;
    })
  );

  const adapterReports = outcomes.map((o) => o.report);
  const rawItems = outcomes.flatMap((o) => o.items);
  const webSources = outcomes.flatMap((o) => o.webSources || []);
  const compareWithReport = params.compareWithReportId
    ? reportsById.get(params.compareWithReportId)
    : undefined;

  const fullReport = await finalizeReportObject({
    id: reportId,
    objective,
    startedAt,
    t0,
    queriesPt: expanded.queriesPt,
    queriesEn: expanded.queriesEn,
    prunedRedundantQueries: expanded.prunedRedundant,
    adapterReports,
    rawItems,
    webSources,
    maxReadmeInspect,
    evidenceEventIds,
    compareWithReport,
  });

  // Summary event linking all adapter runs
  const summaryEv = evidenceEngine.appendEvent({
    ownerId,
    taskId: reportId,
    source: 'research',
    toolName: 'universal_research_orchestrator',
    operation: 'consolidate_report',
    params: {
      objective: objective.slice(0, 180),
      adaptersSelected: selectedIds,
      maxPages,
      maxReadmeInspect,
    },
    startedAt,
    completedAt: fullReport.completedAt,
    durationMs: fullReport.durationMs,
    status:
      fullReport.status === 'completed'
        ? 'SUCCESS'
        : fullReport.status === 'partial'
          ? 'PARTIAL'
          : 'BLOCKED',
    resultSummary: `Relatório ${fullReport.id}: ${fullReport.totalUniqueAfterDedup} itens únicos (${fullReport.duplicatesMergedCount} mesclados), ${fullReport.readmeAnalyzedCount} READMEs lidos, ${fullReport.fallbacksTriggered.length} fallback(s).`,
    externalRefs: fullReport.items.slice(0, 8).map((i) => i.url),
  });
  fullReport.evidenceEventIds.push(summaryEv.event.id);

  reportsById.set(fullReport.id, fullReport);
  pruneMemoryCache();
  await persistReportToDisk(fullReport);
  return fullReport;
}

export async function saveInterruptedResearchStub(params: {
  id?: string;
  objective: string;
  completedAdapters?: AdapterCoverageReport[];
  failedAdapters?: AdapterCoverageReport[];
  preservedItems?: ResearchItemNormalized[];
  ownerId?: string;
}): Promise<UniversalResearchReportV3> {
  loadReportsFromDisk();
  const id = params.id || `ures_int_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const expanded = expandBilingualQueries(params.objective);
  const now = new Date().toISOString();
  const adapterReports = [...(params.completedAdapters || []), ...(params.failedAdapters || [])];
  const rawItems = params.preservedItems || [];

  const ev = evidenceEngine.appendEvent({
    ownerId: params.ownerId || '__system__',
    taskId: id,
    source: 'research',
    toolName: 'universal_research_orchestrator',
    operation: 'mark_interrupted',
    params: { objective: params.objective.slice(0, 180) },
    durationMs: 0,
    status: 'PARTIAL',
    resultSummary: `Pesquisa ${id} registrada como interrompida com ${rawItems.length} itens preservados para retomada.`,
    externalRefs: rawItems.slice(0, 5).map((i) => i.url),
  });

  const partial = await finalizeReportObject({
    id,
    objective: params.objective,
    startedAt: now,
    t0: Date.now(),
    queriesPt: expanded.queriesPt,
    queriesEn: expanded.queriesEn,
    prunedRedundantQueries: expanded.prunedRedundant,
    adapterReports,
    rawItems,
    webSources: [],
    maxReadmeInspect: 0,
    evidenceEventIds: [ev.event.id],
    extraLimitations: ['Execução marcada como interrompida; pronta para retomada seletiva dos adaptadores pendentes.'],
  });
  partial.status = 'interrupted';

  reportsById.set(partial.id, partial);
  pruneMemoryCache();
  await persistReportToDisk(partial);
  return partial;
}

export async function resumeUniversalResearch(
  id: string,
  options?: { bypassCache?: boolean; ownerId?: string }
): Promise<{ report: UniversalResearchReportV3; rerunAdapters: ResearchAdapterId[]; preservedAdapters: ResearchAdapterId[] }> {
  loadReportsFromDisk();
  const prior = reportsById.get(id);
  if (!prior) {
    throw new Error(`Relatório de pesquisa '${id}' não encontrado para retomada.`);
  }

  const t0 = Date.now();
  const ownerId = (options?.ownerId || '__system__').trim() || '__system__';
  const expanded = expandBilingualQueries(prior.objective);

  const succeededReports = prior.adapterReports.filter((r) => r.status === 'ok');
  const preservedAdapterIds = succeededReports.map((r) => r.adapterId);
  const succeededSet = new Set<ResearchAdapterId>(preservedAdapterIds);

  const toRerunIds = ALL_RESEARCH_ADAPTERS.map((a) => a.id).filter((aid) => !succeededSet.has(aid));
  const preservedItems: ResearchItemNormalized[] = prior.items.map(({ quality: _q, ...rest }) => rest);
  const evidenceEventIds = [...prior.evidenceEventIds];

  const rerunOutcomes: AdapterQueryOutcome[] = await Promise.all(
    toRerunIds.map(async (aid) => {
      const adapter = ADAPTER_BY_ID.get(aid)!;
      const qs = queriesForAdapter(aid, expanded.perAdapter);
      const out = await adapter.run({
        queries: qs,
        maxPages: 1,
        perPage: 6,
        usedAsFallback: true,
        bypassCache: options?.bypassCache,
      });
      const ev = evidenceEngine.appendEvent({
        ownerId,
        taskId: prior.id,
        source: 'research',
        toolName: `adapter_${aid}`,
        operation: 'resume_adapter',
        params: { objective: prior.objective.slice(0, 180), queries: qs },
        durationMs: out.report.latencyMs,
        status: mapAdapterStatusToEvidenceStatus(out.report.status),
        resultSummary: `Retomada ${adapter.label}: status=${out.report.status}, itens=${out.report.itemsReturned}.`,
        externalRefs: out.items.slice(0, 5).map((i) => i.url),
        errorMessage: out.report.errors[0],
      });
      evidenceEventIds.push(ev.event.id);
      return out;
    })
  );

  const mergedAdapterReports = [...succeededReports, ...rerunOutcomes.map((o) => o.report)];
  const mergedItems = [...preservedItems, ...rerunOutcomes.flatMap((o) => o.items)];
  const mergedWebSources = [...prior.webSources, ...rerunOutcomes.flatMap((o) => o.webSources || [])];

  const updated = await finalizeReportObject({
    id: prior.id,
    objective: prior.objective,
    startedAt: prior.startedAt,
    t0,
    queriesPt: prior.queriesPt,
    queriesEn: prior.queriesEn,
    prunedRedundantQueries: prior.prunedRedundantQueries,
    adapterReports: mergedAdapterReports,
    rawItems: mergedItems,
    webSources: mergedWebSources,
    maxReadmeInspect: 2,
    evidenceEventIds,
    extraLimitations: [`Retomada executada em ${new Date().toISOString()}; adaptadores preservados: ${preservedAdapterIds.join(', ') || 'nenhum'}; reexecutados: ${toRerunIds.join(', ') || 'nenhum'}.`],
  });

  const resumeEv = evidenceEngine.appendEvent({
    ownerId,
    taskId: prior.id,
    source: 'research',
    toolName: 'universal_research_orchestrator',
    operation: 'resume_completed',
    params: { preservedAdapterIds, rerunAdapters: toRerunIds },
    durationMs: updated.durationMs,
    status: updated.status === 'completed' ? 'SUCCESS' : 'PARTIAL',
    resultSummary: `Retomada de ${prior.id} concluída: ${updated.totalUniqueAfterDedup} itens únicos após mesclagem.`,
    externalRefs: updated.items.slice(0, 5).map((i) => i.url),
  });
  updated.evidenceEventIds.push(resumeEv.event.id);

  reportsById.set(updated.id, updated);
  pruneMemoryCache();
  await persistReportToDisk(updated);
  return { report: updated, rerunAdapters: toRerunIds, preservedAdapters: preservedAdapterIds };
}

export function listUniversalResearchReports(limit = 20): UniversalResearchReportV3[] {
  loadReportsFromDisk();
  const safeLimit = Math.max(1, Math.min(80, Math.floor(limit)));
  return Array.from(reportsById.values())
    .sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt))
    .slice(0, safeLimit);
}

export function getUniversalResearchReport(id: string): UniversalResearchReportV3 | null {
  loadReportsFromDisk();
  return reportsById.get(id) || null;
}
