import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import type {
  CloudModelTelemetry,
  CloudProviderStatus,
  CognitiveMode,
  ModelCategoryRanking,
  PreferredOpenFamily,
  SpecialistDomain,
} from '../types/jarvis.ts';

export class QuotaExhaustedBenchError extends Error {
  constructor(message = 'Cota temporariamente esgotada em toda a bancada gratuita configurada.') {
    super(message);
    this.name = 'QuotaExhaustedBenchError';
  }
}

function parseDotEnvKey(filePath: string, keyNames: string[]): string {
  try {
    if (!fs.existsSync(filePath)) return '';
    const raw = fs.readFileSync(filePath, 'utf8');
    const lines = raw.split(/\r?\n/);
    for (const keyName of keyNames) {
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx <= 0) continue;
        const k = trimmed.slice(0, eqIdx).trim().replace(/^export\s+/, '');
        if (k !== keyName) continue;
        let val = trimmed.slice(eqIdx + 1).trim();
        if (
          (val.startsWith('"') && val.endsWith('"')) ||
          (val.startsWith("'") && val.endsWith("'"))
        ) {
          val = val.slice(1, -1);
        }
        val = val.trim();
        if (val) return val;
      }
    }
  } catch {
    // Arquivo .env opcional
  }
  return '';
}

function getLocalConfigPaths(): string[] {
  return [
    path.resolve(process.cwd(), '.jarvis-gemini.json'),
    path.resolve(process.cwd(), '.jarvis-agent-config.json'),
    path.resolve(os.homedir(), '.jarvis-gemini.json'),
    path.resolve(os.homedir(), '.jarvis-agent-config.json'),
  ];
}

function readLocalConfigField(jsonKeys: string[]): string {
  for (const cfgPath of getLocalConfigPaths()) {
    try {
      if (!fs.existsSync(cfgPath)) continue;
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Record<string, unknown>;
      for (const key of jsonKeys) {
        const val = parsed[key];
        if (typeof val === 'string' && val.trim().length > 8) {
          return val.trim();
        }
      }
    } catch {
      // Ignora JSON invalido/ausente
    }
  }
  return '';
}

export function resolveUnifiedSecretKey(envNames: string[], jsonKeys: string[] = []): string {
  for (const name of envNames) {
    const val = process.env[name];
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }

  for (const envFile of [
    path.resolve(process.cwd(), '.env.local'),
    path.resolve(process.cwd(), '.env'),
  ]) {
    const found = parseDotEnvKey(envFile, envNames);
    if (found) return found;
  }

  if (jsonKeys.length > 0) {
    return readLocalConfigField(jsonKeys);
  }
  return '';
}

export function resolveGeminiApiKey(): string {
  return resolveUnifiedSecretKey(
    ['GEMINI_API_KEY', 'API_KEY', 'GOOGLE_API_KEY', 'GOOGLE_GEMINI_API_KEY'],
    ['geminiApiKey', 'apiKey', 'GEMINI_API_KEY']
  );
}

export function resolveExternalProviderKeys(): {
  openrouter: string;
  groq: string;
  github: string;
  mistral: string;
} {
  return {
    openrouter: resolveUnifiedSecretKey(['OPENROUTER_API_KEY'], ['openrouterApiKey', 'OPENROUTER_API_KEY']),
    groq: resolveUnifiedSecretKey(['GROQ_API_KEY'], ['groqApiKey', 'GROQ_API_KEY']),
    github: resolveUnifiedSecretKey(['GITHUB_MODELS_TOKEN'], ['githubModelsToken', 'GITHUB_MODELS_TOKEN']),
    mistral: resolveUnifiedSecretKey(['MISTRAL_API_KEY'], ['mistralApiKey', 'MISTRAL_API_KEY']),
  };
}

export function isGeminiConfigured(): boolean {
  return Boolean(resolveGeminiApiKey());
}

