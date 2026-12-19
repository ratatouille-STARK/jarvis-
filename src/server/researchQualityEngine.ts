import type {
  AdapterCoverageReport,
  ComparisonMatrixRow,
  ContradictionNote,
  ContinuousResearchDiff,
  EvaluatedResearchItem,
  QualityAssessment,
  QualityTier,
  ResearchGap,
  ResearchItemNormalized,
  UniversalResearchReportV3,
} from '../types/jarvisV3.ts';

function normalizeWords(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2);
}

function jaccardOverlap(a: string, b: string): number {
  const sa = new Set(normalizeWords(a));
  const sb = new Set(normalizeWords(b));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const w of sa) {
    if (sb.has(w)) inter++;
  }
  return inter / (sa.size + sb.size - inter);
}

export function pruneRedundantQueries(queries: string[], threshold = 0.8): {
  kept: string[];
  pruned: string[];
} {
  const kept: string[] = [];
  const pruned: string[] = [];
  for (const raw of queries) {
    const clean = raw.trim();
    if (!clean) continue;
    if (kept.some((prev) => prev.toLowerCase() === clean.toLowerCase() || jaccardOverlap(prev, clean) >= threshold)) {
      pruned.push(clean);
    } else {
      kept.push(clean);
    }
  }
  return { kept, pruned };
}

export function expandBilingualQueries(objective: string): {
  queriesPt: string[];
  queriesEn: string[];
  prunedRedundant: string[];
  perAdapter: {
    github: string[];
    gitlab: string[];
    npm: string[];
    huggingface: string[];
    arxiv: string[];
    reddit: string[];
    google_search: string[];
  };
} {
  const lower = objective.toLowerCase();
  const ptCandidates: string[] = [objective.trim()];
  const enCandidates: string[] = [];

  if (/(voz|voice|audio|áudio|fala|speech|barge|vad|webrtc|tempo real|full-duplex|interrup)/i.test(lower)) {
    ptCandidates.push('assistente voz tempo real detecção fala interrupção', 'streaming áudio baixa latência agente IA');
    enCandidates.push(
      'realtime voice agent barge-in vad',
      'full-duplex audio webrtc conversational ai',
      'streaming speech recognition tts low latency',
      'voice activity detection neural'
    );
  } else if (/(mcp|model context protocol|plugin|connector|servidor mcp)/i.test(lower)) {
    ptCandidates.push('servidor mcp ferramentas agente IA', 'protocolo contexto modelo integração');
    enCandidates.push(
      'modelcontextprotocol server typescript python',
      'mcp server lightweight agent tools',
      'model context protocol registry'
    );
  } else if (/(video|vídeo|ffmpeg|anima|3d|blender|remotion|three)/i.test(lower)) {
    ptCandidates.push('automação vídeo ffmpeg código 3d', 'animação procedural blender threejs');
    enCandidates.push(
      'ffmpeg automation cli video editing',
      'threejs remotion procedural animation',
      'blender python automation agent'
    );
  } else if (/(navegador|chrome|browser|automação|automacao|windows|desktop)/i.test(lower)) {
    ptCandidates.push('automação navegador extensão chrome', 'automação windows desktop leve');
    enCandidates.push(
      'browser automation mcp chrome extension',
      'lightweight desktop automation agent',
      'web agent accessibility tree'
    );
  } else {
    const tokens = normalizeWords(objective).slice(0, 6).join(' ');
    const base = tokens || objective.slice(0, 60);
    ptCandidates.push(`${base} ferramenta open source`);
    enCandidates.push(base, `${base} open source agent library`);
  }

  const ptPruned = pruneRedundantQueries(ptCandidates, 0.85);
  const enPruned = pruneRedundantQueries(enCandidates, 0.8);

  return {
    queriesPt: ptPruned.kept.slice(0, 3),
    queriesEn: enPruned.kept.slice(0, 4),
    prunedRedundant: [...ptPruned.pruned, ...enPruned.pruned],
    perAdapter: {
      github: enPruned.kept.slice(0, 3),
      gitlab: enPruned.kept.slice(0, 2),
      npm: enPruned.kept.slice(0, 2),
      huggingface: [enPruned.kept[0]?.split(' ').slice(0, 3).join(' ') || 'voice'].slice(0, 2),
      arxiv: [enPruned.kept[0] || objective.slice(0, 50)].slice(0, 1),
      reddit: [enPruned.kept[0] || objective.slice(0, 50)].slice(0, 1),
      google_search: [`${objective} ${enPruned.kept[0] || ''} open source documentation`.trim()],
    },
  };
}

