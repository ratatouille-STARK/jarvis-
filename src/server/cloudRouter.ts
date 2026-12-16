import {
  type FunctionDeclaration,
  type GenerateContentResponse,
  ThinkingLevel,
  type Tool,
} from '@google/genai';
import type {
  AlternativeRouteProposal,
  CognitiveMode,
  CrossReviewReport,
  ModelCategoryRanking,
  ModelSwitchProposal,
  OpenRoutingPriority,
  PreferredOpenFamily,
  SpecialistDomain,
} from '../types/jarvis.ts';
import { runCrossReviewGate } from './studioEngine.ts';
import {
  callOpenAiCompatibleProvider,
  classifyComplexityZeroToken,
  classifyDomainZeroToken,
  type DiscoveredOpenModel,
  FAMILY_DISPLAY_NAME,
  formatOpenModelShortName,
  getGeminiClient,
  getOptionalGeminiClient,
  isFailoverError,
  isGeminiConfigured,
  isModelInCooldown,
  raceOpenModelsParallel,
  recordModelFailure,
  recordModelSuccess,
  resolveExternalBench,
} from './cloudCatalog.ts';

export {
  classifyComplexityZeroToken,
  classifyDomainZeroToken,
  embedText,
  getCloudProvidersStatus,
  getGeminiClient,
  getLiveGeminiClient,
  getOptionalGeminiClient,
  isGeminiConfigured,
  isQuotaError,
  QuotaExhaustedBenchError,
  raceOpenModelsParallel,
  resolveExternalBench,
  resolveExternalProviderKeys,
  resolveGeminiApiKey,
  runIdleBenchmarkProbe,
  type TaskComplexityTier,
} from './cloudCatalog.ts';

export {
  critiqueBlenderPreviewRender,
  distillSkillFromMission,
  planOrFixMissionStep,
} from './cloudMissionAi.ts';

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface RoutedChatResult {
  replyText: string;
  providerLabel: string;
  specialistDomain: SpecialistDomain;
  specialistLabel: string;
  functionCalls: Array<{ id?: string; name?: string; args?: Record<string, unknown> }>;
  sources: GroundingSource[];
  modelSwitchProposal?: ModelSwitchProposal;
  alternativeRouteProposal?: AlternativeRouteProposal;
  crossReview?: CrossReviewReport;
}

function extractGroundingSources(response: GenerateContentResponse): GroundingSource[] {
  const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks;
  if (!Array.isArray(chunks)) return [];
  const seen = new Set<string>();
  const out: GroundingSource[] = [];
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title;
    if (typeof uri === 'string' && /^https?:\/\//i.test(uri) && !seen.has(uri)) {
      seen.add(uri);
      out.push({
        uri,
        title: typeof title === 'string' && title.trim() ? title.trim() : uri,
      });
    }
  }
  return out.slice(0, 8);
}

function detectExplicitRequestedFamily(text: string): {
  family: PreferredOpenFamily | 'gemini' | null;
  label: string | null;
} {
  const t = text.trim();
  if (/\b(n[aã]o\s+us[ae]|sem\s+usar|esquece\s+o)\b/i.test(t)) {
    return { family: null, label: null };
  }
  const hasExplicitModelAsk =
    /\b(us[ae]|usar|usando|com\s+o|pelo|via|roda\s+no|rodar\s+no|prefiro\s+o|quero\s+o|manda\s+no)\b/i.test(t) ||
    /\b(qwen|kimi|deepseek|llama|ollama|gpt-oss|mistral|gemini)\b/i.test(t);
  if (!hasExplicitModelAsk) return { family: null, label: null };

  if (/\bqwen\b/i.test(t)) return { family: 'qwen', label: 'Qwen' };
  if (/\b(kimi|moonshot)\b/i.test(t)) return { family: 'kimi', label: 'Kimi' };
  if (/\bdeepseek\b/i.test(t)) return { family: 'deepseek', label: 'DeepSeek' };
  if (/\b(llama|ollama)\b/i.test(t)) return { family: 'llama', label: 'Llama' };
  if (/\bgpt[-\s]?oss\b/i.test(t)) return { family: 'gpt_oss', label: 'GPT-OSS' };
  if (/\bgemini\b/i.test(t)) return { family: 'gemini', label: 'Gemini' };
  return { family: null, label: null };
}

