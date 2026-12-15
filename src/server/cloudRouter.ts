import {
  FunctionDeclaration,
  GenerateContentResponse,
  GoogleGenAI,
  ThinkingLevel,
  Tool,
  Type,
} from '@google/genai';
import type {
  AlternativeRouteProposal,
  CloudModelTelemetry,
  CloudProviderStatus,
  CognitiveMode,
  CrossReviewReport,
  MissionType,
  ModelCategoryRanking,
  ModelSwitchProposal,
  OpenRoutingPriority,
  PreferredOpenFamily,
  SkillDomain,
  SpecialistDomain,
} from '../types/jarvis.ts';
import { runCrossReviewGate } from './studioEngine.ts';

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

export class QuotaExhaustedBenchError extends Error {
  constructor(message = 'Cota temporariamente esgotada em toda a bancada gratuita configurada.') {
    super(message);
    this.name = 'QuotaExhaustedBenchError';
  }
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY não configurada no ambiente do servidor.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function classifyDomainZeroToken(text: string): {
  domain: SpecialistDomain;
  specialistLabel: string;
} {
  const t = text.trim().toLowerCase();
  if (
    /\b(engenharia reversa|dissecar|reconstru[ií]r|clonar|hype|tend[eê]ncia|inspecionar url|mec[aâ]nica do jogo|frame a frame)\b/i.test(
      t
    )
  ) {
    return { domain: 'reverse_engineering', specialistLabel: 'Engenharia Reversa & Hype Radar' };
  }
  if (
    !/\byoutube\b|\btocar\s+m[uú]sica\b|\babrir\s+m[uú]sica\b/i.test(t) &&
    /\b(compor|composi[cç][aã]o|letra\s+de\s+m[uú]sica|escrever\s+uma?\s+m[uú]sica|criar\s+uma?\s+m[uú]sica|can[cç][aã]o|melodia|refr[aã]o|cifra|acordes|trilha\s+sonora|prompt\s+(de\s+)?(suno|udio|lyria)|bpm\s+e\s+tom)\b/i.test(
      t
    )
  ) {
    return { domain: 'music_composition', specialistLabel: 'Composição Musical & Letra' };
  }
  if (
    /\b(slide|apresenta[cç][aã]o|design|svg|logo|landing page|site em html|three\.js|threejs|storyboard|edi[cç][aã]o de v[ií]deo|legenda|srt|motion graphics|est[uú]dio)\b/i.test(
      t
    )
  ) {
    return { domain: 'studio_creative', specialistLabel: 'Estúdio Multidisciplinar' };
  }
  if (
    /\b(blender|bpy|3d|malha|mesh|render|escultura|low poly|principled bsdf|ilumina[cç][aã]o 3d|shader|objeto 3d)\b/i.test(
      t
    )
  ) {
    return { domain: 'blender_3d', specialistLabel: 'Especialista 3D (Blender)' };
  }
  if (
    /\b(tela|print|screenshot|clique|clicar|mouse|teclado|ghost pilot|bot[aã]o na tela|captura|recorte|zoom)\b/i.test(
      t
    )
  ) {
    return { domain: 'vision_screen', specialistLabel: 'Visão & Ghost Pilot' };
  }
  if (
    /\b(lei|artigo|c[oó]digo civil|c[oó]digo penal|constitui[cç][aã]o|cf\/88|stf|stj|jurisprud|s[uú]mula|pesquis|atualiz|not[ií]cia|comprovad|legisla[cç][aã]o)\b/i.test(
      t
    )
  ) {
    return { domain: 'research_legal', specialistLabel: 'Pesquisa & Rigor Jurídico' };
  }
  if (
    /\b(c[oó]digo|typescript|javascript|python|react|node|git|commit|diff|bug|erro|refator|api|server|sql|firestore|script|projeto|arquitetura|workspace|algoritm)\b/i.test(
      t
    )
  ) {
    return { domain: 'code_git', specialistLabel: 'Engenharia & Código' };
  }
  return { domain: 'quick_general', specialistLabel: 'Raciocínio Geral' };
}

function isDeepAnalysisPrompt(text: string): boolean {
  return (
    text.trim().length > 160 ||
    /\b(analis|estrateg|arquitet|compar|profund|planej|fora da caixa|complex|avali|otimiz|revis|sistema)\b/i.test(
      text
    )
  );
}

export type TaskComplexityTier = 'trivial_quick' | 'standard' | 'heavy_strategic';

export function classifyComplexityZeroToken(
  text: string,
  domain: SpecialistDomain,
  mode: CognitiveMode
): TaskComplexityTier {
  if (
    domain === 'code_git' ||
    domain === 'blender_3d' ||
    domain === 'studio_creative' ||
    domain === 'music_composition' ||
    domain === 'reverse_engineering' ||
    mode === 'creative' ||
    mode === 'multi_ai' ||
    isDeepAnalysisPrompt(text)
  ) {
    return 'heavy_strategic';
  }
  const clean = text.trim();
  const hasActionVerb =
    /(abre|abrir|youtube|chrome|pasta|arquivo|baixar|instalar|git|blender|tela|print|pesquis|lei|artigo|c[oó]digo|cria|criar|constru|gera|gerar)/i.test(
      clean
    );
  if (clean.length <= 75 && !hasActionVerb && domain === 'quick_general' && mode === 'balanced') {
    return 'trivial_quick';
  }
  return 'standard';
}

// ---------- Motor de Descoberta Dinâmica + Ranking de Teto Gratuito + Cooldown 429 ----------

interface ModelCircuitState {
  cooldownUntil: number;
  quotaErrorCount: number;
  successCount: number;
  lastError?: string;
}

interface DiscoveredOpenModel {
  providerId: 'groq' | 'openrouter' | 'github' | 'mistral';
  providerName: string;
  url: string;
  apiKey: string;
  model: string;
  family: string;
  tierScore: number;
  extraHeaders?: Record<string, string>;
}

interface ProviderCatalogCacheEntry {
  fetchedAt: number;
  models: Array<{ model: string; family: string; tierScore: number }>;
}

const CATALOG_TTL_MS = 15 * 60 * 1000;
const circuitMap = new Map<string, ModelCircuitState>();
const catalogCache = new Map<string, ProviderCatalogCacheEntry>();

function circuitKey(providerId: string, modelId: string): string {
  return `${providerId}:${modelId}`;
}

function getCircuitState(providerId: string, modelId: string): ModelCircuitState {
  return (
    circuitMap.get(circuitKey(providerId, modelId)) || {
      cooldownUntil: 0,
      quotaErrorCount: 0,
      successCount: 0,
    }
  );
}

function recordModelSuccess(providerId: string, modelId: string): void {
  const prev = getCircuitState(providerId, modelId);
  circuitMap.set(circuitKey(providerId, modelId), {
    cooldownUntil: 0,
    quotaErrorCount: prev.quotaErrorCount,
    successCount: prev.successCount + 1,
    lastError: undefined,
  });
}

function recordModelFailure(
  providerId: string,
  modelId: string,
  errMsg: string,
  retryAfterSec?: number
): void {
  const prev = getCircuitState(providerId, modelId);
  const lower = errMsg.toLowerCase();
  const isQuota =
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('quota');
  const isMissing =
    lower.includes('404') ||
    lower.includes('not found') ||
    lower.includes('decommissioned') ||
    lower.includes('does not exist');

  const cooldownMs = isMissing
    ? 15 * 60 * 1000
    : isQuota
      ? Math.max(60, retryAfterSec || 120) * 1000
      : 45 * 1000;

  circuitMap.set(circuitKey(providerId, modelId), {
    cooldownUntil: Date.now() + cooldownMs,
    quotaErrorCount: prev.quotaErrorCount + (isQuota ? 1 : 0),
    successCount: prev.successCount,
    lastError: errMsg.slice(0, 180),
  });
}

function isModelInCooldown(providerId: string, modelId: string): number {
  const st = getCircuitState(providerId, modelId);
  if (st.cooldownUntil <= Date.now()) return 0;
  return Math.max(1, Math.ceil((st.cooldownUntil - Date.now()) / 1000));
}

function detectModelFamily(modelId: string): string {
  const m = modelId.toLowerCase();
  if (m.includes('kimi') || m.includes('moonshot')) return 'kimi';
  if (m.includes('qwen')) return 'qwen';
  if (m.includes('deepseek')) return 'deepseek';
  if (m.includes('llama')) return 'llama';
  if (m.includes('gpt-oss')) return 'gpt_oss';
  if (m.includes('gemma')) return 'gemma';
  if (m.includes('mistral') || m.includes('codestral') || m.includes('devstral')) return 'mistral';
  if (m.includes('nemotron')) return 'nemotron';
  if (m.includes('glm')) return 'glm';
  if (m.includes('gpt-4')) return 'gpt';
  return 'other';
}

function scoreOpenModelCeiling(modelId: string, domain?: SpecialistDomain): number {
  const m = modelId.toLowerCase();
  if (
    m.includes('whisper') ||
    m.includes('guard') ||
    m.includes('tts') ||
    m.includes('embed') ||
    m.includes('safeguard') ||
    m.includes('orpheus')
  ) {
    return -100;
  }

  let score = 40;

  // Extrai escala de parametros aproximada (ex: 235b, 120b, 70b, 32b, 27b)
  const bMatch = m.match(/(\d+(?:\.\d+)?)b\b/);
  if (bMatch) {
    const billions = parseFloat(bMatch[1]);
    if (billions >= 200) score += 95;
    else if (billions >= 100) score += 84;
    else if (billions >= 65) score += 72;
    else if (billions >= 27) score += 56;
    else if (billions >= 14) score += 36;
    else score += 12;
  }

  // Bonus por familia e geracao de fronteira aberta (cobertura explicita Kimi K3/K2, Qwen, Llama, DeepSeek, GPT-OSS, Gemma)
  if (m.includes('kimi-k3.1') || m.includes('kimi-k3')) score += 96;
  else if (m.includes('kimi-k2.7') || m.includes('kimi-k2')) score += 88;
  else if (m.includes('kimi')) score += 74;

  if (
    m.includes('qwen4') ||
    m.includes('qwen3.8') ||
    m.includes('qwen3.5') ||
    m.includes('qwen3-coder-480b') ||
    m.includes('qwen3-235b') ||
    m.includes('qwen3-coder')
  ) {
    score += 94;
  } else if (m.includes('qwen3')) score += 66;
  else if (m.includes('qwen')) score += 48;

  if (m.includes('deepseek-v4') || m.includes('deepseek-r1')) score += 90;
  else if (m.includes('deepseek-v3')) score += 82;
  else if (m.includes('deepseek')) score += 62;

  if (m.includes('gpt-oss-120b')) score += 84;
  if (m.includes('llama-4-maverick')) score += 82;
  else if (m.includes('llama-4-scout')) score += 70;
  else if (m.includes('llama-3.3-70b')) score += 65;

  if (m.includes('gemma-4-31b')) score += 66;
  else if (m.includes('gemma-4-26b') || m.includes('gemma-3-27b')) score += 58;
  if (m.includes('mistral-large') || m.includes('codestral') || m.includes('devstral')) score += 68;
  if (m.includes('gpt-4.1-mini')) score += 55;

  // Ajuste por especialidade tecnica
  const isTech = domain === 'code_git' || domain === 'blender_3d';
  if (
    isTech &&
    (m.includes('coder') ||
      m.includes('codestral') ||
      m.includes('deepseek-r1') ||
      m.includes('kimi-k3') ||
      m.includes('kimi-k2') ||
      m.includes('qwen3'))
  ) {
    score += 14;
  }

  // Fallback automatico da OpenRouter sempre fica apos os modelos especificos descobertos
  if (m === 'openrouter/free') score = 20;

  return score;
}

const CURATED_GROQ_MODELS = [
  'openai/gpt-oss-120b',
  'moonshotai/kimi-k2-instruct',
  'meta-llama/llama-4-maverick-17b-128e-instruct',
  'meta-llama/llama-4-scout-17b-16e-instruct',
  'qwen/qwen3-32b',
  'llama-3.3-70b-versatile',
];

const CURATED_OPENROUTER_FREE = [
  'moonshotai/kimi-k2:free',
  'qwen/qwen3-235b-a22b:free',
  'qwen/qwen3-coder:free',
  'deepseek/deepseek-r1-0528:free',
  'deepseek/deepseek-chat-v3-0324:free',
  'meta-llama/llama-4-maverick:free',
  'google/gemma-4-31b-it:free',
  'openrouter/free',
];

const CURATED_GITHUB_MODELS = [
  'deepseek/DeepSeek-R1',
  'deepseek/DeepSeek-V3-0324',
  'meta/Llama-4-Maverick-17B-128E-Instruct-FP8',
  'openai/gpt-4.1-mini',
];

const CURATED_MISTRAL_MODELS = [
  'mistral-large-latest',
  'codestral-latest',
  'mistral-small-latest',
];

async function discoverOpenRouterFreeModels(
  forceRefresh = false
): Promise<Array<{ model: string; family: string; tierScore: number }>> {
  const cached = catalogCache.get('openrouter');
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < CATALOG_TTL_MS) {
    return cached.models;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5500);
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      data?: Array<{
        id?: string;
        pricing?: { prompt?: string; completion?: string };
      }>;
    };

    const rawList = Array.isArray(data.data) ? data.data : [];
    const freeIds = rawList
      .filter((item) => {
        if (!item?.id) return false;
        const pPrompt = item.pricing?.prompt !== undefined ? parseFloat(item.pricing.prompt) : NaN;
        const pComp =
          item.pricing?.completion !== undefined ? parseFloat(item.pricing.completion) : NaN;
        return (pPrompt === 0 && pComp === 0) || item.id.endsWith(':free');
      })
      .map((item) => String(item.id));

    const unique = Array.from(new Set([...freeIds, 'openrouter/free']));
    const ranked = unique
      .map((id) => ({
        model: id,
        family: detectModelFamily(id),
        tierScore: scoreOpenModelCeiling(id),
      }))
      .filter((x) => x.tierScore > 0)
      .sort((a, b) => b.tierScore - a.tierScore)
      .slice(0, 10);

    if (ranked.length > 0) {
      catalogCache.set('openrouter', { fetchedAt: Date.now(), models: ranked });
      return ranked;
    }
  } catch {
    // Usa fallback curado se rede falhar
  } finally {
    clearTimeout(timer);
  }

  const fallback = CURATED_OPENROUTER_FREE.map((id) => ({
    model: id,
    family: detectModelFamily(id),
    tierScore: scoreOpenModelCeiling(id),
  })).sort((a, b) => b.tierScore - a.tierScore);
  catalogCache.set('openrouter', { fetchedAt: Date.now(), models: fallback });
  return fallback;
}

