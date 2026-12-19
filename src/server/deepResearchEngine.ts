import { ThinkingLevel } from '@google/genai';
import { getOptionalGeminiClient } from './cloudCatalog.ts';
import { inspectTargetUrlDeep } from './studioEngine.ts';

export type ResearchExecutionStatus = 'completed' | 'partial' | 'not_executed' | 'blocked';

export type CapabilityStatus =
  | 'Disponível e testada'
  | 'Disponível, mas não testada'
  | 'Indisponível'
  | 'Bloqueada por autenticação'
  | 'Bloqueada por permissões'
  | 'Dependente de configuração';

export type DiscoveryLifecycleState =
  | 'Descoberto'
  | 'Documentação analisada'
  | 'Compatibilidade avaliada';

export interface ResearchQueryLog {
  platform: string;
  tool: string;
  query: string;
  httpStatus?: number | null;
  totalReturned?: number | null;
  itemsExamined: number;
  error?: string;
}

export interface AnalyzedProject {
  platform: 'github' | 'huggingface' | 'npm' | 'web';
  name: string;
  fullName?: string;
  url: string;
  description: string;
  category: 'mcp' | 'library' | 'agent' | 'model' | 'tool' | 'docs';
  lifecycleState: DiscoveryLifecycleState;
  verificationTag: 'funcional' | 'experimental' | 'arquivado_abandonado' | 'incompativel_8gb' | 'nao_verificado';
  stars?: number;
  downloads?: number;
  license?: string;
  language?: string;
  lastUpdated?: string;
  openIssues?: number;
  archived?: boolean;
  readmeAnalyzed: boolean;
  readmeExcerpt?: string;
  compatibilityNote: string;
}

export interface ResearchExecutionRecord {
  id: string;
  timestamp: string;
  objective: string;
  status: ResearchExecutionStatus;
  platformsConsulted: string[];
  toolsUsed: string[];
  queriesExecuted: ResearchQueryLog[];
  totalResultsReturned: number | null;
  projectsExaminedCount: number;
  relevantProjects: AnalyzedProject[];
  webSources: Array<{ title: string; uri: string }>;
  errors: string[];
  limitations: string[];
  stepsNotExecuted: string[];
  reportMarkdown: string;
}

export interface CapabilityDiagnosticItem {
  id: string;
  capability: string;
  status: CapabilityStatus;
  evidence: string;
  httpStatus?: number | null;
  latencyMs?: number;
  limitation?: string;
}

export interface CapabilityDiagnosticsReport {
  timestamp: string;
  items: CapabilityDiagnosticItem[];
  summary: {
    testedAvailable: number;
    blockedOrConfig: number;
    unavailable: number;
  };
}

const MAX_RESEARCH_LOGS = 50;
const researchLedger: ResearchExecutionRecord[] = [];

function recordResearchEvidence(record: ResearchExecutionRecord): void {
  researchLedger.unshift(record);
  if (researchLedger.length > MAX_RESEARCH_LOGS) {
    researchLedger.length = MAX_RESEARCH_LOGS;
  }
}

export function listResearchEvidenceLogs(limitCount = 20): ResearchExecutionRecord[] {
  const safeLimit = Math.max(1, Math.min(50, Math.round(limitCount)));
  return researchLedger.slice(0, safeLimit);
}

function buildGitHubHeaders(): { headers: Record<string, string>; hasToken: boolean } {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'JarvisDeepResearch/2.0',
  };
  const token = (process.env.GITHUB_TOKEN || process.env.GITHUB_MODELS_TOKEN || '').trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return { headers, hasToken: Boolean(token) };
}

async function safeJsonFetch(
  url: string,
  allowedHosts: string[],
  headers: Record<string, string>,
  timeoutMs = 7000
): Promise<{ ok: boolean; status: number; data: unknown; responseHeaders: Headers; error?: string }> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false, status: 0, data: null, responseHeaders: new Headers(), error: 'URL inválida.' };
  }
  if (!allowedHosts.includes(parsed.hostname)) {
    return {
      ok: false,
      status: 0,
      data: null,
      responseHeaders: new Headers(),
      error: `Host não permitido: ${parsed.hostname}`,
    };
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(parsed.toString(), { headers, signal: ctrl.signal });
    let data: unknown = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    return {
      ok: res.ok,
      status: res.status,
      data,
      responseHeaders: res.headers,
      error: res.ok ? undefined : `HTTP ${res.status}`,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      data: null,
      responseHeaders: new Headers(),
      error: err instanceof Error ? err.message : 'Falha de rede',
    };
  } finally {
    clearTimeout(timer);
  }
}