export function deduplicateItems(rawItems: ResearchItemNormalized[]): {
  unique: ResearchItemNormalized[];
  duplicatesMerged: number;
} {
  const byKey = new Map<string, ResearchItemNormalized>();
  let duplicatesMerged = 0;

  for (const item of rawItems) {
    const key = item.canonicalKey || item.url.toLowerCase().replace(/\/+$/, '');
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        ...item,
        sourceAdapters: Array.from(new Set(item.sourceAdapters)),
      });
      continue;
    }
    duplicatesMerged++;
    const mergedSources = Array.from(new Set([...existing.sourceAdapters, ...item.sourceAdapters]));
    // Prefer richer metadata (GitHub/GitLab repo metadata over npm/web summary)
    const preferIncoming =
      (existing.primaryAdapter !== 'github' && item.primaryAdapter === 'github') ||
      (!existing.license && Boolean(item.license)) ||
      (!existing.lastUpdated && Boolean(item.lastUpdated));

    const base = preferIncoming ? item : existing;
    const secondary = preferIncoming ? existing : item;

    byKey.set(key, {
      ...base,
      sourceAdapters: mergedSources,
      description: base.description.length >= secondary.description.length ? base.description : secondary.description,
      license: base.license || secondary.license,
      language: base.language || secondary.language,
      stars: base.stars ?? secondary.stars,
      downloads: base.downloads ?? secondary.downloads,
      openIssues: base.openIssues ?? secondary.openIssues,
      archived: Boolean(base.archived || secondary.archived),
      lastUpdated: base.lastUpdated || secondary.lastUpdated,
      readmeAnalyzed: Boolean(base.readmeAnalyzed || secondary.readmeAnalyzed),
      readmeExcerpt: base.readmeExcerpt || secondary.readmeExcerpt,
      topics: Array.from(new Set([...(base.topics || []), ...(secondary.topics || [])])).slice(0, 10),
      officialSource: Boolean(base.officialSource || secondary.officialSource),
    });
  }

  return { unique: Array.from(byKey.values()), duplicatesMerged };
}