async function discoverGroqModels(
  apiKey: string,
  forceRefresh = false
): Promise<Array<{ model: string; family: string; tierScore: number }>> {
  const cached = catalogCache.get('groq');
  if (!forceRefresh && cached && Date.now() - cached.fetchedAt < CATALOG_TTL_MS) {
    return cached.models;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch('https://api.groq.com/openai/v1/models', {
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as {
      data?: Array<{ id?: string; active?: boolean }>;
    };
    const ids = (Array.isArray(data.data) ? data.data : [])
      .filter((m) => m?.id && m.active !== false)
      .map((m) => String(m.id));

    const ranked = Array.from(new Set(ids))
      .map((id) => ({
        model: id,
        family: detectModelFamily(id),
        tierScore: scoreOpenModelCeiling(id),
      }))
      .filter((x) => x.tierScore >= 50)
      .sort((a, b) => b.tierScore - a.tierScore)
      .slice(0, 8);

    if (ranked.length > 0) {
      catalogCache.set('groq', { fetchedAt: Date.now(), models: ranked });
      return ranked;
    }
  } catch {
    // Fallback para lista curada do Groq
  } finally {
    clearTimeout(timer);
  }

  const fallback = CURATED_GROQ_MODELS.map((id) => ({
    model: id,
    family: detectModelFamily(id),
    tierScore: scoreOpenModelCeiling(id),
  })).sort((a, b) => b.tierScore - a.tierScore);
  catalogCache.set('groq', { fetchedAt: Date.now(), models: fallback });
  return fallback;
}

async function resolveExternalBench(params: {
  domain?: SpecialistDomain;
  preferredFamily?: PreferredOpenFamily;
  forceRefresh?: boolean;
  modelRankings?: ModelCategoryRanking[];
}): Promise<DiscoveredOpenModel[]> {
  const bench: DiscoveredOpenModel[] = [];
  const preferred = params.preferredFamily || 'auto';
  const rankingMap = new Map<string, ModelCategoryRanking>();
  if (Array.isArray(params.modelRankings)) {
    for (const r of params.modelRankings) {
      if (!params.domain || r.domain === params.domain) {
        rankingMap.set(r.modelId.toLowerCase(), r);
      }
    }
  }

  const applyScore = (modelId: string) => {
    const base = scoreOpenModelCeiling(modelId, params.domain);
    const fam = detectModelFamily(modelId);
    const bonus = preferred !== 'auto' && fam === preferred ? 200 : 0;
    const saved = rankingMap.get(modelId.toLowerCase());
    const rankingBonus = saved ? Math.min(180, Math.round(saved.score * 0.6)) : 0;
    return base + bonus + rankingBonus;
  };

  if (process.env.OPENROUTER_API_KEY) {
    const list = await discoverOpenRouterFreeModels(params.forceRefresh);
    for (const item of list) {
      bench.push({
        providerId: 'openrouter',
        providerName: 'OpenRouter :free',
        url: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: process.env.OPENROUTER_API_KEY,
        model: item.model,
        family: item.family,
        tierScore: applyScore(item.model),
        extraHeaders: { 'X-Title': 'Jarvis Command Center' },
      });
    }
  }

  if (process.env.GROQ_API_KEY) {
    const list = await discoverGroqModels(process.env.GROQ_API_KEY, params.forceRefresh);
    for (const item of list) {
      bench.push({
        providerId: 'groq',
        providerName: 'Groq Free LPU',
        url: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey: process.env.GROQ_API_KEY,
        model: item.model,
        family: item.family,
        tierScore: applyScore(item.model),
      });
    }
  }

  if (process.env.GITHUB_MODELS_TOKEN) {
    for (const id of CURATED_GITHUB_MODELS) {
      bench.push({
        providerId: 'github',
        providerName: 'GitHub Models',
        url: 'https://models.github.ai/inference/chat/completions',
        apiKey: process.env.GITHUB_MODELS_TOKEN,
        model: id,
        family: detectModelFamily(id),
        tierScore: applyScore(id),
      });
    }
  }

  if (process.env.MISTRAL_API_KEY) {
    for (const id of CURATED_MISTRAL_MODELS) {
      bench.push({
        providerId: 'mistral',
        providerName: 'Mistral Free',
        url: 'https://api.mistral.ai/v1/chat/completions',
        apiKey: process.env.MISTRAL_API_KEY,
        model: id,
        family: detectModelFamily(id),
        tierScore: applyScore(id),
      });
    }
  }

  // Ordena pelo teto real + histórico campeão por categoria
  return bench.sort((a, b) => b.tierScore - a.tierScore);
}

function buildModelTelemetryList(
  providerId: string,
  configured: boolean,
  items: Array<{ model: string; family: string; tierScore: number }>
): CloudModelTelemetry[] {
  return items.map((item) => {
    const st = getCircuitState(providerId, item.model);
    const rem = configured ? isModelInCooldown(providerId, item.model) : 0;
    return {
      id: item.model,
      family: item.family,
      tierScore: item.tierScore,
      status: !configured ? 'unconfigured' : rem > 0 ? 'cooldown' : 'ready',
      cooldownRemainingSec: rem,
      successCount: st.successCount,
      quotaErrorCount: st.quotaErrorCount,
    };
  });
}

function summarizeProviderCooldown(details: CloudModelTelemetry[], configured: boolean): {
  status: 'ready' | 'cooldown' | 'unconfigured';
  cooldownRemainingSec: number;
  activeCeilingModel?: string;
} {
  if (!configured) {
    return { status: 'unconfigured', cooldownRemainingSec: 0 };
  }
  const ready = details.filter((d) => d.status === 'ready');
  if (ready.length > 0) {
    return {
      status: 'ready',
      cooldownRemainingSec: 0,
      activeCeilingModel: ready[0].id,
    };
  }
  const minCooldown = details.reduce(
    (min, d) => (d.cooldownRemainingSec > 0 ? Math.min(min, d.cooldownRemainingSec) : min),
    details[0]?.cooldownRemainingSec || 60
  );
  return {
    status: 'cooldown',
    cooldownRemainingSec: minCooldown,
    activeCeilingModel: details[0]?.id,
  };
}

export async function getCloudProvidersStatus(forceRefresh = false): Promise<CloudProviderStatus[]> {
  const geminiConfigured = Boolean(process.env.GEMINI_API_KEY);
  const geminiModels = [
    { model: 'gemini-4-hydrogen', family: 'gemini', tierScore: 95 },
    { model: 'gemini-3.5-flash-lite', family: 'gemini', tierScore: 60 },
    { model: 'gemini-4-live', family: 'gemini', tierScore: 90 },
    { model: 'gemini-embedding-2', family: 'gemini', tierScore: 50 },
  ];
  const geminiDetails = buildModelTelemetryList('gemini', geminiConfigured, geminiModels);
  const geminiSum = summarizeProviderCooldown(geminiDetails, geminiConfigured);

  const groqConfigured = Boolean(process.env.GROQ_API_KEY);
  const groqItems = groqConfigured
    ? await discoverGroqModels(process.env.GROQ_API_KEY!, forceRefresh)
    : CURATED_GROQ_MODELS.map((id) => ({
        model: id,
        family: detectModelFamily(id),
        tierScore: scoreOpenModelCeiling(id),
      }));
  const groqDetails = buildModelTelemetryList('groq', groqConfigured, groqItems);
  const groqSum = summarizeProviderCooldown(groqDetails, groqConfigured);

  const orConfigured = Boolean(process.env.OPENROUTER_API_KEY);
  const orItems = await discoverOpenRouterFreeModels(forceRefresh);
  const orDetails = buildModelTelemetryList('openrouter', orConfigured, orItems);
  const orSum = summarizeProviderCooldown(orDetails, orConfigured);

  const mistralConfigured = Boolean(process.env.MISTRAL_API_KEY);
  const mistralItems = CURATED_MISTRAL_MODELS.map((id) => ({
    model: id,
    family: detectModelFamily(id),
    tierScore: scoreOpenModelCeiling(id),
  }));
  const mistralDetails = buildModelTelemetryList('mistral', mistralConfigured, mistralItems);
  const mistralSum = summarizeProviderCooldown(mistralDetails, mistralConfigured);

  const githubConfigured = Boolean(process.env.GITHUB_MODELS_TOKEN);
  const githubItems = CURATED_GITHUB_MODELS.map((id) => ({
    model: id,
    family: detectModelFamily(id),
    tierScore: scoreOpenModelCeiling(id),
  }));
  const githubDetails = buildModelTelemetryList('github', githubConfigured, githubItems);
  const githubSum = summarizeProviderCooldown(githubDetails, githubConfigured);

  const nowIso = new Date().toISOString();

  return [
    {
      id: 'gemini',
      name: 'Google Gemini (Núcleo Nativo)',
      configured: geminiConfigured,
      freeTierSummary: 'Voz ao vivo, busca web verificada, visão de tela, ferramentas do PC e embeddings.',
      envVarName: 'GEMINI_API_KEY',
      keySetupUrl: 'https://aistudio.google.com/apikey',
      setupHint: 'Já ativo nativamente no projeto AI Studio.',
      models: geminiDetails.map((d) => d.id),
      activeCeilingModel: geminiSum.activeCeilingModel,
      status: geminiSum.status,
      cooldownRemainingSec: geminiSum.cooldownRemainingSec,
      discoveredCount: geminiDetails.length,
      lastDiscoveredAt: nowIso,
      modelDetails: geminiDetails,
    },
    {
      id: 'openrouter',
      name: 'OpenRouter (:free Dinâmico)',
      configured: orConfigured,
      freeTierSummary: 'Descoberta automática em tempo real dos modelos gratuitos (Kimi K2/K3, Qwen3, DeepSeek, Llama 4, Gemma 4).',
      envVarName: 'OPENROUTER_API_KEY',
      keySetupUrl: 'https://openrouter.ai/settings/keys',
      setupHint: 'Entre no link, clique em Create Key, copie e cole como OPENROUTER_API_KEY em Settings > Secrets.',
      models: orDetails.slice(0, 6).map((d) => d.id),
      activeCeilingModel: orSum.activeCeilingModel,
      status: orSum.status,
      cooldownRemainingSec: orSum.cooldownRemainingSec,
      discoveredCount: orDetails.length,
      lastDiscoveredAt: catalogCache.get('openrouter')?.fetchedAt
        ? new Date(catalogCache.get('openrouter')!.fetchedAt).toISOString()
        : nowIso,
      modelDetails: orDetails,
    },
    {
      id: 'groq',
      name: 'Groq LPU Free Tier',
      configured: groqConfigured,
      freeTierSummary: 'Alta velocidade na nuvem para GPT-OSS-120B, Kimi K2, Llama 4 e Qwen3-32B.',
      envVarName: 'GROQ_API_KEY',
      keySetupUrl: 'https://console.groq.com/keys',
      setupHint: 'Acesse API Keys, clique em Create API Key, copie a chave gsk_... e cole em GROQ_API_KEY.',
      models: groqDetails.slice(0, 6).map((d) => d.id),
      activeCeilingModel: groqSum.activeCeilingModel,
      status: groqSum.status,
      cooldownRemainingSec: groqSum.cooldownRemainingSec,
      discoveredCount: groqDetails.length,
      lastDiscoveredAt: catalogCache.get('groq')?.fetchedAt
        ? new Date(catalogCache.get('groq')!.fetchedAt).toISOString()
        : nowIso,
      modelDetails: groqDetails,
    },
    {
      id: 'github',
      name: 'GitHub Models Sandbox',
      configured: githubConfigured,
      freeTierSummary: 'Sandbox gratuito para raciocínio pesado (DeepSeek-R1/V3, Llama 4) e geração de código.',
      envVarName: 'GITHUB_MODELS_TOKEN',
      keySetupUrl: 'https://github.com/settings/tokens',
      setupHint: 'Gere um token com permissão models:read (Fine-grained ou Classic) e cole em GITHUB_MODELS_TOKEN.',
      models: githubDetails.map((d) => d.id),
      activeCeilingModel: githubSum.activeCeilingModel,
      status: githubSum.status,
      cooldownRemainingSec: githubSum.cooldownRemainingSec,
      discoveredCount: githubDetails.length,
      lastDiscoveredAt: nowIso,
      modelDetails: githubDetails,
    },
    {
      id: 'mistral',
      name: 'Mistral La Plateforme (Free)',
      configured: mistralConfigured,
      freeTierSummary: 'Tier gratuito multilíngue e código (Mistral Large, Codestral e Mistral Small).',
      envVarName: 'MISTRAL_API_KEY',
      keySetupUrl: 'https://console.mistral.ai',
      setupHint: 'No console Mistral, abra API Keys, gere uma chave gratuita e cole em MISTRAL_API_KEY.',
      models: mistralDetails.map((d) => d.id),
      activeCeilingModel: mistralSum.activeCeilingModel,
      status: mistralSum.status,
      cooldownRemainingSec: mistralSum.cooldownRemainingSec,
      discoveredCount: mistralDetails.length,
      lastDiscoveredAt: nowIso,
      modelDetails: mistralDetails,
    },
  ];
}

export async function embedText(text: string): Promise<number[]> {
  const clean = text.trim().slice(0, 4000);
  if (!clean || !process.env.GEMINI_API_KEY) return [];
  try {
    const ai = getGeminiClient();
    const res = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: clean,
      config: { outputDimensionality: 128 },
    });
    const values = res.embeddings?.[0]?.values;
    if (!Array.isArray(values)) return [];
    return values.slice(0, 128).map((v) => Number(Number(v).toFixed(5)));
  } catch {
    return [];
  }
}