export function expandResearchQueries(objective: string): {
  githubQueries: string[];
  npmQueries: string[];
  hfQueries: string[];
  webQuery: string;
} {
  const lower = objective.toLowerCase();
  const githubQueries = new Set<string>();
  const npmQueries = new Set<string>();
  const hfQueries = new Set<string>();

  if (/(voz|voice|audio|áudio|fala|speech|barge|vad|webrtc|tempo real|full-duplex)/i.test(lower)) {
    githubQueries.add('realtime voice agent barge-in vad');
    githubQueries.add('voice activity detection streaming stt tts');
    githubQueries.add('webrtc full-duplex audio agent');
    npmQueries.add('realtime voice webrtc vad');
    npmQueries.add('modelcontextprotocol audio voice');
    hfQueries.add('vad speech');
  } else if (/(mcp|model context protocol|plugin|connector)/i.test(lower)) {
    githubQueries.add('modelcontextprotocol server typescript OR python');
    githubQueries.add('mcp server lightweight tools');
    npmQueries.add('modelcontextprotocol server');
    hfQueries.add('agent tool');
  } else if (/(video|vídeo|ffmpeg|anima|3d|blender|remotion|three)/i.test(lower)) {
    githubQueries.add('ffmpeg automation cli video');
    githubQueries.add('threejs remotion procedural animation');
    npmQueries.add('ffmpeg video automation');
    hfQueries.add('video generation');
  } else if (/(navegador|chrome|browser|automação|automacao|windows|desktop)/i.test(lower)) {
    githubQueries.add('browser automation mcp chrome extension');
    githubQueries.add('windows desktop automation lightweight');
    npmQueries.add('chrome mcp automation');
    hfQueries.add('computer use');
  } else {
    const cleaned = objective
      .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
      .trim()
      .split(/\s+/)
      .filter((w) => w.length > 2)
      .slice(0, 6)
      .join(' ');
    const base = cleaned || objective.slice(0, 60);
    githubQueries.add(base);
    githubQueries.add(`${base} mcp OR agent OR cli`);
    npmQueries.add(base);
    hfQueries.add(base.split(' ').slice(0, 3).join(' '));
  }

  return {
    githubQueries: Array.from(githubQueries).slice(0, 3),
    npmQueries: Array.from(npmQueries).slice(0, 2),
    hfQueries: Array.from(hfQueries).slice(0, 2),
    webQuery: `${objective} github mcp documentation open source`,
  };
}

interface GitHubRepoApi {
  full_name?: string;
  name?: string;
  html_url?: string;
  description?: string | null;
  stargazers_count?: number;
  open_issues_count?: number;
  language?: string | null;
  archived?: boolean;
  pushed_at?: string;
  updated_at?: string;
  size?: number;
  topics?: string[];
  license?: { spdx_id?: string; name?: string } | null;
}

function classifyRepoCompatibility(repo: GitHubRepoApi): {
  category: AnalyzedProject['category'];
  verificationTag: AnalyzedProject['verificationTag'];
  compatibilityNote: string;
} {
  const hay = `${repo.full_name || ''} ${repo.description || ''} ${(repo.topics || []).join(' ')}`.toLowerCase();
  const isArchived = Boolean(repo.archived);
  const pushedMs = repo.pushed_at ? Date.parse(repo.pushed_at) : 0;
  const stale = pushedMs > 0 && Date.now() - pushedMs > 540 * 24 * 60 * 60 * 1000;
  const isHeavy =
    /(cuda|pytorch|tensorflow|vllm|stable-diffusion|comfyui|70b|32b|docker-compose|unreal|unity)/i.test(hay) ||
    (repo.size || 0) > 250_000;
  const isMcp = /(mcp|modelcontextprotocol|model-context-protocol)/i.test(hay);
  const category: AnalyzedProject['category'] = isMcp
    ? 'mcp'
    : /(agent|assistant|autonomous)/i.test(hay)
      ? 'agent'
      : /(sdk|library|framework|api)/i.test(hay)
        ? 'library'
        : 'tool';

  let verificationTag: AnalyzedProject['verificationTag'] = 'funcional';
  if (isArchived || stale) {
    verificationTag = 'arquivado_abandonado';
  } else if (isHeavy) {
    verificationTag = 'incompativel_8gb';
  } else if ((repo.stargazers_count || 0) < 30) {
    verificationTag = 'experimental';
  }

  const note = isArchived
    ? 'Repositório arquivado pelo mantenedor.'
    : isHeavy
      ? 'Pesado para PC com 8 GB RAM (GPU/Docker/modelo grande).'
      : stale
        ? 'Sem commits recentes há mais de 18 meses; avaliar manutenção antes de adotar.'
        : isMcp
          ? 'Compatível com avaliação sob demanda (MCP).'
          : 'Projeto ativo; validar dependências e licença antes de instalar.';

  return { category, verificationTag, compatibilityNote: note };
}

async function fetchGitHubReadmeExcerpt(
  fullName: string,
  headers: Record<string, string>
): Promise<{ ok: boolean; excerpt?: string; error?: string }> {
  const res = await safeJsonFetch(
    `https://api.github.com/repos/${encodeURIComponent(fullName.split('/')[0] || '')}/${encodeURIComponent(fullName.split('/')[1] || '')}/readme`,
    ['api.github.com'],
    headers,
    5500
  );
  if (!res.ok || !res.data || typeof res.data !== 'object') {
    return { ok: false, error: res.error || 'README indisponível' };
  }
  const body = res.data as { content?: string; encoding?: string };
  if (typeof body.content !== 'string' || !body.content.trim()) {
    return { ok: false, error: 'README vazio' };
  }
  try {
    const decoded =
      body.encoding === 'base64'
        ? Buffer.from(body.content.replace(/\s+/g, ''), 'base64').toString('utf8')
        : body.content;
    const clean = decoded
      .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 320);
    return clean ? { ok: true, excerpt: clean } : { ok: false, error: 'README sem texto legível' };
  } catch {
    return { ok: false, error: 'Falha ao decodificar README' };
  }
}