function isCommercialFilterBlock(err: unknown, response?: GenerateContentResponse | null): string | null {
  if (response) {
    const cand = response.candidates?.[0];
    const finish = String(cand?.finishReason || '').toUpperCase();
    const textEmpty = !(response.text || '').trim() && !(response.functionCalls && response.functionCalls.length > 0);
    if (
      ['SAFETY', 'PROHIBITED_CONTENT', 'RECITATION', 'BLOCKLIST', 'SPII', 'IMAGE_SAFETY'].includes(finish) &&
      textEmpty
    ) {
      return `Bloqueio automático da API comercial (finishReason: ${finish}).`;
    }
    const promptBlock = (response as unknown as { promptFeedback?: { blockReason?: string } })?.promptFeedback?.blockReason;
    if (promptBlock) {
      return `Filtro automático da API comercial (${promptBlock}).`;
    }
  }
  if (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/(SAFETY|PROHIBITED_CONTENT|RECITATION|content_filter|moderation|policy violation|blocked due to)/i.test(msg)) {
      return `Filtro automático de provedor comercial: ${msg.slice(0, 180)}`;
    }
  }
  return null;
}

export async function invokeDistinctReviewer(args: {
  excludeLabel: string;
  systemInstruction: string;
  userPrompt: string;
}): Promise<{ text: string; reviewerLabel: string } | null> {
  const lowerExec = args.excludeLabel.toLowerCase();
  const bench = await resolveExternalBench({ domain: 'code_git', preferredFamily: 'auto' });

  const executorWasGemini = lowerExec.includes('gemini');
  if (!executorWasGemini && isGeminiConfigured() && isModelInCooldown('gemini', 'gemini-4-hydrogen') === 0) {
    try {
      const ai = getGeminiClient();
      const resp = await Promise.race([
        ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: args.userPrompt,
          config: {
            systemInstruction: args.systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
          },
        }),
        new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Reviewer timeout 12s')), 12000)),
      ]);
      const txt = (resp.text || '').trim();
      if (txt) {
        recordModelSuccess('gemini', 'gemini-4-hydrogen');
        return { text: txt, reviewerLabel: 'Gemini 4 Hydrogen (Revisor)' };
      }
    } catch {
      // Fallback para modelo aberto distinto
    }
  }

  const distinctCandidates = bench.filter((ext) => {
    const short = ext.model.replace(/:free$/i, '').split('/').pop() || ext.model;
    return !lowerExec.includes(short.toLowerCase()) && !lowerExec.includes(ext.family.toLowerCase());
  });
  const raced = await raceOpenModelsParallel({
    candidates: distinctCandidates,
    systemInstruction: args.systemInstruction,
    messages: [{ role: 'user', text: args.userPrompt }],
    jsonMode: true,
    maxParallel: 2,
    timeoutMs: 11000,
  });
  if (raced) {
    return { text: raced.text, reviewerLabel: `${raced.providerLabel} (Revisor)` };
  }
  return null;
}

export async function routeOpenAlternativeOnly(params: {
  messages: Array<{ role: 'user' | 'model'; text: string }>;
  systemInstruction: string;
  domain?: SpecialistDomain;
  preferredOpenFamily?: PreferredOpenFamily;
  modelRankings?: ModelCategoryRanking[];
}): Promise<RoutedChatResult> {
  const latestUserText = params.messages[params.messages.length - 1]?.text || '';
  const triage = params.domain
    ? { domain: params.domain, specialistLabel: 'Rota Alternativa Aberta' }
    : classifyDomainZeroToken(latestUserText);

  const bench = await resolveExternalBench({
    domain: triage.domain,
    preferredFamily: params.preferredOpenFamily || 'auto',
    modelRankings: params.modelRankings,
  });

  const raced = await raceOpenModelsParallel({
    candidates: bench,
    systemInstruction: params.systemInstruction,
    messages: params.messages,
    maxParallel: 3,
    timeoutMs: 9500,
  });

  if (raced) {
    return {
      replyText: raced.text,
      providerLabel: `${raced.providerLabel} · Rota Alternativa`,
      specialistDomain: triage.domain,
      specialistLabel: triage.specialistLabel,
      functionCalls: [],
      sources: [],
    };
  }

  return {
    replyText:
      'Nenhuma API de modelos abertos (OpenRouter, Groq, GitHub Models ou Mistral) está configurada ou fora de cooldown no momento. Configure uma chave gratuita em MCP & Módulos > Settings > Secrets ou rode o modelo localmente para prosseguir por essa rota alternativa.',
    providerLabel: 'Rota Alternativa Indisponível',
    specialistDomain: triage.domain,
    specialistLabel: triage.specialistLabel,
    functionCalls: [],
    sources: [],
  };
}