export function getOptionalGeminiClient(): GoogleGenAI | null {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export function getGeminiClient(): GoogleGenAI {
  const client = getOptionalGeminiClient();
  if (!client) {
    throw new Error(
      'Chave Gemini não configurada no servidor (defina GEMINI_API_KEY ou API_KEY em Settings > Secrets ou no .env).'
    );
  }
  return client;
}

export function getLiveGeminiClient(): GoogleGenAI | null {
  const apiKey = resolveGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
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

interface ModelCircuitState {
  cooldownUntil: number;
  quotaErrorCount: number;
  successCount: number;
  lastError?: string;
}

export interface DiscoveredOpenModel {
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

export function recordModelSuccess(providerId: string, modelId: string): void {
  const prev = getCircuitState(providerId, modelId);
  circuitMap.set(circuitKey(providerId, modelId), {
    cooldownUntil: 0,
    quotaErrorCount: prev.quotaErrorCount,
    successCount: prev.successCount + 1,
    lastError: undefined,
  });
}

export function recordModelFailure(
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

export function isModelInCooldown(providerId: string, modelId: string): number {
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

export async function resolveExternalBench(params: {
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

  const keys = resolveExternalProviderKeys();

  if (keys.openrouter) {
    const list = await discoverOpenRouterFreeModels(params.forceRefresh);
    for (const item of list) {
      bench.push({
        providerId: 'openrouter',
        providerName: 'OpenRouter :free',
        url: 'https://openrouter.ai/api/v1/chat/completions',
        apiKey: keys.openrouter,
        model: item.model,
        family: item.family,
        tierScore: applyScore(item.model),
        extraHeaders: { 'X-Title': 'Jarvis Command Center' },
      });
    }
  }

  if (keys.groq) {
    const list = await discoverGroqModels(keys.groq, params.forceRefresh);
    for (const item of list) {
      bench.push({
        providerId: 'groq',
        providerName: 'Groq Free LPU',
        url: 'https://api.groq.com/openai/v1/chat/completions',
        apiKey: keys.groq,
        model: item.model,
        family: item.family,
        tierScore: applyScore(item.model),
      });
    }
  }

  if (keys.github) {
    for (const id of CURATED_GITHUB_MODELS) {
      bench.push({
        providerId: 'github',
        providerName: 'GitHub Models',
        url: 'https://models.github.ai/inference/chat/completions',
        apiKey: keys.github,
        model: id,
        family: detectModelFamily(id),
        tierScore: applyScore(id),
      });
    }
  }

  if (keys.mistral) {
    for (const id of CURATED_MISTRAL_MODELS) {
      bench.push({
        providerId: 'mistral',
        providerName: 'Mistral Free',
        url: 'https://api.mistral.ai/v1/chat/completions',
        apiKey: keys.mistral,
        model: id,
        family: detectModelFamily(id),
        tierScore: applyScore(id),
      });
    }
  }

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
  const geminiConfigured = isGeminiConfigured();
  const geminiModels = [
    { model: 'gemini-4-hydrogen', family: 'gemini', tierScore: 95 },
    { model: 'gemini-3.5-flash-lite', family: 'gemini', tierScore: 60 },
    { model: 'gemini-4-live', family: 'gemini', tierScore: 90 },
    { model: 'gemini-embedding-2', family: 'gemini', tierScore: 50 },
  ];
  const geminiDetails = buildModelTelemetryList('gemini', geminiConfigured, geminiModels);
  const geminiSum = summarizeProviderCooldown(geminiDetails, geminiConfigured);

  const extKeys = resolveExternalProviderKeys();
  const groqConfigured = Boolean(extKeys.groq);
  const groqItems = groqConfigured
    ? await discoverGroqModels(extKeys.groq, forceRefresh)
    : CURATED_GROQ_MODELS.map((id) => ({
        model: id,
        family: detectModelFamily(id),
        tierScore: scoreOpenModelCeiling(id),
      }));
  const groqDetails = buildModelTelemetryList('groq', groqConfigured, groqItems);
  const groqSum = summarizeProviderCooldown(groqDetails, groqConfigured);

  const orConfigured = Boolean(extKeys.openrouter);
  const orItems = await discoverOpenRouterFreeModels(forceRefresh);
  const orDetails = buildModelTelemetryList('openrouter', orConfigured, orItems);
  const orSum = summarizeProviderCooldown(orDetails, orConfigured);

  const mistralConfigured = Boolean(extKeys.mistral);
  const mistralItems = CURATED_MISTRAL_MODELS.map((id) => ({
    model: id,
    family: detectModelFamily(id),
    tierScore: scoreOpenModelCeiling(id),
  }));
  const mistralDetails = buildModelTelemetryList('mistral', mistralConfigured, mistralItems);
  const mistralSum = summarizeProviderCooldown(mistralDetails, mistralConfigured);

  const githubConfigured = Boolean(extKeys.github);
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
  if (!clean || !isGeminiConfigured()) return [];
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

export async function callOpenAiCompatibleProvider(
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

export async function raceOpenModelsParallel(params: {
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

export function isFailoverError(err: unknown): boolean {
  if (isQuotaError(err)) return true;
  const msg = err instanceof Error ? err.message : String(err);
  return /503|UNAVAILABLE|high demand|overloaded|502|504|temporarily unavailable/i.test(msg);
}

export function stripJsonFences(raw: string): string {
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

export const FAMILY_DISPLAY_NAME: Record<PreferredOpenFamily | 'gemini' | 'mistral', string> = {
  auto: 'Automático',
  kimi: 'Kimi (Moonshot)',
  qwen: 'Qwen',
  deepseek: 'DeepSeek',
  llama: 'Llama (Meta)',
  gpt_oss: 'GPT-OSS',
  gemini: 'Gemini 4 Hydrogen',
  mistral: 'Mistral',
};

export function formatOpenModelShortName(ext: DiscoveredOpenModel): string {
  const shortModel = ext.model.replace(/:free$/i, '').split('/').pop() || ext.model;
  return `${ext.providerName} (${shortModel})`;
}