async function callOpenAiCompatibleProvider(
  spec: DiscoveredOpenModel,
  systemInstruction: string,
  messages: Array<{ role: 'user' | 'model'; text: string }>,
  jsonMode = false,
  timeoutMs = 8500,
  externalSignal?: AbortSignal
): Promise<{ text: string; providerLabel: string; modelId: string; providerId: string; latencyMs: number }> {
  const cooldown = isModelInCooldown(spec.providerId, spec.model);
  if (cooldown > 0) {
    throw new Error(`Cooldown 429 ativo (${cooldown}s restantes)`);
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();
  try {
    const formatted = [
      { role: 'system', content: systemInstruction },
      ...messages.map((m) => ({
        role: m.role === 'model' ? 'assistant' : 'user',
        content: m.text,
      })),
    ];

    const payload: Record<string, unknown> = {
      model: spec.model,
      messages: formatted,
      temperature: jsonMode ? 0.2 : 0.45,
    };
    if (jsonMode) {
      payload.response_format = { type: 'json_object' };
    }

    const res = await fetch(spec.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${spec.apiKey}`,
        ...(spec.extraHeaders || {}),
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const retryAfterHeader = Number(res.headers.get('retry-after') || 0);
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string };
    };
    if (!res.ok) {
      const errMsg = data.error?.message || `HTTP ${res.status} em ${spec.providerName} (${spec.model})`;
      recordModelFailure(
        spec.providerId,
        spec.model,
        `HTTP ${res.status} ${errMsg}`,
        Number.isFinite(retryAfterHeader) && retryAfterHeader > 0 ? retryAfterHeader : undefined
      );
      throw new Error(errMsg);
    }
    const text = data.choices?.[0]?.message?.content?.trim() || '';
    if (!text) {
      recordModelFailure(spec.providerId, spec.model, 'Resposta vazia');
      throw new Error(`Resposta vazia de ${spec.model}`);
    }
    recordModelSuccess(spec.providerId, spec.model);
    const shortModel = spec.model.replace(/:free$/i, '').split('/').pop() || spec.model;
    return {
      text,
      providerLabel: `${spec.providerName} (${shortModel})`,
      modelId: spec.model,
      providerId: spec.providerId,
      latencyMs: Date.now() - startedAt,
    };
  } catch (err) {
    const isCancelledByWinner = externalSignal?.aborted && !controller.signal.reason;
    if (!isCancelledByWinner && err instanceof Error && !err.message.startsWith('Cooldown 429')) {
      recordModelFailure(spec.providerId, spec.model, err.message);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

async function raceOpenModelsParallel(params: {
  candidates: DiscoveredOpenModel[];
  systemInstruction: string;
  messages: Array<{ role: 'user' | 'model'; text: string }>;
  jsonMode?: boolean;
  maxParallel?: number;
  timeoutMs?: number;
  externalSignal?: AbortSignal;
}): Promise<{
  text: string;
  providerLabel: string;
  modelId: string;
  providerId: string;
  latencyMs: number;
} | null> {
  const ready = params.candidates
    .filter((ext) => isModelInCooldown(ext.providerId, ext.model) === 0)
    .slice(0, params.maxParallel ?? 3);

  if (ready.length === 0) return null;

  const raceControllers = ready.map(() => new AbortController());
  const onParentAbort = () => raceControllers.forEach((c) => c.abort());
  if (params.externalSignal) {
    if (params.externalSignal.aborted) return null;
    params.externalSignal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const attempts = ready.map((spec, idx) =>
      callOpenAiCompatibleProvider(
        spec,
        params.systemInstruction,
        params.messages,
        Boolean(params.jsonMode),
        params.timeoutMs ?? 8500,
        raceControllers[idx].signal
      ).then((res) => {
        raceControllers.forEach((ctrl, j) => {
          if (j !== idx) ctrl.abort();
        });
        return res;
      })
    );
    return await Promise.any(attempts);
  } catch {
    return null;
  } finally {
    if (params.externalSignal) {
      params.externalSignal.removeEventListener('abort', onParentAbort);
    }
  }
}

export async function runIdleBenchmarkProbe(domain: SpecialistDomain): Promise<{
  tested: boolean;
  domain: SpecialistDomain;
  modelId?: string;
  providerId?: string;
  providerLabel?: string;
  latencyMs?: number;
  succeeded?: boolean;
}> {
  const bench = await resolveExternalBench({ domain, preferredFamily: 'auto' });
  const candidate = bench.find((m) => isModelInCooldown(m.providerId, m.model) === 0);
  if (!candidate) {
    return { tested: false, domain };
  }
  const startedAt = Date.now();
  try {
    const res = await callOpenAiCompatibleProvider(
      candidate,
      'Teste rápido de latência. Responda apenas OK.',
      [{ role: 'user', text: 'Responda apenas OK.' }],
      false,
      5000
    );
    return {
      tested: true,
      domain,
      modelId: res.modelId,
      providerId: res.providerId,
      providerLabel: res.providerLabel,
      latencyMs: res.latencyMs,
      succeeded: true,
    };
  } catch {
    return {
      tested: true,
      domain,
      modelId: candidate.model,
      providerId: candidate.providerId,
      providerLabel: candidate.providerName,
      latencyMs: Date.now() - startedAt,
      succeeded: false,
    };
  }
}

export function isQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('RESOURCE_EXHAUSTED') || msg.includes('"code":429') || msg.includes('429');
}

function isFailoverError(err: unknown): boolean {
  if (isQuotaError(err)) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /503|UNAVAILABLE|high demand|overloaded|502|504|temporarily unavailable/i.test(msg);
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

function stripJsonFences(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return cleaned.slice(firstBrace, lastBrace + 1);
  }
  return cleaned;
}

const FAMILY_DISPLAY_NAME: Record<PreferredOpenFamily | 'gemini' | 'mistral', string> = {
  auto: 'Automático',
  kimi: 'Kimi (Moonshot)',
  qwen: 'Qwen',
  deepseek: 'DeepSeek',
  llama: 'Llama (Meta)',
  gpt_oss: 'GPT-OSS',
  gemini: 'Gemini 4 Hydrogen',
  mistral: 'Mistral',
};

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

function formatOpenModelShortName(ext: DiscoveredOpenModel): string {
  const shortModel = ext.model.replace(/:free$/i, '').split('/').pop() || ext.model;
  return `${ext.providerName} (${shortModel})`;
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
  if (!executorWasGemini && process.env.GEMINI_API_KEY && isModelInCooldown('gemini', 'gemini-4-hydrogen') === 0) {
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
  const ai = getGeminiClient();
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
      const geminiReady = Boolean(process.env.GEMINI_API_KEY) && isModelInCooldown('gemini', 'gemini-4-hydrogen') === 0;

      const bestOpen = readyUnchained[0] || null;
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

  // Se o usuario recusou a troca e insistiu na familia pedida, prioriza apenas ela (se configurada)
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
    !requiresNativeGeminiTools &&
    ((params.overrideDecision === 'accept_switch' && params.overrideTargetFamily !== 'gemini') ||
      (params.overrideDecision === 'keep_requested' && benchFamilyFilter !== 'auto') ||
      (routingPriority === 'open_ceiling_first' && isHeavyCeilingTask) ||
      (routingPriority === 'auto_domain' && isHeavyCeilingTask) ||
      (routingPriority === 'gemini_first' && mode === 'multi_ai'));

  if (
    complexityTier === 'trivial_quick' &&
    !requiresNativeGeminiTools &&
    !explicitAsk.family &&
    !params.overrideDecision
  ) {
    if (routingPriority === 'open_ceiling_first' && externalBench.length > 0) {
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

export async function critiqueBlenderPreviewRender(params: {
  goal: string;
  previewImageBase64: string;
  currentScript: string;
}): Promise<{
  passed: boolean;
  visualScore: number;
  issues: string;
  fixGuidance: string;
}> {
  const ai = getGeminiClient();
  const promptText = `Você é o inspetor visual 3D do Jarvis avaliando um render prévio headless (640x360) gerado pelo Blender.
Objetivo pedido pelo usuário: "${params.goal.slice(0, 600)}"
Resumo do script executado (trecho final):
${params.currentScript.slice(-1400)}

Avalie a imagem renderizada com rigor:
1. Os objetos descritos no objetivo estão presentes e visíveis no quadro da câmera?
2. Há peças desconectadas/flutuantes fora de lugar, câmera apontando para o vazio, cena totalmente escura/preta, ou erro óbvio de proporção?
3. Os materiais/cores e iluminação básica estão legíveis?

Responda em JSON estrito:
- passed: true se estiver coerente, visível e pronto para abrir ao usuário; false se precisar correção geométrica/câmera/iluminação.
- visualScore: nota inteira de 0 a 10.
- issues: descrição curta em português do que está bom ou o que precisa ajustar.
- fixGuidance: instrução técnica exata em bpy caso passed=false (ex: ajustar posição da câmera, reposicionar malha, adicionar luz).`;

  const runModel = async (model: string) =>
    ai.models.generateContent({
      model,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: 'image/png',
              data: params.previewImageBase64,
            },
          },
          { text: promptText },
        ],
      },
      config: {
        ...(model === 'gemini-4-hydrogen'
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } }
          : {}),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            passed: { type: Type.BOOLEAN },
            visualScore: { type: Type.INTEGER },
            issues: { type: Type.STRING },
            fixGuidance: { type: Type.STRING },
          },
          required: ['passed', 'visualScore', 'issues', 'fixGuidance'],
        },
      },
    });

  let resp: GenerateContentResponse;
  try {
    resp = await runModel('gemini-4-hydrogen');
    recordModelSuccess('gemini', 'gemini-4-hydrogen');
  } catch (err) {
    recordModelFailure('gemini', 'gemini-4-hydrogen', err instanceof Error ? err.message : String(err));
    if (!isFailoverError(err)) throw err;
    await new Promise((r) => setTimeout(r, 700));
    try {
      resp = await runModel('gemini-3.5-flash-lite');
      recordModelSuccess('gemini', 'gemini-3.5-flash-lite');
    } catch (err2) {
      recordModelFailure('gemini', 'gemini-3.5-flash-lite', err2 instanceof Error ? err2.message : String(err2));
      if (isFailoverError(err2)) {
        throw new QuotaExhaustedBenchError('Cota esgotada ou indisponibilidade momentânea durante inspeção visual do render Blender.');
      }
      throw err2;
    }
  }

  const parsed = JSON.parse(stripJsonFences(resp.text || '{}')) as {
    passed?: boolean;
    visualScore?: number;
    issues?: string;
    fixGuidance?: string;
  };

  return {
    passed: Boolean(parsed.passed),
    visualScore: typeof parsed.visualScore === 'number' ? parsed.visualScore : 6,
    issues: String(parsed.issues || 'Render avaliado.'),
    fixGuidance: String(parsed.fixGuidance || ''),
  };
}

export async function planOrFixMissionStep(params: {
  title: string;
  goal: string;
  missionType: MissionType;
  workspaceFolder: 'Jarvis_Workspace' | 'Projetos';
  targetFileName: string;
  cycle: number;
  maxCycles: number;
  previousScript: string;
  lastStderr?: string;
  lastStdout?: string;
  lastCritique?: string;
  skillsSummary?: string;
  cognitiveMode?: CognitiveMode;
  openRoutingPriority?: OpenRoutingPriority;
  preferredOpenFamily?: PreferredOpenFamily;
}): Promise<{
  script: string;
  verifyCommand?: string;
  summary: string;
  providerLabel: string;
}> {
  const domain: SpecialistDomain =
    params.missionType === 'blender_3d' ? 'blender_3d' : 'code_git';
  const routingPriority: OpenRoutingPriority = params.openRoutingPriority || 'open_ceiling_first';
  const preferredFamily: PreferredOpenFamily = params.preferredOpenFamily || 'auto';

  const stderrSlice = (params.lastStderr || '').slice(-1800);
  const stdoutSlice = (params.lastStdout || '').slice(-900);

  const systemPrompt = `Você é o núcleo engenheiro autônomo do Jarvis operando em modo de autocorreção controlada (Ciclo ${params.cycle}/${params.maxCycles}).
Retorne APENAS um objeto JSON válido com as chaves:
{
  "script": "código completo corrigido e executável",
  "verifyCommand": "comando de verificação quando code_workspace (opcional)",
  "summary": "resumo curto em português do que foi corrigido ou gerado"
}
Regras técnicas:
- Para blender_3d: escreva Python puro compatível com Blender 3.x/4.x usando bpy/bmesh, criando objetos limpos, câmera apontando para a origem/modelo, iluminação funcional e materiais Principled BSDF. Não use input() nem popups.
- Para code_workspace: escreva código completo e limpo para o arquivo "${params.targetFileName}" dentro de "${params.workspaceFolder}".`;

  const skillsNote = params.skillsSummary
    ? `\nSKILLS VALIDADAS ANTERIORMENTE (reaproveite boas práticas se útil):\n${params.skillsSummary.slice(0, 1200)}`
    : '';

  const userPrompt = `Missão: ${params.title}
Tipo: ${params.missionType}
Pasta sandbox autorizada: ${params.workspaceFolder}/${params.targetFileName}
Objetivo do usuário: ${params.goal}
${skillsNote}

Código da tentativa anterior:
\`\`\`
${params.previousScript.slice(-4500)}
\`\`\`

${stderrSlice ? `Erro/Stderr capturado (trecho final):\n\`\`\`\n${stderrSlice}\n\`\`\`` : ''}
${stdoutSlice ? `Stdout relevante:\n\`\`\`\n${stdoutSlice}\n\`\`\`` : ''}
${params.lastCritique ? `Crítica da inspeção anterior:\n${params.lastCritique}` : ''}

Corrija exatamente os erros ou problemas visuais apontados e devolva o código completo atualizado no JSON.`;

  const externalBench = await resolveExternalBench({
    domain,
    preferredFamily,
  });

  const preferOpenFirst =
    routingPriority !== 'gemini_first' || params.cognitiveMode === 'multi_ai';

  if (preferOpenFirst && externalBench.length > 0) {
    for (const ext of externalBench) {
      if (isModelInCooldown(ext.providerId, ext.model) > 0) continue;
      try {
        const res = await callOpenAiCompatibleProvider(
          ext,
          systemPrompt,
          [{ role: 'user', text: userPrompt }],
          true
        );
        const parsed = JSON.parse(stripJsonFences(res.text)) as {
          script?: string;
          verifyCommand?: string;
          summary?: string;
        };
        if (parsed.script && parsed.script.trim().length > 20) {
          return {
            script: parsed.script.trim(),
            verifyCommand: parsed.verifyCommand ? String(parsed.verifyCommand) : undefined,
            summary: String(parsed.summary || 'Script corrigido pelo especialista Multi-IA.'),
            providerLabel: res.providerLabel,
          };
        }
      } catch {
        // Fallback para proximo modelo ou Gemini
      }
    }
  }

  const ai = getGeminiClient();
  const callGeminiPatch = async (model: string) =>
    ai.models.generateContent({
      model,
      contents: userPrompt,
      config: {
        systemInstruction: systemPrompt,
        ...(model === 'gemini-4-hydrogen'
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } }
          : {}),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            script: { type: Type.STRING },
            verifyCommand: { type: Type.STRING },
            summary: { type: Type.STRING },
          },
          required: ['script', 'summary'],
        },
      },
    });

  let resp: GenerateContentResponse | null = null;
  let usedLabel = 'Gemini 4 Hydrogen';

  try {
    resp = await callGeminiPatch('gemini-4-hydrogen');
    recordModelSuccess('gemini', 'gemini-4-hydrogen');
  } catch (err) {
    recordModelFailure('gemini', 'gemini-4-hydrogen', err instanceof Error ? err.message : String(err));
    if (!isQuotaError(err)) throw err;
    await new Promise((r) => setTimeout(r, 800));
    try {
      usedLabel = 'Gemini 3.5 Flash Lite (Failover)';
      resp = await callGeminiPatch('gemini-3.5-flash-lite');
      recordModelSuccess('gemini', 'gemini-3.5-flash-lite');
    } catch (err2) {
      recordModelFailure('gemini', 'gemini-3.5-flash-lite', err2 instanceof Error ? err2.message : String(err2));
      if (!isQuotaError(err2)) throw err2;
      for (const ext of externalBench) {
        if (isModelInCooldown(ext.providerId, ext.model) > 0) continue;
        try {
          const res = await callOpenAiCompatibleProvider(
            ext,
            systemPrompt,
            [{ role: 'user', text: userPrompt }],
            true
          );
          const parsed = JSON.parse(stripJsonFences(res.text)) as {
            script?: string;
            verifyCommand?: string;
            summary?: string;
          };
          if (parsed.script && parsed.script.trim().length > 20) {
            return {
              script: parsed.script.trim(),
              verifyCommand: parsed.verifyCommand ? String(parsed.verifyCommand) : undefined,
              summary: String(parsed.summary || 'Script corrigido em failover.'),
              providerLabel: `${res.providerLabel} (Failover)`,
            };
          }
        } catch {
          // Segue para o proximo
        }
      }
      throw new QuotaExhaustedBenchError();
    }
  }

  const parsed = JSON.parse(stripJsonFences(resp.text || '{}')) as {
    script?: string;
    verifyCommand?: string;
    summary?: string;
  };

  return {
    script: (parsed.script || params.previousScript).trim(),
    verifyCommand: parsed.verifyCommand ? String(parsed.verifyCommand) : undefined,
    summary: String(parsed.summary || 'Correção aplicada para novo ciclo.'),
    providerLabel: usedLabel,
  };
}

export async function distillSkillFromMission(params: {
  title: string;
  goal: string;
  missionType: MissionType;
  validatedScript: string;
}): Promise<{
  title: string;
  domain: SkillDomain;
  summary: string;
  validatedScript: string;
}> {
  const domain: SkillDomain = params.missionType === 'blender_3d' ? 'blender' : 'code';
  const fallback = {
    title: params.title.slice(0, 110),
    domain,
    summary: `Habilidade validada com êxito para: ${params.goal.slice(0, 480)}`,
    validatedScript: params.validatedScript.slice(0, 5800),
  };

  if (!process.env.GEMINI_API_KEY) return fallback;
  try {
    const ai = getGeminiClient();
    const res = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: `Resuma esta solução validada (código de saída 0) para futura reutilização na Skill Library do Jarvis.
Título original: ${params.title}
Objetivo: ${params.goal.slice(0, 400)}
Trecho do código validado:
${params.validatedScript.slice(0, 2000)}`,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            summary: { type: Type.STRING },
          },
          required: ['title', 'summary'],
        },
      },
    });
    const parsed = JSON.parse(stripJsonFences(res.text || '{}')) as {
      title?: string;
      summary?: string;
    };
    return {
      title: String(parsed.title || fallback.title).slice(0, 115),
      domain,
      summary: String(parsed.summary || fallback.summary).slice(0, 580),
      validatedScript: params.validatedScript.slice(0, 5800),
    };
  } catch {
    return fallback;
  }
}