export function evaluateItemQuality(
  item: ResearchItemNormalized,
  objective: string,
  nowMs = Date.now()
): QualityAssessment {
  const hay = `${item.name} ${item.fullName || ''} ${item.description} ${(item.topics || []).join(' ')} ${item.readmeExcerpt || ''}`.toLowerCase();
  const objTokens = normalizeWords(objective);
  const querySynonyms = /(voz|voice|audio|fala|speech)/i.test(objective)
    ? ['voice', 'audio', 'speech', 'vad', 'barge', 'webrtc', 'duplex', 'realtime', 'stt', 'tts']
    : /(mcp|plugin)/i.test(objective)
      ? ['mcp', 'protocol', 'server', 'tool', 'agent']
      : [];
  const allMatchTokens = Array.from(new Set([...objTokens, ...querySynonyms]));

  let matchedCount = 0;
  for (const tok of allMatchTokens) {
    if (hay.includes(tok)) matchedCount++;
  }
  const relevanceScore = Math.min(100, Math.round((matchedCount / Math.max(2, Math.min(allMatchTokens.length, 5))) * 100));

  // Recency & Maintenance
  const updatedMs = item.lastUpdated ? Date.parse(item.lastUpdated) : NaN;
  const ageDays = Number.isFinite(updatedMs) ? Math.max(0, (nowMs - updatedMs) / (24 * 60 * 60 * 1000)) : null;
  const isStale = Boolean(item.archived) || (ageDays !== null && ageDays > 540);
  const recencyScore =
    ageDays === null ? 35 : ageDays <= 90 ? 100 : ageDays <= 180 ? 85 : ageDays <= 365 ? 65 : ageDays <= 540 ? 40 : 15;
  const maintenanceScore = item.archived
    ? 5
    : item.category === 'paper'
      ? recencyScore
      : item.category === 'discussion'
        ? Math.min(70, recencyScore)
        : Math.round(recencyScore * 0.75 + (item.sourceAdapters.length > 1 ? 20 : 10) + (typeof item.openIssues === 'number' ? 5 : 0));

  // Documentation
  const docsScore = item.readmeAnalyzed
    ? 95
    : item.category === 'paper'
      ? 80
      : item.description.length >= 90
        ? 60
        : item.description.length >= 40
          ? 40
          : 20;

  // Licensing
  const hasPermissive = Boolean(item.license && /^(MIT|Apache-2\.0|BSD|ISC|MPL-2\.0|LGPL)/i.test(item.license));
  const licenseScore = hasPermissive ? 95 : item.license && item.license !== 'NOASSERTION' ? 65 : item.category === 'paper' ? 75 : 25;

  // Adoption (capped intentionally so stars/downloads NEVER dominate quality!)
  const stars = item.stars ?? 0;
  const downloads = item.downloads ?? 0;
  const adoptionScore =
    stars >= 500 || downloads >= 100_000
      ? 90
      : stars >= 100 || downloads >= 10_000
        ? 70
        : stars >= 20 || downloads >= 1_000
          ? 50
          : stars >= 5
            ? 30
            : 15;

  // Multi-factor weighted composite (adoption is only 10%!)
  const compositeScore = Math.round(
    relevanceScore * 0.30 +
      maintenanceScore * 0.22 +
      recencyScore * 0.14 +
      docsScore * 0.14 +
      licenseScore * 0.10 +
      adoptionScore * 0.10
  );

  // 8 GB RAM compatibility heuristic
  const isHeavy = /(cuda|pytorch|tensorflow|vllm|stable-diffusion|comfyui|70b|32b|docker-compose|unreal|unity)/i.test(hay);
  let compatibility8Gb: QualityAssessment['compatibility8Gb'] = 'NOT_VERIFIED';
  if (isHeavy) compatibility8Gb = 'INCOMPATIBLE';
  else if (item.category === 'mcp' || item.category === 'library') compatibility8Gb = 'REQUIRES_DEPENDENCIES';
  else if (item.category === 'paper' || item.category === 'docs' || item.category === 'discussion') compatibility8Gb = 'NOT_VERIFIED';
  else if (item.readmeAnalyzed && !item.archived) compatibility8Gb = 'COMPATIBLE_WITH_ADAPTATION';

  // Classification tier (7 levels)
  let tier: QualityTier = 'NAO_VERIFICADO';
  if (isHeavy) tier = 'INCOMPATIVEL';
  else if (isStale) tier = 'DESATUALIZADO';
  else if (compositeScore >= 78 && item.readmeAnalyzed && !item.archived) tier = 'ALTAMENTE_RELEVANTE';
  else if (compositeScore >= 65 && relevanceScore >= 50) tier = 'RELEVANTE';
  else if (compositeScore >= 48) tier = 'POSSIVELMENTE_UTIL';
  else if (item.primaryAdapter === 'github' || item.primaryAdapter === 'gitlab' || item.primaryAdapter === 'npm') tier = 'EXPERIMENTAL';

  const provenFacts: string[] = [
    `Encontrado via: ${item.sourceAdapters.join(', ')}.`,
  ];
  if (item.lastUpdated) provenFacts.push(`Última atualização reportada pela API: ${item.lastUpdated.slice(0, 10)}.`);
  if (item.license) provenFacts.push(`Licença retornada: ${item.license}.`);
  if (item.archived) provenFacts.push('Marcado como arquivado na plataforma.');
  if (item.readmeAnalyzed) provenFacts.push('README obtido e analisado nesta execução.');

  const projectClaims: string[] = [];
  if (item.description) projectClaims.push(item.description.slice(0, 200));

  const jarvisInferences: string[] = [];
  if (isHeavy) jarvisInferences.push('Sinais textuais indicam possível exigência de GPU/Docker/muita RAM (risco para PC 8 GB).');
  if (!item.readmeAnalyzed && item.category !== 'paper') {
    jarvisInferences.push('Documentação completa ainda não foi lida; não presumir pronto para integração.');
  }
  if (hasPermissive) jarvisInferences.push('Licença permissiva facilita análise/reuso se dependências forem auditadas.');

  const risks: string[] = [];
  if (item.archived) risks.push('Projeto arquivado — sem manutenção esperada.');
  else if (isStale) risks.push('Sem atividade recente (> 18 meses).');
  if (!item.license || item.license === 'NOASSERTION') risks.push('Licença ausente ou ambígua — verificar antes de usar.');
  if (isHeavy) risks.push('Possível incompatibilidade com limite de 8 GB RAM.');
  if (item.primaryAdapter === 'reddit') risks.push('Fonte comunitária opinativa — validar tecnicamente antes de adotar.');

  const recommendationNote = isHeavy
    ? 'Evitar instalação local em PC 8 GB sem validar alternativa leve/nuvem.'
    : isStale
      ? 'Usar apenas como referência conceitual devido à falta de manutenção recente.'
      : tier === 'ALTAMENTE_RELEVANTE'
        ? 'Candidato prioritário para análise técnica aprofundada e revisão de dependências.'
        : tier === 'RELEVANTE'
          ? 'Bom candidato; ler README/dependências completas antes de qualquer aprovação.'
          : 'Permanece em estágio exploratório (não testado em execução).';

  return {
    relevanceScore,
    recencyScore,
    maintenanceScore,
    docsScore,
    licenseScore,
    adoptionScore,
    compositeScore,
    tier,
    isStale,
    compatibility8Gb,
    provenFacts,
    projectClaims,
    jarvisInferences,
    risks,
    recommendationNote,
  };
}