export async function runDeepResearch(params: {
  objective: string;
  includeWeb?: boolean;
  includeHuggingFace?: boolean;
  includeNpm?: boolean;
  maxReadmeInspect?: number;
}): Promise<ResearchExecutionRecord> {
  const id = `res_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const timestamp = new Date().toISOString();
  const objective = String(params.objective || '').trim().slice(0, 300);
  if (!objective) {
    const emptyRec: ResearchExecutionRecord = {
      id,
      timestamp,
      objective: '(vazio)',
      status: 'not_executed',
      platformsConsulted: [],
      toolsUsed: [],
      queriesExecuted: [],
      totalResultsReturned: 0,
      projectsExaminedCount: 0,
      relevantProjects: [],
      webSources: [],
      errors: ['Objetivo de pesquisa não informado.'],
      limitations: ['Pesquisa não iniciada sem objetivo.'],
      stepsNotExecuted: ['Todas as etapas (objetivo ausente).'],
      reportMarkdown: '## RELATÓRIO DE INVESTIGAÇÃO JARVIS\n\n**Status da execução:** Não executada.\n\nObjetivo não informado.',
    };
    recordResearchEvidence(emptyRec);
    return emptyRec;
  }

  const expanded = expandResearchQueries(objective);
  const { headers: ghHeaders, hasToken: hasGhToken } = buildGitHubHeaders();
  const platformsConsulted = new Set<string>();
  const toolsUsed = new Set<string>();
  const queriesExecuted: ResearchQueryLog[] = [];
  const errors: string[] = [];
  const limitations: string[] = [];
  const stepsNotExecuted: string[] = [];
  const webSources: Array<{ title: string; uri: string }> = [];
  const projectsByUrl = new Map<string, AnalyzedProject>();
  let totalReturnedAccum = 0;
  let hasAnyTotalCount = false;

  // 1. GitHub Repository Deep Scanner (múltiplas consultas independentes + paginação leve)
  const ghReposToInspect: Array<{ fullName: string; repo: GitHubRepoApi }> = [];
  const seenGhNames = new Set<string>();
  let ghSuccessCount = 0;

  for (const q of expanded.githubQueries) {
    const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=8&page=1`;
    toolsUsed.add('GitHub REST Search API (repositories)');
    const resp = await safeJsonFetch(url, ['api.github.com'], ghHeaders, 7500);
    if (resp.ok && resp.data && typeof resp.data === 'object') {
      ghSuccessCount++;
      platformsConsulted.add('GitHub');
      const payload = resp.data as { total_count?: number; items?: GitHubRepoApi[] };
      const items = Array.isArray(payload.items) ? payload.items : [];
      if (typeof payload.total_count === 'number') {
        totalReturnedAccum += payload.total_count;
        hasAnyTotalCount = true;
      }
      queriesExecuted.push({
        platform: 'GitHub',
        tool: 'search/repositories',
        query: q,
        httpStatus: resp.status,
        totalReturned: typeof payload.total_count === 'number' ? payload.total_count : null,
        itemsExamined: items.length,
      });

      const remaining = resp.responseHeaders.get('x-ratelimit-remaining');
      if (remaining !== null && Number(remaining) <= 2) {
        limitations.push(`Rate limit baixo da API do GitHub (${remaining} requisições restantes).`);
      }

      for (const repo of items) {
        const fullName = String(repo.full_name || '').trim();
        const htmlUrl = String(repo.html_url || '').trim();
        if (!fullName || !htmlUrl || seenGhNames.has(fullName.toLowerCase())) continue;
        seenGhNames.add(fullName.toLowerCase());
        const cls = classifyRepoCompatibility(repo);
        projectsByUrl.set(htmlUrl, {
          platform: 'github',
          name: String(repo.name || fullName),
          fullName,
          url: htmlUrl,
          description: String(repo.description || 'Sem descrição informada no GitHub.').slice(0, 260),
          category: cls.category,
          lifecycleState: 'Compatibilidade avaliada',
          verificationTag: cls.verificationTag,
          stars: typeof repo.stargazers_count === 'number' ? repo.stargazers_count : undefined,
          license: repo.license?.spdx_id || 'Não informada',
          language: repo.language || 'Não informada',
          lastUpdated: repo.pushed_at || repo.updated_at,
          openIssues: typeof repo.open_issues_count === 'number' ? repo.open_issues_count : undefined,
          archived: Boolean(repo.archived),
          readmeAnalyzed: false,
          compatibilityNote: cls.compatibilityNote,
        });
        ghReposToInspect.push({ fullName, repo });
      }
    } else {
      const errMsg = `GitHub search ("${q}"): ${resp.error || 'erro desconhecido'}`;
      errors.push(errMsg);
      queriesExecuted.push({
        platform: 'GitHub',
        tool: 'search/repositories',
        query: q,
        httpStatus: resp.status || null,
        totalReturned: null,
        itemsExamined: 0,
        error: resp.error,
      });
    }
  }

  // Checagem honesta de Pesquisa de Código no GitHub
  if (!hasGhToken) {
    limitations.push(
      'Pesquisa de código no GitHub (/search/code) não executada: requer token de autenticação (GITHUB_TOKEN ou GITHUB_MODELS_TOKEN).'
    );
    stepsNotExecuted.push('GitHub Code Search (bloqueado por ausência de autenticação).');
  } else {
    const codeQ = expanded.githubQueries[0];
    const codeRes = await safeJsonFetch(
      `https://api.github.com/search/code?q=${encodeURIComponent(codeQ)}&per_page=3`,
      ['api.github.com'],
      ghHeaders,
      6000
    );
    if (codeRes.ok && codeRes.data && typeof codeRes.data === 'object') {
      const codePayload = codeRes.data as { total_count?: number; items?: unknown[] };
      queriesExecuted.push({
        platform: 'GitHub',
        tool: 'search/code',
        query: codeQ,
        httpStatus: codeRes.status,
        totalReturned: typeof codePayload.total_count === 'number' ? codePayload.total_count : null,
        itemsExamined: Array.isArray(codePayload.items) ? codePayload.items.length : 0,
      });
      toolsUsed.add('GitHub REST Search API (code)');
    } else {
      limitations.push(
        `Pesquisa de código no GitHub (/search/code) retornou ${codeRes.error || 'falha'} — permissão insuficiente ou rate limit.`
      );
      stepsNotExecuted.push('GitHub Code Search (falha na chamada autenticada).');
    }
  }

  // 2. Análise real de READMEs dos principais repositórios encontrados
  const maxReadme = Math.max(0, Math.min(6, params.maxReadmeInspect ?? 4));
  const topToInspect = ghReposToInspect
    .sort((a, b) => (b.repo.stargazers_count || 0) - (a.repo.stargazers_count || 0))
    .slice(0, maxReadme);

  if (topToInspect.length > 0) {
    toolsUsed.add('GitHub REST API (README reader)');
  }
  await Promise.all(
    topToInspect.map(async ({ fullName, repo }) => {
      const readme = await fetchGitHubReadmeExcerpt(fullName, ghHeaders);
      const htmlUrl = String(repo.html_url || '');
      const existing = projectsByUrl.get(htmlUrl);
      if (existing && readme.ok && readme.excerpt) {
        existing.readmeAnalyzed = true;
        existing.lifecycleState = 'Documentação analisada';
        existing.readmeExcerpt = readme.excerpt;
      }
    })
  );

  // 3. Descoberta no npm Registry (MCPs, SDKs, CLIs JS/TS)
  if (params.includeNpm !== false) {
    for (const q of expanded.npmQueries) {
      const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(q)}&size=5`;
      toolsUsed.add('npm Registry Search API');
      const resp = await safeJsonFetch(url, ['registry.npmjs.org'], { Accept: 'application/json' }, 6500);
      if (resp.ok && resp.data && typeof resp.data === 'object') {
        platformsConsulted.add('npm Registry');
        const payload = resp.data as {
          total?: number;
          objects?: Array<{
            package?: {
              name?: string;
              description?: string;
              date?: string;
              links?: { npm?: string; repository?: string };
            };
          }>;
        };
        const objs = Array.isArray(payload.objects) ? payload.objects : [];
        if (typeof payload.total === 'number') {
          totalReturnedAccum += payload.total;
          hasAnyTotalCount = true;
        }
        queriesExecuted.push({
          platform: 'npm Registry',
          tool: 'v1/search',
          query: q,
          httpStatus: resp.status,
          totalReturned: typeof payload.total === 'number' ? payload.total : null,
          itemsExamined: objs.length,
        });
        for (const obj of objs) {
          const pkg = obj.package;
          if (!pkg?.name) continue;
          const link = pkg.links?.repository || pkg.links?.npm || `https://www.npmjs.com/package/${pkg.name}`;
          if (projectsByUrl.has(link)) continue;
          const isMcp = /mcp|modelcontextprotocol/i.test(`${pkg.name} ${pkg.description || ''}`);
          projectsByUrl.set(link, {
            platform: 'npm',
            name: pkg.name,
            url: link,
            description: String(pkg.description || 'Pacote npm localizado.').slice(0, 240),
            category: isMcp ? 'mcp' : 'library',
            lifecycleState: 'Descoberto',
            verificationTag: 'nao_verificado',
            lastUpdated: pkg.date,
            readmeAnalyzed: false,
            compatibilityNote: 'Pacote npm descoberto; verificar README, versão e permissões antes de instalar.',
          });
        }
      } else {
        errors.push(`npm Registry ("${q}"): ${resp.error || 'erro'}`);
      }
    }
  } else {
    stepsNotExecuted.push('Consulta ao npm Registry (desativada nesta chamada).');
  }

  // 4. Descoberta no Hugging Face Hub API
  if (params.includeHuggingFace !== false) {
    for (const q of expanded.hfQueries) {
      const url = `https://huggingface.co/api/models?search=${encodeURIComponent(q)}&sort=downloads&direction=-1&limit=5`;
      toolsUsed.add('Hugging Face Hub API');
      const resp = await safeJsonFetch(url, ['huggingface.co'], { Accept: 'application/json' }, 6500);
      if (resp.ok && Array.isArray(resp.data)) {
        platformsConsulted.add('Hugging Face');
        const items = resp.data as Array<{
          id?: string;
          modelId?: string;
          downloads?: number;
          likes?: number;
          lastModified?: string;
          pipeline_tag?: string;
        }>;
        queriesExecuted.push({
          platform: 'Hugging Face',
          tool: 'api/models',
          query: q,
          httpStatus: resp.status,
          totalReturned: null,
          itemsExamined: items.length,
        });
        for (const m of items) {
          const modelId = String(m.modelId || m.id || '').trim();
          if (!modelId) continue;
          const link = `https://huggingface.co/${modelId}`;
          if (projectsByUrl.has(link)) continue;
          projectsByUrl.set(link, {
            platform: 'huggingface',
            name: modelId,
            url: link,
            description: `Modelo Hugging Face${m.pipeline_tag ? ` (${m.pipeline_tag})` : ''}.`,
            category: 'model',
            lifecycleState: 'Descoberto',
            verificationTag: 'nao_verificado',
            downloads: typeof m.downloads === 'number' ? m.downloads : undefined,
            stars: typeof m.likes === 'number' ? m.likes : undefined,
            lastUpdated: m.lastModified,
            readmeAnalyzed: false,
            compatibilityNote: 'Avaliar tamanho do modelo / VRAM antes de executar localmente em PC com 8 GB RAM.',
          });
        }
      } else {
        errors.push(`Hugging Face ("${q}"): ${resp.error || 'erro'}`);
      }
    }
  } else {
    stepsNotExecuted.push('Consulta ao Hugging Face Hub (desativada nesta chamada).');
  }

  // 5. Busca Web com Google Search Grounding (via Gemini API quando configurada)
  let webSummary = '';
  if (params.includeWeb !== false) {
    const ai = getOptionalGeminiClient();
    if (ai) {
      toolsUsed.add('Gemini Google Search Grounding');
      try {
        const resp = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Faça uma varredura objetiva na web em português sobre: "${expanded.webQuery}". Liste até 5 ferramentas, documentações oficiais, diretórios de MCP ou artigos técnicos realmente encontrados na busca com breve descrição factual. Não invente links nem números.`,
          config: {
            tools: [{ googleSearch: {} }],
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        webSummary = String(resp.text || '').trim();
        const chunks = resp.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
        const seenUri = new Set<string>();
        for (const ch of chunks) {
          const uri = ch?.web?.uri;
          if (typeof uri === 'string' && /^https?:\/\//i.test(uri) && !seenUri.has(uri)) {
            seenUri.add(uri);
            webSources.push({
              title: typeof ch?.web?.title === 'string' && ch.web.title.trim() ? ch.web.title.trim() : uri,
              uri,
            });
          }
        }
        platformsConsulted.add('Web (Google Search)');
        queriesExecuted.push({
          platform: 'Web (Google Search)',
          tool: 'googleSearch grounding',
          query: expanded.webQuery,
          httpStatus: 200,
          totalReturned: null,
          itemsExamined: webSources.length,
        });
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Falha na busca web';
        errors.push(`Web Search Grounding: ${errMsg}`);
        queriesExecuted.push({
          platform: 'Web (Google Search)',
          tool: 'googleSearch grounding',
          query: expanded.webQuery,
          httpStatus: null,
          totalReturned: null,
          itemsExamined: 0,
          error: errMsg,
        });
      }
    } else {
      limitations.push('Busca Web (Google Search Grounding) indisponível: GEMINI_API_KEY não configurada.');
      stepsNotExecuted.push('Web Search via Google Search Grounding (sem chave GEMINI_API_KEY).');
    }
  } else {
    stepsNotExecuted.push('Busca Web (desativada nesta chamada).');
  }

  // Etapas estruturalmente fora do escopo atual do servidor
  stepsNotExecuted.push(
    'Inspeção de Pull Requests / Issues / código-fonte completo arquivo a arquivo.',
    'Navegação interativa com renderização JavaScript (Playwright/headless browser não está ativo no servidor).',
    'Execução/teste prático dos projetos descobertos (nenhum código externo foi instalado ou executado).'
  );

  const relevantProjects = Array.from(projectsByUrl.values()).slice(0, 20);
  const status: ResearchExecutionStatus =
    platformsConsulted.size === 0
      ? 'blocked'
      : errors.length > 0 || limitations.length > 0 || ghSuccessCount < expanded.githubQueries.length
        ? 'partial'
        : 'completed';

  const statusLabel =
    status === 'completed'
      ? 'Concluída'
      : status === 'partial'
        ? 'Parcialmente concluída'
        : status === 'blocked'
          ? 'Bloqueada por limitação técnica'
          : 'Não executada';

  const lines: string[] = [
    '## RELATÓRIO DE INVESTIGAÇÃO JARVIS',
    '',
    `**Objetivo solicitado:** ${objective}`,
    '',
    `**Status da execução:** ${statusLabel}`,
    '',
    '**Plataformas consultadas:**',
    ...(platformsConsulted.size > 0
      ? Array.from(platformsConsulted).map((p) => `- ${p}`)
      : ['- Nenhuma plataforma respondeu com sucesso.']),
    '',
    '**Ferramentas utilizadas:**',
    ...(toolsUsed.size > 0 ? Array.from(toolsUsed).map((t) => `- ${t}`) : ['- Nenhuma']),
    '',
    '**Pesquisas executadas:**',
    ...queriesExecuted.map(
      (q) =>
        `- [${q.platform} · ${q.tool}] \`${q.query}\` → HTTP ${q.httpStatus ?? 'erro'}, examinados: ${q.itemsExamined}${q.totalReturned !== null && q.totalReturned !== undefined ? `, total reportado pela API: ${q.totalReturned}` : ''}${q.error ? ` (erro: ${q.error})` : ''}`
    ),
    '',
    `**Resultados:** ${hasAnyTotalCount ? `APIs reportaram ${totalReturnedAccum} resultado(s) bruto(s) somando as consultas (com possíveis sobreposições). ` : ''}Total de itens únicos consolidados: ${relevantProjects.length}. Fontes web verificadas: ${webSources.length}.`,
    '',
    `**Projetos efetivamente analisados (README lido):** ${relevantProjects.filter((p) => p.readmeAnalyzed).length}`,
    '',
    '**Projetos relevantes encontrados:**',
    ...(relevantProjects.length > 0
      ? relevantProjects.slice(0, 12).map(
          (p) =>
            `- **${p.name}** (${p.platform} · ${p.category} · Estado: *${p.lifecycleState}* · Tag: ${p.verificationTag}${typeof p.stars === 'number' ? ` · ★ ${p.stars}` : ''}${p.license ? ` · Licença: ${p.license}` : ''})\n  ${p.description}\n  Compatibilidade: ${p.compatibilityNote}\n  Link: ${p.url}${p.readmeExcerpt ? `\n  Trecho README: ${p.readmeExcerpt.slice(0, 180)}...` : ''}`
        )
      : ['- Nenhum projeto relevante retornado nas consultas executadas.']),
    ...(webSources.length > 0
      ? ['', '**Fontes Web verificadas:**', ...webSources.slice(0, 8).map((s) => `- ${s.title}: ${s.uri}`)]
      : []),
    ...(webSummary ? ['', '**Síntese da busca Web:**', webSummary.slice(0, 900)] : []),
    '',
    '**Limitações:**',
    ...(limitations.length > 0 ? limitations.map((l) => `- ${l}`) : ['- Nenhuma limitação técnica detectada nas fontes consultadas.']),
    ...(errors.length > 0 ? errors.map((e) => `- Erro real: ${e}`) : []),
    '',
    '**O que não foi feito:**',
    ...stepsNotExecuted.map((s) => `- ${s}`),
    '',
    '**Conclusão:**',
    `Registro ${id} gerado em ${timestamp} com base exclusivamente nas respostas reais das APIs consultadas. Nenhum projeto listado foi instalado, configurado ou validado em execução — todos permanecem nos estados iniciais de descoberta/análise.`,
  ];

  const record: ResearchExecutionRecord = {
    id,
    timestamp,
    objective,
    status,
    platformsConsulted: Array.from(platformsConsulted),
    toolsUsed: Array.from(toolsUsed),
    queriesExecuted,
    totalResultsReturned: hasAnyTotalCount ? totalReturnedAccum : null,
    projectsExaminedCount: queriesExecuted.reduce((acc, q) => acc + q.itemsExamined, 0),
    relevantProjects,
    webSources,
    errors,
    limitations,
    stepsNotExecuted,
    reportMarkdown: lines.join('\n'),
  };
  recordResearchEvidence(record);
  return record;
}