export async function routeCognitiveChat(params: {
  messages: Array<{ role: 'user' | 'model'; text: string }>;
  systemInstruction: string;
  tools: FunctionDeclaration[];
  cognitiveMode: CognitiveMode;
  openRoutingPriority?: OpenRoutingPriority;
  preferredOpenFamily?: PreferredOpenFamily;
  overrideDecision?: 'accept_switch' | 'keep_requested';
  overrideTargetFamily?: PreferredOpenFamily | 'gemini';
  overrideTargetModelId?: string;
  crossReviewEnabled?: boolean;
  referenceContext?: string;
  forceOpenRoute?: boolean;
  modelRankings?: ModelCategoryRanking[];
  externalSignal?: AbortSignal;
}): Promise<RoutedChatResult & { usedModelId?: string; usedProviderId?: string; latencyMs?: number }> {
  const routeStartMs = Date.now();
  const ai = getOptionalGeminiClient();
  const latestUserText = params.messages[params.messages.length - 1]?.text || '';
  const triage = classifyDomainZeroToken(latestUserText);
  const mode = params.cognitiveMode;
  const complexityTier = classifyComplexityZeroToken(latestUserText, triage.domain, mode);
  const routingPriority: OpenRoutingPriority = params.openRoutingPriority || 'open_ceiling_first';
  const preferredFamily: PreferredOpenFamily = params.preferredOpenFamily || 'auto';

  const contents = params.messages.map((m) => ({
    role: m.role,
    parts: [{ text: m.text.slice(0, 12000) }],
  }));

  const callGemini = async (opts: {
    model: string;
    thinkingLevel?: ThinkingLevel;
    useSearchAndUrl?: boolean;
    includeTools?: boolean;
  }): Promise<GenerateContentResponse> => {
    if (!ai) {
      throw new Error('GEMINI_UNCONFIGURED');
    }
    const tools: Tool[] = [];
    if (opts.useSearchAndUrl) {
      tools.push({ googleSearch: {} });
      tools.push({ urlContext: {} });
    }
    if (opts.includeTools !== false && params.tools.length > 0) {
      tools.push({ functionDeclarations: params.tools });
    }

    try {
      const resp = await ai.models.generateContent({
        model: opts.model,
        contents,
        config: {
          systemInstruction: params.systemInstruction,
          ...(tools.length > 0 ? { tools } : {}),
          ...(opts.useSearchAndUrl && params.tools.length > 0 && opts.includeTools !== false
            ? { toolConfig: { includeServerSideToolInvocations: true } }
            : {}),
          ...(opts.thinkingLevel ? { thinkingConfig: { thinkingLevel: opts.thinkingLevel } } : {}),
        },
      });
      recordModelSuccess('gemini', opts.model);
      return resp;
    } catch (err) {
      recordModelFailure('gemini', opts.model, err instanceof Error ? err.message : String(err));
      throw err;
    }
  };

  if (params.forceOpenRoute) {
    return routeOpenAlternativeOnly({
      messages: params.messages,
      systemInstruction: params.systemInstruction,
      domain: triage.domain,
      preferredOpenFamily: preferredFamily,
    });
  }

  const requiresNativeGeminiTools =
    mode === 'rigorous' ||
    triage.domain === 'research_legal' ||
    triage.domain === 'vision_screen' ||
    triage.domain === 'reverse_engineering' ||
    /(youtube|chrome|abrir no blender|rodar no blender|executar no blender|pasta|arquivo|disco|pendrive|usb|baixar|download|instalar|winget|print|tela|captura|mouse|clique|otimiza.*pc|meu pc|git status|git commit|git diff|mcp|miss[aã]o aut[oô]nom|salvar no c[eé]rebro|lembra disso|lembrar|me avisa|compromisso|agenda|https?:\/\/|hype|tend[eê]ncia|ffmpeg|est[uú]dio|slide|site html|landing|design svg|three\.?js|m[uú]sica|letra|compor)/i.test(
      latestUserText
    );

  const isHeavyCeilingTask = complexityTier === 'heavy_strategic';

  const explicitAsk = detectExplicitRequestedFamily(latestUserText);
  const effectivePreferredFamily: PreferredOpenFamily | 'gemini' | null =
    params.overrideDecision === 'accept_switch'
      ? params.overrideTargetFamily || 'auto'
      : explicitAsk.family || (preferredFamily !== 'auto' ? preferredFamily : null);

  const externalBenchUnchained = await resolveExternalBench({
    domain: triage.domain,
    preferredFamily: 'auto',
    modelRankings: params.modelRankings,
  });
  const readyUnchained = externalBenchUnchained.filter(
    (m) => isModelInCooldown(m.providerId, m.model) === 0
  );

  // Avaliador de Inteligência Máxima sem Coleira (pergunta ao usuário antes de trocar preferência)
  if (!params.overrideDecision && effectivePreferredFamily && effectivePreferredFamily !== 'auto') {
    const requestedLabel =
      explicitAsk.label ||
      FAMILY_DISPLAY_NAME[effectivePreferredFamily] ||
      String(effectivePreferredFamily);
    const shouldEvaluateSwitch =
      Boolean(explicitAsk.family) || isHeavyCeilingTask || requiresNativeGeminiTools;

    if (shouldEvaluateSwitch) {
      const geminiBaseScore = requiresNativeGeminiTools
        ? 220
        : mode === 'creative' || isHeavyCeilingTask
          ? 172
          : 150;
      const geminiReady = isGeminiConfigured() && isModelInCooldown('gemini', 'gemini-4-hydrogen') === 0;

      const bestOpen: DiscoveredOpenModel | null = readyUnchained[0] || null;
      const bestRequestedOpen =
        effectivePreferredFamily !== 'gemini'
          ? readyUnchained.find((m) => m.family === effectivePreferredFamily) || null
          : null;

      let proposal: ModelSwitchProposal | null = null;

      if (requiresNativeGeminiTools && effectivePreferredFamily !== 'gemini' && geminiReady) {
        proposal = {
          id: `sw_${Date.now()}`,
          originalUserPrompt: latestUserText,
          requestedLabel,
          recommendedLabel: 'Gemini 4 Hydrogen',
          recommendedProviderId: 'gemini',
          recommendedModelId: 'gemini-4-hydrogen',
          recommendedFamily: 'gemini',
          whyRequestedSuboptimal: `A família ${requestedLabel} neste roteador opera apenas em texto puro, sem acesso à busca web verificada, visão de tela nem disparo direto de ferramentas do PC e Concessão.`,
          whyRecommendedSuperior:
            'O Gemini 4 Hydrogen possui Grounding em tempo real, análise multimodal e chamada nativa de ferramentas locais/MCP.',
          howItSolvesBetter:
            'Ele pesquisa fontes reais ou prepara a ação/missão exata na Fila de Concessão sem inventar URLs nem comandos soltos.',
        };
      } else if (!requiresNativeGeminiTools) {
        const requestedScore =
          effectivePreferredFamily === 'gemini'
            ? geminiReady
              ? geminiBaseScore
              : 0
            : bestRequestedOpen
              ? bestRequestedOpen.tierScore
              : 0;

        const bestOpenScore = bestOpen ? bestOpen.tierScore : 0;
        const geminiWins =
          geminiReady &&
          geminiBaseScore >= bestOpenScore &&
          geminiBaseScore >= requestedScore + 18 &&
          effectivePreferredFamily !== 'gemini';
        const openWins =
          bestOpen !== null &&
          bestOpen.family !== effectivePreferredFamily &&
          bestOpenScore >= requestedScore + 18 &&
          bestOpenScore > (effectivePreferredFamily === 'gemini' ? geminiBaseScore + 14 : 0);

        if (geminiWins) {
          proposal = {
            id: `sw_${Date.now()}`,
            originalUserPrompt: latestUserText,
            requestedLabel,
            recommendedLabel: 'Gemini 4 Hydrogen (Raciocínio Máximo)',
            recommendedProviderId: 'gemini',
            recommendedModelId: 'gemini-4-hydrogen',
            recommendedFamily: 'gemini',
            whyRequestedSuboptimal:
              requestedScore === 0
                ? `${requestedLabel} não está com chave gratuita ativa ou disponível no momento nesta bancada (teto efetivo indisponível).`
                : `O melhor modelo ${requestedLabel} disponível agora (${formatOpenModelShortName(bestRequestedOpen!)}) tem teto menor que o núcleo Gemini 4 Hydrogen para este nível de complexidade.`,
            whyRecommendedSuperior:
              'O Gemini 4 Hydrogen opera com thinking profundo (HIGH/XHIGH), contexto amplo e zero limite de execução estruturada.',
            howItSolvesBetter:
              'Entrega análise mais profunda, código ou arquitetura mais sólida e menos risco de respostas rasas neste pedido.',
          };
        } else if (openWins && bestOpen) {
          const recName = formatOpenModelShortName(bestOpen);
          proposal = {
            id: `sw_${Date.now()}`,
            originalUserPrompt: latestUserText,
            requestedLabel,
            recommendedLabel: recName,
            recommendedProviderId: bestOpen.providerId,
            recommendedModelId: bestOpen.model,
            recommendedFamily: (bestOpen.family as PreferredOpenFamily) || 'auto',
            whyRequestedSuboptimal:
              requestedScore === 0
                ? `Nenhum modelo da família ${requestedLabel} está ativo/fora de pausa no momento.`
                : `O modelo ${requestedLabel} ativo (${formatOpenModelShortName(bestRequestedOpen!)}) fica abaixo em capacidade de fronteira para ${triage.specialistLabel.toLowerCase()} em comparação com o líder disponível.`,
            whyRecommendedSuperior: `${recName} lidera o ranking atual da bancada aberta gratuita para ${triage.specialistLabel.toLowerCase()}, com maior escala e precisão técnica.`,
            howItSolvesBetter:
              'Produz raciocínio mais profundo e código/estratégia mais precisa sem gastar sua cota principal.',
          };
        }
      }

      if (proposal) {
        const directAsk = `Antes de avançar, identifiquei uma opção claramente mais forte para este pedido:\n\n• Por que ${proposal.requestedLabel} não é o melhor aqui: ${proposal.whyRequestedSuboptimal}\n• Por que ${proposal.recommendedLabel} é superior: ${proposal.whyRecommendedSuperior}\n• Como resolve melhor: ${proposal.howItSolvesBetter}\n\nVocê aceita que eu troque para ${proposal.recommendedLabel} e execute agora? (Responda "sim" para avançar com o mais forte, ou "não" para manter ${proposal.requestedLabel}.)`;

        return {
          replyText: directAsk,
          providerLabel: 'Conselheiro Cognitivo Jarvis',
          specialistDomain: triage.domain,
          specialistLabel: triage.specialistLabel,
          functionCalls: [],
          sources: [],
          modelSwitchProposal: proposal,
        };
      }
    }
  }

  const benchFamilyFilter: PreferredOpenFamily =
    params.overrideDecision === 'keep_requested' &&
    effectivePreferredFamily &&
    effectivePreferredFamily !== 'gemini'
      ? (effectivePreferredFamily as PreferredOpenFamily)
      : params.overrideDecision === 'accept_switch'
        ? 'auto'
        : preferredFamily;

  const externalBench = await resolveExternalBench({
    domain: triage.domain,
    preferredFamily: benchFamilyFilter,
    modelRankings: params.modelRankings,
  });

  if (
    params.overrideDecision === 'accept_switch' &&
    params.overrideTargetModelId &&
    params.overrideTargetFamily !== 'gemini'
  ) {
    const targetIdx = externalBench.findIndex((m) => m.model === params.overrideTargetModelId);
    if (targetIdx > 0) {
      const [picked] = externalBench.splice(targetIdx, 1);
      externalBench.unshift(picked);
    }
  }

  const forceGeminiByDecision =
    (params.overrideDecision === 'accept_switch' && params.overrideTargetFamily === 'gemini') ||
    (params.overrideDecision === 'keep_requested' && explicitAsk.family === 'gemini');

  const shouldTryOpenBenchFirst =
    !forceGeminiByDecision &&
    ((!ai && externalBench.length > 0) ||
      (!requiresNativeGeminiTools &&
        ((params.overrideDecision === 'accept_switch' && params.overrideTargetFamily !== 'gemini') ||
          (params.overrideDecision === 'keep_requested' && benchFamilyFilter !== 'auto') ||
          (routingPriority === 'open_ceiling_first' && isHeavyCeilingTask) ||
          (routingPriority === 'auto_domain' && isHeavyCeilingTask) ||
          (routingPriority === 'gemini_first' && mode === 'multi_ai'))));

  if (
    complexityTier === 'trivial_quick' &&
    !requiresNativeGeminiTools &&
    !explicitAsk.family &&
    !params.overrideDecision
  ) {
    if ((routingPriority === 'open_ceiling_first' || !ai) && externalBench.length > 0) {
      const fastOpen = [...externalBench].sort((a, b) => {
        const aFast = /(scout|small|32b|mini|8b)/i.test(a.model) ? 1 : 0;
        const bFast = /(scout|small|32b|mini|8b)/i.test(b.model) ? 1 : 0;
        return bFast - aFast;
      });
      const fastWin = await raceOpenModelsParallel({
        candidates: fastOpen,
        systemInstruction: params.systemInstruction,
        messages: params.messages,
        maxParallel: 2,
        timeoutMs: 5000,
        externalSignal: params.externalSignal,
      });
      if (fastWin) {
        return {
          replyText: fastWin.text,
          providerLabel: `${fastWin.providerLabel} · Via Ágil`,
          specialistDomain: triage.domain,
          specialistLabel: triage.specialistLabel,
          functionCalls: [],
          sources: [],
          usedModelId: fastWin.modelId,
          usedProviderId: fastWin.providerId,
          latencyMs: fastWin.latencyMs,
        };
      }
    }

    if (ai) {
      try {
        const liteResp = await callGemini({
          model: 'gemini-3.5-flash-lite',
          includeTools: false,
        });
        const liteText = (liteResp.text ?? '').trim();
        if (liteText) {
          return {
            replyText: liteText,
            providerLabel: 'Gemini 3.5 Flash Lite · Via Ágil',
            specialistDomain: triage.domain,
            specialistLabel: triage.specialistLabel,
            functionCalls: [],
            sources: [],
            usedModelId: 'gemini-3.5-flash-lite',
            usedProviderId: 'gemini',
            latencyMs: Date.now() - routeStartMs,
          };
        }
      } catch {
        // Segue para o nucleo principal se Flash Lite falhar
      }
    }
  }

  if (shouldTryOpenBenchFirst && externalBench.length > 0) {
    const candidates =
      params.overrideDecision === 'keep_requested' && benchFamilyFilter !== 'auto'
        ? externalBench.filter((m) => m.family === benchFamilyFilter)
        : externalBench;

    const racedOpen = await raceOpenModelsParallel({
      candidates,
      systemInstruction: params.systemInstruction,
      messages: params.messages,
      maxParallel: 3,
      timeoutMs: 8500,
      externalSignal: params.externalSignal,
    });
    if (racedOpen) {
      return {
        replyText: racedOpen.text,
        providerLabel: racedOpen.providerLabel,
        specialistDomain: triage.domain,
        specialistLabel: triage.specialistLabel,
        functionCalls: [],
        sources: [],
        usedModelId: racedOpen.modelId,
        usedProviderId: racedOpen.providerId,
        latencyMs: racedOpen.latencyMs,
      };
    }
  }

  if (
    params.overrideDecision === 'keep_requested' &&
    benchFamilyFilter !== 'auto' &&
    !requiresNativeGeminiTools
  ) {
    const famLabel = FAMILY_DISPLAY_NAME[benchFamilyFilter] || benchFamilyFilter;
    return {
      replyText: `Não consegui executar exclusivamente em ${famLabel} agora porque não há nenhuma chave gratuita configurada com essa família ativa (ou os modelos dela estão em pausa de cota 429 no momento). Você pode ativar a chave gratuita em MCP & Módulos > Settings > Secrets, ou me autorizar a executar no Gemini 4 Hydrogen.`,
      providerLabel: 'Conselheiro Cognitivo Jarvis',
      specialistDomain: triage.domain,
      specialistLabel: triage.specialistLabel,
      functionCalls: [],
      sources: [],
    };
  }

  if (!ai) {
    if (externalBench.length > 0) {
      const racedOpen = await raceOpenModelsParallel({
        candidates: externalBench,
        systemInstruction: params.systemInstruction,
        messages: params.messages,
        maxParallel: 3,
        timeoutMs: 8500,
        externalSignal: params.externalSignal,
      });
      if (racedOpen) {
        return {
          replyText: racedOpen.text,
          providerLabel: racedOpen.providerLabel,
          specialistDomain: triage.domain,
          specialistLabel: triage.specialistLabel,
          functionCalls: [],
          sources: [],
          usedModelId: racedOpen.modelId,
          usedProviderId: racedOpen.providerId,
          latencyMs: racedOpen.latencyMs,
        };
      }
    }
    return {
      replyText:
        'Nenhum provedor de IA está configurado no servidor no momento. Defina GEMINI_API_KEY (ou API_KEY) — ou uma chave gratuita (GROQ_API_KEY, OPENROUTER_API_KEY, GITHUB_MODELS_TOKEN ou MISTRAL_API_KEY) — em Settings > Secrets ou no arquivo .env para conversar normalmente.',
      providerLabel: 'Jarvis · Chave de IA Necessária',
      specialistDomain: triage.domain,
      specialistLabel: triage.specialistLabel,
      functionCalls: [],
      sources: [],
    };
  }

  let response: GenerateContentResponse | null = null;
  let usedLabel = 'Gemini 4 Hydrogen';

  try {
    if (mode === 'rigorous' || triage.domain === 'research_legal') {
      usedLabel =
        mode === 'rigorous'
          ? 'Gemini 4 Hydrogen · Rigor Verificado'
          : 'Gemini 4 Hydrogen · Busca Verificada';
      response = await callGemini({
        model: 'gemini-4-hydrogen',
        thinkingLevel: ThinkingLevel.MEDIUM,
        useSearchAndUrl: true,
      });
    } else if (mode === 'creative') {
      usedLabel = 'Gemini 4 Hydrogen · XHIGH Fora da Caixa';
      response = await callGemini({
        model: 'gemini-4-hydrogen',
        thinkingLevel: ThinkingLevel.XHIGH,
        useSearchAndUrl: false,
      });
    } else if (mode === 'multi_ai' || (isHeavyCeilingTask && mode === 'balanced')) {
      usedLabel =
        mode === 'multi_ai'
          ? 'Gemini 4 Hydrogen · Multi-IA'
          : 'Gemini 4 Hydrogen · Esforço Máximo';
      response = await callGemini({
        model: 'gemini-4-hydrogen',
        thinkingLevel: ThinkingLevel.HIGH,
        useSearchAndUrl: false,
      });
    } else {
      usedLabel = 'Gemini 4 Hydrogen';
      response = await callGemini({
        model: 'gemini-4-hydrogen',
        thinkingLevel: ThinkingLevel.LOW,
        useSearchAndUrl: false,
      });
    }
  } catch (err) {
    const filterBlockReason = isCommercialFilterBlock(err, null);
    if (filterBlockReason) {
      const openTop = readyUnchained[0];
      const openAltLabel = openTop
        ? formatOpenModelShortName(openTop)
        : 'Bancada Aberta (OpenRouter / Groq / GitHub Models)';
      const proposal: AlternativeRouteProposal = {
        id: `alt_${Date.now()}`,
        originalUserPrompt: latestUserText,
        blockedProvider: usedLabel,
        blockReason: filterBlockReason,
        technicalAndLegalRisks:
          'Riscos objetivos: verifique direitos autorais/licença de ativos, responsabilidade civil/legal sobre o conteúdo final e validação de segurança antes de executar localmente.',
        openAlternativeLabel: openAltLabel,
      };
      return {
        replyText: `A API comercial (${usedLabel}) bloqueou esta solicitação automaticamente (${filterBlockReason}).\n\nRiscos técnicos/legais objetivos a considerar: ${proposal.technicalAndLegalRisks}\n\nSem rodeios: deseja que eu roteie imediatamente para ${openAltLabel} agora? (Responda "sim" ou clique no botão abaixo.)`,
        providerLabel: 'Conselheiro Jarvis · Rota Alternativa',
        specialistDomain: triage.domain,
        specialistLabel: triage.specialistLabel,
        functionCalls: [],
        sources: [],
        alternativeRouteProposal: proposal,
      };
    }

    if (!isFailoverError(err)) throw err;
    await new Promise((r) => setTimeout(r, 750));
    try {
      usedLabel = 'Gemini 3.5 Flash Lite (Failover)';
      response = await callGemini({
        model: 'gemini-3.5-flash-lite',
      });
    } catch (secondErr) {
      const secondBlock = isCommercialFilterBlock(secondErr, null);
      if (secondBlock) {
        const openTop = readyUnchained[0];
        const openAltLabel = openTop
          ? formatOpenModelShortName(openTop)
          : 'Bancada Aberta (OpenRouter / Groq / GitHub Models)';
        const proposal: AlternativeRouteProposal = {
          id: `alt_${Date.now()}`,
          originalUserPrompt: latestUserText,
          blockedProvider: usedLabel,
          blockReason: secondBlock,
          technicalAndLegalRisks:
            'Riscos objetivos: confirme licenciamento de terceiros, segurança de execução local e responsabilidade pelo uso final.',
          openAlternativeLabel: openAltLabel,
        };
        return {
          replyText: `A API comercial bloqueou automaticamente (${secondBlock}). ${proposal.technicalAndLegalRisks}\n\nAutoriza rotear imediatamente para ${openAltLabel}?`,
          providerLabel: 'Conselheiro Jarvis · Rota Alternativa',
          specialistDomain: triage.domain,
          specialistLabel: triage.specialistLabel,
          functionCalls: [],
          sources: [],
          alternativeRouteProposal: proposal,
        };
      }
      if (!isFailoverError(secondErr) || externalBench.length === 0) {
        throw secondErr;
      }
      for (const ext of externalBench) {
        if (isModelInCooldown(ext.providerId, ext.model) > 0) continue;
        try {
          const extRes = await callOpenAiCompatibleProvider(
            ext,
            params.systemInstruction,
            params.messages
          );
          return {
            replyText: extRes.text,
            providerLabel: `${extRes.providerLabel} (Failover)`,
            specialistDomain: triage.domain,
            specialistLabel: triage.specialistLabel,
            functionCalls: [],
            sources: [],
          };
        } catch {
          // Segue para o proximo especialista
        }
      }
      throw secondErr;
    }
  }

  const respBlockedReason = isCommercialFilterBlock(null, response);
  if (respBlockedReason) {
    const openTop = readyUnchained[0];
    const openAltLabel = openTop
      ? formatOpenModelShortName(openTop)
      : 'Bancada Aberta (OpenRouter / Groq / GitHub Models)';
    const proposal: AlternativeRouteProposal = {
      id: `alt_${Date.now()}`,
      originalUserPrompt: latestUserText,
      blockedProvider: usedLabel,
      blockReason: respBlockedReason,
      technicalAndLegalRisks:
        'Riscos objetivos: confira direitos autorais, políticas aplicáveis e impactos técnicos em produção antes de publicar.',
      openAlternativeLabel: openAltLabel,
    };
    return {
      replyText: `O filtro da API comercial interrompeu a geração (${respBlockedReason}). ${proposal.technicalAndLegalRisks}\n\nQuer que eu roteie imediatamente para ${openAltLabel}?`,
      providerLabel: 'Conselheiro Jarvis · Rota Alternativa',
      specialistDomain: triage.domain,
      specialistLabel: triage.specialistLabel,
      functionCalls: [],
      sources: [],
      alternativeRouteProposal: proposal,
    };
  }

  const calls = (response.functionCalls ?? []).map((fc) => ({
    id: fc.id,
    name: fc.name,
    args: (fc.args ?? {}) as Record<string, unknown>,
  }));

  let finalReplyText = (response.text ?? '').trim();
  let crossReviewReport: CrossReviewReport | undefined;

  if (
    calls.length === 0 &&
    finalReplyText.length > 140 &&
    complexityTier === 'heavy_strategic' &&
    params.crossReviewEnabled !== false
  ) {
    const gate = await runCrossReviewGate({
      userPrompt: latestUserText,
      executorReply: finalReplyText,
      executorProvider: usedLabel,
      domain: triage.domain,
      referenceContext: params.referenceContext,
      crossReviewEnabled: true,
      invokeDistinctReviewer,
    });
    crossReviewReport = gate.report;
    if (!gate.report.passed && gate.revisionPrompt) {
      try {
        const patched = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: [
            ...contents,
            { role: 'model', parts: [{ text: finalReplyText }] },
            {
              role: 'user',
              parts: [
                {
                  text: `CORREÇÃO EXIGIDA PELO REVISOR CRUZADO INDEPENDENTE:\n${gate.revisionPrompt}\n\nReescreva a entrega corrigindo esses pontos diretamente, sem pedir desculpas.`,
                },
              ],
            },
          ],
          config: {
            systemInstruction: params.systemInstruction,
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        const patchedText = (patched.text || '').trim();
        if (patchedText.length > 80) {
          finalReplyText = patchedText;
          crossReviewReport = {
            ...gate.report,
            passed: true,
            summaryNote: `${gate.report.summaryNote || ''} (Auto-corrigido antes da entrega.)`,
          };
        }
      } catch {
        // Mantém texto original com parecer do revisor anexado
      }
    }
  }

  return {
    replyText: finalReplyText,
    providerLabel: usedLabel,
    specialistDomain: triage.domain,
    specialistLabel: triage.specialistLabel,
    functionCalls: calls,
    sources: extractGroundingSources(response),
    crossReview: crossReviewReport,
    usedModelId: usedLabel.includes('Lite') ? 'gemini-3.5-flash-lite' : 'gemini-4-hydrogen',
    usedProviderId: 'gemini',
    latencyMs: Date.now() - routeStartMs,
  };
}