export function detectContradictions(items: EvaluatedResearchItem[]): ContradictionNote[] {
  const notes: ContradictionNote[] = [];
  for (const item of items) {
    if (item.sourceAdapters.length >= 2 && item.archived && item.lastUpdated) {
      const ageDays = (Date.now() - Date.parse(item.lastUpdated)) / (24 * 60 * 60 * 1000);
      if (ageDays < 180) {
        notes.push({
          topic: 'Manutenção vs Arquivamento',
          itemName: item.name,
          sources: item.sourceAdapters,
          description: 'Item aparece em múltiplas fontes com atualização recente (< 180 dias), mas marcado como arquivado.',
        });
      }
    }
    if (item.license === 'NOASSERTION' && /mit|apache/i.test(item.readmeExcerpt || '')) {
      notes.push({
        topic: 'Licença declarada vs metadado',
        itemName: item.name,
        sources: item.sourceAdapters,
        description: 'Metadado da plataforma retorna NOASSERTION, enquanto o README menciona MIT/Apache.',
      });
    }
  }
  return notes.slice(0, 10);
}

export function identifyResearchGaps(
  adapterReports: AdapterCoverageReport[],
  items: EvaluatedResearchItem[]
): ResearchGap[] {
  const gaps: ResearchGap[] = [];
  for (const r of adapterReports) {
    if (r.status === 'rate_limited') {
      gaps.push({
        area: r.label,
        reason: `Retornou HTTP 429 (${r.errors.join('; ') || 'limite atingido'}).`,
        suggestedFollowUp:
          r.adapterId === 'google_search'
            ? 'Revisar cota da GEMINI_API_KEY para restabelecer Google Search Grounding.'
            : 'Aguardar janela de rate limit ou configurar token oficial da plataforma.',
      });
    } else if (r.status === 'error' || r.status === 'auth_required') {
      gaps.push({
        area: r.label,
        reason: r.errors[0] || r.limitations[0] || 'Fonte indisponível ou exige autenticação.',
        suggestedFollowUp: `Reexecutar após liberar acesso/autenticação para ${r.label}.`,
      });
    }
  }
  const papers = items.filter((i) => i.category === 'paper').length;
  if (papers === 0) {
    gaps.push({
      area: 'Literatura científica (arXiv)',
      reason: 'Nenhum artigo científico relevante foi retornado nesta rodada.',
      suggestedFollowUp: 'Refinar consulta técnica em inglês com termos acadêmicos específicos.',
    });
  }
  const docsRead = items.filter((i) => i.readmeAnalyzed).length;
  if (items.length > 0 && docsRead === 0) {
    gaps.push({
      area: 'Documentação oficial (READMEs)',
      reason: 'Nenhum README foi lido nesta execução.',
      suggestedFollowUp: 'Executar leitura aprofundada dos repositórios prioritários.',
    });
  }
  return gaps;
}