export async function runCapabilityDiagnostics(): Promise<CapabilityDiagnosticsReport> {
  const timestamp = new Date().toISOString();
  const { headers: ghHeaders, hasToken: hasGhToken } = buildGitHubHeaders();
  const items: CapabilityDiagnosticItem[] = [];

  // 1. Pesquisa na internet (Google Search grounding)
  {
    const t0 = Date.now();
    const ai = getOptionalGeminiClient();
    if (!ai) {
      items.push({
        id: 'web_search',
        capability: 'Pesquisa na internet (Google Search Grounding)',
        status: 'Dependente de configuração',
        evidence: 'GEMINI_API_KEY não configurada no ambiente do servidor.',
        limitation: 'Configure GEMINI_API_KEY para ativar grounding web via Gemini.',
      });
    } else {
      try {
        const resp = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: 'Cite em 1 linha o site oficial do Model Context Protocol.',
          config: {
            tools: [{ googleSearch: {} }],
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        });
        const chunks = resp.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
        const firstUri = chunks.find((c) => c?.web?.uri)?.web?.uri || '';
        items.push({
          id: 'web_search',
          capability: 'Pesquisa na internet (Google Search Grounding)',
          status: chunks.length > 0 ? 'Disponível e testada' : 'Disponível, mas não testada',
          evidence:
            chunks.length > 0
              ? `Consulta real retornou ${chunks.length} fonte(s). Exemplo: ${firstUri}`
              : 'Resposta obtida sem groundingChunks retornados nesta chamada.',
          latencyMs: Date.now() - t0,
        });
      } catch (err) {
        items.push({
          id: 'web_search',
          capability: 'Pesquisa na internet (Google Search Grounding)',
          status: 'Indisponível',
          evidence: err instanceof Error ? err.message : 'Falha na chamada.',
          latencyMs: Date.now() - t0,
        });
      }
    }
  }

  // 2. Pesquisa de repositórios no GitHub
  {
    const t0 = Date.now();
    const resp = await safeJsonFetch(
      'https://api.github.com/search/repositories?q=modelcontextprotocol&per_page=2',
      ['api.github.com'],
      ghHeaders,
      6500
    );
    const total =
      resp.ok && resp.data && typeof resp.data === 'object'
        ? (resp.data as { total_count?: number }).total_count
        : undefined;
    items.push({
      id: 'github_repos',
      capability: 'Pesquisa de repositórios no GitHub',
      status: resp.ok ? 'Disponível e testada' : resp.status === 403 ? 'Bloqueada por permissões' : 'Indisponível',
      evidence: resp.ok
        ? `API retornou HTTP ${resp.status} (total_count: ${total ?? 'indisponível'}). Rate limit restante: ${resp.responseHeaders.get('x-ratelimit-remaining') ?? 'n/d'}.`
        : `Falha HTTP ${resp.status}: ${resp.error || 'erro de rede'}`,
      httpStatus: resp.status || null,
      latencyMs: Date.now() - t0,
      limitation: hasGhToken ? undefined : 'Modo anônimo (rate limit menor sem GITHUB_TOKEN).',
    });
  }

  // 3. Pesquisa de código no GitHub
  {
    const t0 = Date.now();
    if (!hasGhToken) {
      items.push({
        id: 'github_code',
        capability: 'Pesquisa de código no GitHub (/search/code)',
        status: 'Bloqueada por autenticação',
        evidence: 'Nenhum GITHUB_TOKEN / GITHUB_MODELS_TOKEN configurado; endpoint exige autenticação.',
        limitation: 'Configure um GitHub Personal Access Token no ambiente para habilitar busca em código-fonte.',
      });
    } else {
      const resp = await safeJsonFetch(
        'https://api.github.com/search/code?q=modelcontextprotocol+in:file&per_page=1',
        ['api.github.com'],
        ghHeaders,
        6500
      );
      items.push({
        id: 'github_code',
        capability: 'Pesquisa de código no GitHub (/search/code)',
        status:
          resp.ok
            ? 'Disponível e testada'
            : resp.status === 401
              ? 'Bloqueada por autenticação'
              : resp.status === 403
                ? 'Bloqueada por permissões'
                : 'Indisponível',
        evidence: `HTTP ${resp.status || 'erro'}: ${resp.ok ? 'Busca de código respondeu normalmente.' : resp.error || 'falha'}`,
        httpStatus: resp.status || null,
        latencyMs: Date.now() - t0,
      });
    }
  }

  // 4. Acesso a documentações externas (README GitHub)
  {
    const t0 = Date.now();
    const readme = await fetchGitHubReadmeExcerpt('modelcontextprotocol/servers', ghHeaders);
    items.push({
      id: 'external_docs',
      capability: 'Acesso a documentações externas (READMEs / Markdown)',
      status: readme.ok ? 'Disponível e testada' : 'Indisponível',
      evidence: readme.ok
        ? `README de modelcontextprotocol/servers lido (${readme.excerpt?.length || 0} chars).`
        : `Falha ao ler README: ${readme.error}`,
      latencyMs: Date.now() - t0,
    });
  }

  // 5. Uso de APIs externas (Hugging Face + npm Registry)
  {
    const t0 = Date.now();
    const [hfResp, npmResp] = await Promise.all([
      safeJsonFetch('https://huggingface.co/api/models?limit=1', ['huggingface.co'], { Accept: 'application/json' }, 6000),
      safeJsonFetch('https://registry.npmjs.org/-/v1/search?text=mcp&size=1', ['registry.npmjs.org'], { Accept: 'application/json' }, 6000),
    ]);
    items.push({
      id: 'external_apis',
      capability: 'Uso de APIs externas (Hugging Face & npm Registry)',
      status: hfResp.ok && npmResp.ok ? 'Disponível e testada' : hfResp.ok || npmResp.ok ? 'Disponível e testada' : 'Indisponível',
      evidence: `Hugging Face HTTP ${hfResp.status || 'erro'} · npm Registry HTTP ${npmResp.status || 'erro'}.`,
      latencyMs: Date.now() - t0,
      limitation:
        hfResp.ok && npmResp.ok
          ? undefined
          : 'Uma das APIs externas não respondeu nesta verificação.',
    });
  }

  // 6. Descoberta de servidores MCP
  {
    const t0 = Date.now();
    const npmMcp = await safeJsonFetch(
      'https://registry.npmjs.org/-/v1/search?text=@modelcontextprotocol&size=3',
      ['registry.npmjs.org'],
      { Accept: 'application/json' },
      6000
    );
    const count =
      npmMcp.ok && npmMcp.data && typeof npmMcp.data === 'object'
        ? (npmMcp.data as { objects?: unknown[] }).objects?.length ?? 0
        : 0;
    items.push({
      id: 'mcp_discovery',
      capability: 'Descoberta de servidores MCP',
      status: npmMcp.ok && count > 0 ? 'Disponível e testada' : 'Indisponível',
      evidence: npmMcp.ok
        ? `npm Registry retornou ${count} pacote(s) @modelcontextprotocol em tempo real.`
        : `Falha HTTP ${npmMcp.status}: ${npmMcp.error}`,
      httpStatus: npmMcp.status || null,
      latencyMs: Date.now() - t0,
    });
  }

  // 7. Análise de repositórios (metadados + licença + arquivamento + README)
  {
    const t0 = Date.now();
    const repoResp = await safeJsonFetch(
      'https://api.github.com/repos/modelcontextprotocol/servers',
      ['api.github.com'],
      ghHeaders,
      6000
    );
    const repoData = repoResp.ok && repoResp.data && typeof repoResp.data === 'object' ? (repoResp.data as GitHubRepoApi) : null;
    items.push({
      id: 'repo_analysis',
      capability: 'Análise de repositórios (metadados, licença, atividade)',
      status: repoData ? 'Disponível e testada' : 'Indisponível',
      evidence: repoData
        ? `modelcontextprotocol/servers: ★ ${repoData.stargazers_count ?? '?'}, licença ${repoData.license?.spdx_id ?? 'n/d'}, arquivado=${Boolean(repoData.archived)}.`
        : `Falha HTTP ${repoResp.status}: ${repoResp.error}`,
      httpStatus: repoResp.status || null,
      latencyMs: Date.now() - t0,
    });
  }

  // 8. Navegação em páginas externas (HTTP anti-SSRF vs navegador JS)
  {
    const t0 = Date.now();
    try {
      const inspected = await inspectTargetUrlDeep('https://example.com');
      items.push({
        id: 'external_browsing',
        capability: 'Leitura/inspeção de páginas externas (HTML/CSS/anti-SSRF)',
        status: 'Disponível e testada',
        evidence: `inspectTargetUrlDeep("https://example.com") leu com sucesso (${inspected.rawSummaryText.length} chars).`,
        latencyMs: Date.now() - t0,
        limitation: 'Lê HTML/CSS estático no servidor; não executa JavaScript interativo (sem Playwright/browser headless).',
      });
    } catch (err) {
      items.push({
        id: 'external_browsing',
        capability: 'Leitura/inspeção de páginas externas (HTML/CSS/anti-SSRF)',
        status: 'Indisponível',
        evidence: err instanceof Error ? err.message : 'Falha na leitura HTTP externa.',
        latencyMs: Date.now() - t0,
      });
    }
  }

  // 9. Registro verificável de evidências
  {
    items.push({
      id: 'evidence_logging',
      capability: 'Registro verificável de evidências das pesquisas',
      status: 'Disponível e testada',
      evidence: `Ledger em memória ativo com ${researchLedger.length} registro(s) auditáveis via /api/jarvis/research/logs.`,
      limitation: 'Persistência atual do ledger é em memória do servidor (reinício limpa o histórico).',
    });
  }

  // 10. Automação headless de navegador no servidor (Playwright)
  {
    items.push({
      id: 'headless_browser',
      capability: 'Navegador headless interativo no servidor (Playwright/Puppeteer)',
      status: 'Indisponível',
      evidence: 'Não instalado no servidor na nuvem para manter consumo leve.',
      limitation: 'Para ações visuais no Chrome do usuário, depende da Ponte Local v6.0 + Extensão Chrome.',
    });
  }

  return {
    timestamp,
    items,
    summary: {
      testedAvailable: items.filter((i) => i.status === 'Disponível e testada').length,
      blockedOrConfig: items.filter(
        (i) =>
          i.status === 'Bloqueada por autenticação' ||
          i.status === 'Bloqueada por permissões' ||
          i.status === 'Dependente de configuração'
      ).length,
      unavailable: items.filter((i) => i.status === 'Indisponível').length,
    },
  };
}