export function buildComparisonMatrix(items: EvaluatedResearchItem[]): ComparisonMatrixRow[] {
  return items
    .filter((i) => i.category !== 'discussion')
    .slice(0, 6)
    .map((item) => ({
      name: item.name,
      url: item.url,
      sources: item.sourceAdapters.join(', '),
      tier: item.quality.tier,
      functionalityVerified: item.readmeAnalyzed
        ? 'README analisado (execução não testada)'
        : 'Apenas metadado descoberto',
      maintenance: item.archived
        ? 'Arquivado'
        : item.quality.isStale
          ? 'Inativo (>18m)'
          : item.lastUpdated
            ? `Ativo (${item.lastUpdated.slice(0, 10)})`
            : 'Não informado',
      documentation:
        item.quality.docsScore >= 85
          ? 'Boa (README lido)'
          : item.quality.docsScore >= 55
            ? 'Parcial'
            : 'Limitada',
      compatibility: item.quality.compatibility8Gb,
      license: item.license || 'Não informada',
      integrationEffort:
        item.category === 'mcp' || item.category === 'library'
          ? 'Médio'
          : item.quality.compatibility8Gb === 'INCOMPATIBLE'
            ? 'Alto'
            : 'Indefinido',
      cost: item.license && /MIT|Apache|BSD|ISC/i.test(item.license) ? 'Open source (infra varia)' : 'Verificar licença',
      compositeScore: item.quality.compositeScore,
    }));
}

export function diffResearchReports(
  previous: UniversalResearchReportV3,
  current: UniversalResearchReportV3
): ContinuousResearchDiff {
  const prevMap = new Map(previous.items.map((i) => [i.canonicalKey, i]));
  const newItems: string[] = [];
  const updatedItems: string[] = [];
  let unchangedCount = 0;

  for (const item of current.items) {
    const prev = prevMap.get(item.canonicalKey);
    if (!prev) {
      newItems.push(`${item.name} (${item.primaryAdapter})`);
    } else if (prev.lastUpdated && item.lastUpdated && prev.lastUpdated !== item.lastUpdated) {
      updatedItems.push(`${item.name}: ${prev.lastUpdated.slice(0, 10)} → ${item.lastUpdated.slice(0, 10)}`);
    } else {
      unchangedCount++;
    }
  }

  return {
    comparedWithId: previous.id,
    comparedWithTimestamp: previous.startedAt,
    newItems: newItems.slice(0, 20),
    updatedItems: updatedItems.slice(0, 20),
    unchangedCount,
  };
}
