import { ThinkingLevel } from '@google/genai';
import { getOptionalGeminiClient } from './cloudCatalog.ts';
import type {
  AdapterCoverageReport,
  AdapterExecutionStatus,
  ResearchAdapterId,
  ResearchItemNormalized,
} from '../types/jarvisV3.ts';

export interface AdapterQueryContext {
  queries: string[];
  maxPages?: number;
  perPage?: number;
  usedAsFallback?: boolean;
  bypassCache?: boolean;
  simulateFailureStatus?: number;
}

export interface AdapterQueryOutcome {
  report: AdapterCoverageReport;
  items: ResearchItemNormalized[];
  webSources?: Array<{ title: string; uri: string }>;
  webSummary?: string;
}

export interface ResearchAdapter {
  id: ResearchAdapterId;
  label: string;
  run: (ctx: AdapterQueryContext) => Promise<AdapterQueryOutcome>;
  probe: () => Promise<AdapterCoverageReport>;
}

const ALLOWED_ADAPTER_HOSTS = new Set([
  'api.github.com',
  'gitlab.com',
  'registry.npmjs.org',
  'huggingface.co',
  'export.arxiv.org',
  'www.reddit.com',
]);

interface CacheEntry {
  expiresAt: number;
  status: number;
  text: string;
  headers: Record<string, string>;
}

const RESPONSE_CACHE = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 5 * 60 * 1000;
const MAX_CACHE_ENTRIES = 120;
const HOST_LAST_CALL_MS = new Map<string, number>();
const HOST_MIN_INTERVAL_MS: Record<string, number> = {
  'api.github.com': 200,
  'gitlab.com': 200,
  'registry.npmjs.org': 120,
  'huggingface.co': 120,
  'export.arxiv.org': 350,
  'www.reddit.com': 400,
};

function pruneCache() {
  if (RESPONSE_CACHE.size <= MAX_CACHE_ENTRIES) return;
  const oldestKey = RESPONSE_CACHE.keys().next().value;
  if (oldestKey) RESPONSE_CACHE.delete(oldestKey);
}

async function waitHostWindow(host: string): Promise<void> {
  const minGap = HOST_MIN_INTERVAL_MS[host] ?? 100;
  const last = HOST_LAST_CALL_MS.get(host) ?? 0;
  const elapsed = Date.now() - last;
  if (elapsed < minGap) {
    await new Promise((r) => setTimeout(r, minGap - elapsed));
  }
  HOST_LAST_CALL_MS.set(host, Date.now());
}

export async function managedHttpFetch(params: {
  url: string;
  headers: Record<string, string>;
  timeoutMs?: number;
  maxRetries?: number;
  bypassCache?: boolean;
}): Promise<{
  ok: boolean;
  status: number;
  text: string;
  headers: Record<string, string>;
  cacheHit: boolean;
  retries: number;
  error?: string;
}> {
  let parsed: URL;
  try {
    parsed = new URL(params.url);
  } catch {
    return { ok: false, status: 0, text: '', headers: {}, cacheHit: false, retries: 0, error: 'URL inválida.' };
  }
  if (parsed.protocol !== 'https:') {
    return {
      ok: false,
      status: 0,
      text: '',
      headers: {},
      cacheHit: false,
      retries: 0,
      error: `Protocolo bloqueado (${parsed.protocol}); apenas HTTPS é permitido.`,
    };
  }
  if (!ALLOWED_ADAPTER_HOSTS.has(parsed.hostname)) {
    return {
      ok: false,
      status: 0,
      text: '',
      headers: {},
      cacheHit: false,
      retries: 0,
      error: `Host não permitido: ${parsed.hostname}`,
    };
  }

  const cacheKey = `${parsed.hostname}${parsed.pathname}${parsed.search}`;
  if (!params.bypassCache) {
    const cached = RESPONSE_CACHE.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return {
        ok: cached.status >= 200 && cached.status < 300,
        status: cached.status,
        text: cached.text,
        headers: cached.headers,
        cacheHit: true,
        retries: 0,
      };
    }
  }

  const maxRetries = Math.max(0, Math.min(2, params.maxRetries ?? 1));
  const timeoutMs = params.timeoutMs ?? 7500;
  let retries = 0;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    await waitHostWindow(parsed.hostname);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(parsed.toString(), {
        headers: params.headers,
        signal: ctrl.signal,
      });
      const text = await res.text();
      const hdrs: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        hdrs[k.toLowerCase()] = v;
      });
      if (res.ok) {
        RESPONSE_CACHE.set(cacheKey, {
          expiresAt: Date.now() + CACHE_TTL_MS,
          status: res.status,
          text,
          headers: hdrs,
        });
        pruneCache();
        return { ok: true, status: res.status, text, headers: hdrs, cacheHit: false, retries };
      }

      // Não tentar burlar 429; respeitar apenas Retry-After curto (<= 1.2s) em 5xx transitório
      const transient = res.status === 502 || res.status === 503 || res.status === 504;
      if (transient && attempt < maxRetries) {
        retries++;
        await new Promise((r) => setTimeout(r, 350 * Math.pow(2, attempt)));
        continue;
      }

      return {
        ok: false,
        status: res.status,
        text,
        headers: hdrs,
        cacheHit: false,
        retries,
        error: res.status === 429 ? 'HTTP 429 (limite de taxa da plataforma)' : `HTTP ${res.status}`,
      };
    } catch (err) {
      if (attempt < maxRetries) {
        retries++;
        await new Promise((r) => setTimeout(r, 300 * Math.pow(2, attempt)));
        continue;
      }
      return {
        ok: false,
        status: 0,
        text: '',
        headers: {},
        cacheHit: false,
        retries,
        error: err instanceof Error ? err.message : 'Erro de rede',
      };
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, status: 0, text: '', headers: {}, cacheHit: false, retries, error: 'Falha após retentativas' };
}

function buildCanonicalRepoKey(url: string): string {
  try {
    const u = new URL(url.replace(/^git\+/, '').replace(/\.git$/i, ''));
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    const cleanPath = u.pathname.replace(/\/+$/, '').toLowerCase();
    return `${host}${cleanPath}`;
  } catch {
    return url.trim().toLowerCase().replace(/\/+$/, '');
  }
}

export function buildGitHubHeaders(): { headers: Record<string, string>; hasToken: boolean } {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'JarvisUniversalResearch/3.0',
  };
  const token = (process.env.GITHUB_TOKEN || process.env.GITHUB_MODELS_TOKEN || '').trim();
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return { headers, hasToken: Boolean(token) };
}

function classifyCategory(hay: string, fallback: ResearchItemNormalized['category']): ResearchItemNormalized['category'] {
  if (/(mcp|modelcontextprotocol|model-context-protocol)/i.test(hay)) return 'mcp';
  if (/(agent|assistant|autonomous|voice-agent)/i.test(hay)) return 'agent';
  if (/(sdk|library|framework|toolkit|package)/i.test(hay)) return 'library';
  return fallback;
}

function createEmptyReport(id: ResearchAdapterId, label: string, usedAsFallback = false): AdapterCoverageReport {
  return {
    adapterId: id,
    label,
    status: 'unavailable',
    queriesExecuted: [],
    pagesFetched: 0,
    itemsReturned: 0,
    totalReported: null,
    cacheHits: 0,
    retries: 0,
    latencyMs: 0,
    httpStatuses: [],
    rateLimitRemaining: null,
    errors: [],
    limitations: [],
    usedAsFallback,
  };
}

function finalizeSimulatedFailure(
  id: ResearchAdapterId,
  label: string,
  statusCode: number,
  t0: number,
  usedAsFallback = false
): AdapterQueryOutcome {
  const report = createEmptyReport(id, label, usedAsFallback);
  report.status = statusCode === 429 ? 'rate_limited' : statusCode === 401 ? 'auth_required' : 'error';
  report.httpStatuses.push(statusCode);
  report.errors.push(`Falha simulada controlada para teste de fallback (HTTP ${statusCode}).`);
  report.latencyMs = Date.now() - t0;
  return { report, items: [] };
}

function inferStatusFromErrors(
  itemsCount: number,
  httpStatuses: number[],
  errors: string[]
): AdapterExecutionStatus {
  if (itemsCount > 0 || httpStatuses.some((s) => s >= 200 && s < 300)) return 'ok';
  if (httpStatuses.includes(429)) return 'rate_limited';
  if (httpStatuses.includes(401)) return 'auth_required';
  if (errors.length > 0) return 'error';
  return 'unavailable';
}

export async function fetchGitHubReadmeText(fullName: string): Promise<{ ok: boolean; excerpt?: string; error?: string }> {
  const [owner, repo] = fullName.split('/');
  if (!owner || !repo) return { ok: false, error: 'Nome de repositório inválido.' };
  const { headers } = buildGitHubHeaders();
  const resp = await managedHttpFetch({
    url: `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/readme`,
    headers,
    timeoutMs: 6000,
    maxRetries: 0,
  });
  if (!resp.ok) return { ok: false, error: resp.error || `HTTP ${resp.status}` };
  try {
    const body = JSON.parse(resp.text) as { content?: string; encoding?: string };
    if (typeof body.content !== 'string' || !body.content.trim()) {
      return { ok: false, error: 'README vazio' };
    }
    const decoded =
      body.encoding === 'base64'
        ? Buffer.from(body.content.replace(/\s+/g, ''), 'base64').toString('utf8')
        : body.content;
    const clean = decoded
      .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 480);
    return clean ? { ok: true, excerpt: clean } : { ok: false, error: 'README sem texto legível.' };
  } catch {
    return { ok: false, error: 'Falha ao decodificar README.' };
  }
}

// 1. GitHub Adapter (public repositories + honest /search/code auth note)
export const githubAdapter: ResearchAdapter = {
  id: 'github',
  label: 'GitHub REST API',
  async run(ctx) {
    const t0 = Date.now();
    if (ctx.simulateFailureStatus) {
      return finalizeSimulatedFailure('github', 'GitHub REST API', ctx.simulateFailureStatus, t0, ctx.usedAsFallback);
    }
    const { headers, hasToken } = buildGitHubHeaders();
    const report = createEmptyReport('github', 'GitHub REST API', Boolean(ctx.usedAsFallback));
    const items: ResearchItemNormalized[] = [];
    const maxPages = Math.max(1, Math.min(2, ctx.maxPages ?? 1));
    const perPage = Math.max(3, Math.min(10, ctx.perPage ?? 8));
    let totalReported = 0;
    let hasTotal = false;

    for (const q of ctx.queries.slice(0, 3)) {
      for (let page = 1; page <= maxPages; page++) {
        const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=${perPage}&page=${page}`;
        const resp = await managedHttpFetch({ url, headers, bypassCache: ctx.bypassCache });
        report.queriesExecuted.push(`${q} (p${page})`);
        report.retries += resp.retries;
        if (resp.cacheHit) report.cacheHits++;
        if (resp.status) report.httpStatuses.push(resp.status);
        if (resp.headers['x-ratelimit-remaining'] !== undefined) {
          report.rateLimitRemaining = resp.headers['x-ratelimit-remaining'];
        }
        if (!resp.ok) {
          report.errors.push(`"${q}" p${page}: ${resp.error || 'erro'}`);
          break;
        }
        report.pagesFetched++;
        try {
          const payload = JSON.parse(resp.text) as {
            total_count?: number;
            items?: Array<{
              full_name?: string;
              name?: string;
              html_url?: string;
              description?: string | null;
              stargazers_count?: number;
              forks_count?: number;
              open_issues_count?: number;
              language?: string | null;
              archived?: boolean;
              pushed_at?: string;
              updated_at?: string;
              topics?: string[];
              license?: { spdx_id?: string } | null;
            }>;
          };
          if (typeof payload.total_count === 'number') {
            totalReported += payload.total_count;
            hasTotal = true;
          }
          const pageItems = Array.isArray(payload.items) ? payload.items : [];
          for (const repo of pageItems) {
            const fullName = String(repo.full_name || '').trim();
            const htmlUrl = String(repo.html_url || '').trim();
            if (!fullName || !htmlUrl) continue;
            const hay = `${fullName} ${repo.description || ''} ${(repo.topics || []).join(' ')}`;
            items.push({
              id: `gh_${fullName.replace(/[^a-zA-Z0-9_\-]/g, '_')}`,
              canonicalKey: buildCanonicalRepoKey(htmlUrl),
              sourceAdapters: ['github'],
              primaryAdapter: 'github',
              category: classifyCategory(hay, 'tool'),
              name: String(repo.name || fullName),
              fullName,
              url: htmlUrl,
              repoUrl: htmlUrl,
              description: String(repo.description || 'Sem descrição no GitHub.').slice(0, 320),
              language: repo.language || undefined,
              license: repo.license?.spdx_id || undefined,
              stars: typeof repo.stargazers_count === 'number' ? repo.stargazers_count : undefined,
              forks: typeof repo.forks_count === 'number' ? repo.forks_count : undefined,
              openIssues: typeof repo.open_issues_count === 'number' ? repo.open_issues_count : undefined,
              archived: Boolean(repo.archived),
              lastUpdated: repo.pushed_at || repo.updated_at,
              topics: Array.isArray(repo.topics) ? repo.topics.slice(0, 8) : undefined,
              officialSource: true,
            });
          }
          if (pageItems.length < perPage) break;
        } catch {
          report.errors.push(`"${q}" p${page}: JSON inválido.`);
          break;
        }
      }
    }

    if (!hasToken) {
      report.limitations.push('Modo público anônimo (rate limit menor). Pesquisa de código (/search/code) bloqueada sem GITHUB_TOKEN.');
    }
    report.itemsReturned = items.length;
    report.totalReported = hasTotal ? totalReported : null;
    report.status = inferStatusFromErrors(items.length, report.httpStatuses, report.errors);
    report.latencyMs = Date.now() - t0;
    return { report, items };
  },
  async probe() {
    const out = await this.run({ queries: ['modelcontextprotocol'], maxPages: 1, perPage: 3 });
    return out.report;
  },
};

// 2. GitLab Adapter (public REST API v4)
export const gitlabAdapter: ResearchAdapter = {
  id: 'gitlab',
  label: 'GitLab API v4',
  async run(ctx) {
    const t0 = Date.now();
    if (ctx.simulateFailureStatus) {
      return finalizeSimulatedFailure('gitlab', 'GitLab API v4', ctx.simulateFailureStatus, t0, ctx.usedAsFallback);
    }
    const report = createEmptyReport('gitlab', 'GitLab API v4', Boolean(ctx.usedAsFallback));
    const items: ResearchItemNormalized[] = [];
    const maxPages = Math.max(1, Math.min(2, ctx.maxPages ?? 1));
    const perPage = Math.max(3, Math.min(10, ctx.perPage ?? 6));

    for (const q of ctx.queries.slice(0, 2)) {
      for (let page = 1; page <= maxPages; page++) {
        const url = `https://gitlab.com/api/v4/projects?search=${encodeURIComponent(q)}&order_by=star_count&sort=desc&per_page=${perPage}&page=${page}`;
        const resp = await managedHttpFetch({
          url,
          headers: { Accept: 'application/json', 'User-Agent': 'JarvisUniversalResearch/3.0' },
          bypassCache: ctx.bypassCache,
        });
        report.queriesExecuted.push(`${q} (p${page})`);
        report.retries += resp.retries;
        if (resp.cacheHit) report.cacheHits++;
        if (resp.status) report.httpStatuses.push(resp.status);
        if (resp.headers['ratelimit-remaining'] !== undefined) {
          report.rateLimitRemaining = resp.headers['ratelimit-remaining'];
        }
        if (!resp.ok) {
          report.errors.push(`"${q}" p${page}: ${resp.error || 'erro'}`);
          break;
        }
        report.pagesFetched++;
        try {
          const list = JSON.parse(resp.text) as Array<{
            id?: number;
            name?: string;
            path_with_namespace?: string;
            web_url?: string;
            description?: string | null;
            star_count?: number;
            forks_count?: number;
            open_issues_count?: number;
            last_activity_at?: string;
            topics?: string[];
            archived?: boolean;
          }>;
          if (!Array.isArray(list)) break;
          for (const proj of list) {
            const webUrl = String(proj.web_url || '').trim();
            const fullName = String(proj.path_with_namespace || proj.name || '').trim();
            if (!webUrl || !fullName) continue;
            items.push({
              id: `gl_${proj.id || fullName.replace(/[^a-zA-Z0-9_\-]/g, '_')}`,
              canonicalKey: buildCanonicalRepoKey(webUrl),
              sourceAdapters: ['gitlab'],
              primaryAdapter: 'gitlab',
              category: classifyCategory(`${fullName} ${proj.description || ''}`, 'tool'),
              name: String(proj.name || fullName),
              fullName,
              url: webUrl,
              repoUrl: webUrl,
              description: String(proj.description || 'Projeto público no GitLab.').slice(0, 300),
              stars: typeof proj.star_count === 'number' ? proj.star_count : undefined,
              forks: typeof proj.forks_count === 'number' ? proj.forks_count : undefined,
              openIssues: typeof proj.open_issues_count === 'number' ? proj.open_issues_count : undefined,
              archived: Boolean(proj.archived),
              lastUpdated: proj.last_activity_at,
              topics: Array.isArray(proj.topics) ? proj.topics.slice(0, 6) : undefined,
              officialSource: true,
            });
          }
          if (list.length < perPage) break;
        } catch {
          report.errors.push(`"${q}" p${page}: JSON inválido.`);
          break;
        }
      }
    }

    report.itemsReturned = items.length;
    report.status = inferStatusFromErrors(items.length, report.httpStatuses, report.errors);
    if (report.status === 'ok' && items.length === 0) {
      report.limitations.push('GitLab respondeu HTTP 200 mas sem projetos correspondentes às consultas.');
    }
    report.latencyMs = Date.now() - t0;
    return { report, items };
  },
  async probe() {
    const out = await this.run({ queries: ['voice'], maxPages: 1, perPage: 3 });
    return out.report;
  },
};

// 3. npm Registry Adapter
export const npmAdapter: ResearchAdapter = {
  id: 'npm',
  label: 'npm Registry API',
  async run(ctx) {
    const t0 = Date.now();
    if (ctx.simulateFailureStatus) {
      return finalizeSimulatedFailure('npm', 'npm Registry API', ctx.simulateFailureStatus, t0, ctx.usedAsFallback);
    }
    const report = createEmptyReport('npm', 'npm Registry API', Boolean(ctx.usedAsFallback));
    const items: ResearchItemNormalized[] = [];
    const maxPages = Math.max(1, Math.min(2, ctx.maxPages ?? 1));
    const perPage = Math.max(3, Math.min(10, ctx.perPage ?? 6));
    let totalReported = 0;
    let hasTotal = false;

    for (const q of ctx.queries.slice(0, 2)) {
      for (let page = 0; page < maxPages; page++) {
        const from = page * perPage;
        const url = `https://registry.npmjs.org/-/v1/search?text=${encodeURIComponent(q)}&size=${perPage}&from=${from}`;
        const resp = await managedHttpFetch({
          url,
          headers: { Accept: 'application/json', 'User-Agent': 'JarvisUniversalResearch/3.0' },
          bypassCache: ctx.bypassCache,
        });
        report.queriesExecuted.push(`${q} (offset=${from})`);
        report.retries += resp.retries;
        if (resp.cacheHit) report.cacheHits++;
        if (resp.status) report.httpStatuses.push(resp.status);
        if (!resp.ok) {
          report.errors.push(`"${q}": ${resp.error || 'erro'}`);
          break;
        }
        report.pagesFetched++;
        try {
          const payload = JSON.parse(resp.text) as {
            total?: number;
            objects?: Array<{
              package?: {
                name?: string;
                version?: string;
                description?: string;
                date?: string;
                keywords?: string[];
                links?: { npm?: string; repository?: string; homepage?: string };
              };
            }>;
          };
          if (typeof payload.total === 'number') {
            totalReported += payload.total;
            hasTotal = true;
          }
          const objs = Array.isArray(payload.objects) ? payload.objects : [];
          for (const obj of objs) {
            const pkg = obj.package;
            if (!pkg?.name) continue;
            const repoUrl = pkg.links?.repository
              ? pkg.links.repository.replace(/^git\+/, '').replace(/\.git$/i, '').replace(/^ssh:\/\/git@github\.com\//i, 'https://github.com/')
              : undefined;
            const link = repoUrl && /^https?:\/\//i.test(repoUrl) ? repoUrl : pkg.links?.npm || `https://www.npmjs.com/package/${pkg.name}`;
            items.push({
              id: `npm_${pkg.name.replace(/[^a-zA-Z0-9_\-]/g, '_')}`,
              canonicalKey: buildCanonicalRepoKey(link),
              sourceAdapters: ['npm'],
              primaryAdapter: 'npm',
              category: classifyCategory(`${pkg.name} ${pkg.description || ''} ${(pkg.keywords || []).join(' ')}`, 'library'),
              name: pkg.name,
              url: link,
              repoUrl: repoUrl && /^https?:\/\//i.test(repoUrl) ? repoUrl : undefined,
              description: String(pkg.description || 'Pacote público npm.').slice(0, 280),
              lastUpdated: pkg.date,
              topics: Array.isArray(pkg.keywords) ? pkg.keywords.slice(0, 6) : undefined,
              officialSource: true,
            });
          }
          if (objs.length < perPage) break;
        } catch {
          report.errors.push(`"${q}": JSON inválido.`);
          break;
        }
      }
    }

    report.itemsReturned = items.length;
    report.totalReported = hasTotal ? totalReported : null;
    report.status = inferStatusFromErrors(items.length, report.httpStatuses, report.errors);
    report.latencyMs = Date.now() - t0;
    return { report, items };
  },
  async probe() {
    const out = await this.run({ queries: ['@modelcontextprotocol'], maxPages: 1, perPage: 3 });
    return out.report;
  },
};

// 4. Hugging Face Hub Adapter
export const huggingFaceAdapter: ResearchAdapter = {
  id: 'huggingface',
  label: 'Hugging Face Hub API',
  async run(ctx) {
    const t0 = Date.now();
    if (ctx.simulateFailureStatus) {
      return finalizeSimulatedFailure('huggingface', 'Hugging Face Hub API', ctx.simulateFailureStatus, t0, ctx.usedAsFallback);
    }
    const report = createEmptyReport('huggingface', 'Hugging Face Hub API', Boolean(ctx.usedAsFallback));
    const items: ResearchItemNormalized[] = [];
    const perPage = Math.max(3, Math.min(10, ctx.perPage ?? 6));

    for (const q of ctx.queries.slice(0, 2)) {
      const url = `https://huggingface.co/api/models?search=${encodeURIComponent(q)}&sort=downloads&direction=-1&limit=${perPage}`;
      const resp = await managedHttpFetch({
        url,
        headers: { Accept: 'application/json', 'User-Agent': 'JarvisUniversalResearch/3.0' },
        bypassCache: ctx.bypassCache,
      });
      report.queriesExecuted.push(q);
      report.retries += resp.retries;
      if (resp.cacheHit) report.cacheHits++;
      if (resp.status) report.httpStatuses.push(resp.status);
      if (!resp.ok) {
        report.errors.push(`"${q}": ${resp.error || 'erro'}`);
        continue;
      }
      report.pagesFetched++;
      try {
        const list = JSON.parse(resp.text) as Array<{
          id?: string;
          modelId?: string;
          downloads?: number;
          likes?: number;
          lastModified?: string;
          pipeline_tag?: string;
          tags?: string[];
        }>;
        if (!Array.isArray(list)) continue;
        for (const m of list) {
          const modelId = String(m.modelId || m.id || '').trim();
          if (!modelId) continue;
          const link = `https://huggingface.co/${modelId}`;
          const licenseTag = (m.tags || []).find((t) => t.startsWith('license:'));
          items.push({
            id: `hf_${modelId.replace(/[^a-zA-Z0-9_\-]/g, '_')}`,
            canonicalKey: buildCanonicalRepoKey(link),
            sourceAdapters: ['huggingface'],
            primaryAdapter: 'huggingface',
            category: 'model',
            name: modelId,
            fullName: modelId,
            url: link,
            description: `Modelo Hugging Face${m.pipeline_tag ? ` (${m.pipeline_tag})` : ''}.`,
            downloads: typeof m.downloads === 'number' ? m.downloads : undefined,
            stars: typeof m.likes === 'number' ? m.likes : undefined,
            lastUpdated: m.lastModified,
            license: licenseTag ? licenseTag.replace('license:', '') : undefined,
            topics: Array.isArray(m.tags) ? m.tags.slice(0, 6) : undefined,
            officialSource: true,
          });
        }
      } catch {
        report.errors.push(`"${q}": JSON inválido.`);
      }
    }

    report.itemsReturned = items.length;
    report.status = inferStatusFromErrors(items.length, report.httpStatuses, report.errors);
    report.latencyMs = Date.now() - t0;
    return { report, items };
  },
  async probe() {
    const out = await this.run({ queries: ['vad'], maxPages: 1, perPage: 3 });
    return out.report;
  },
};

// 5. arXiv Adapter (official Atom XML API)
function parseArxivEntries(xml: string): ResearchItemNormalized[] {
  const entries: ResearchItemNormalized[] = [];
  const entryRx = /<entry>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;
  while ((match = entryRx.exec(xml)) !== null) {
    const block = match[1];
    const idMatch = block.match(/<id>([\s\S]*?)<\/id>/i);
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const summaryMatch = block.match(/<summary>([\s\S]*?)<\/summary>/i);
    const updatedMatch = block.match(/<updated>([\s\S]*?)<\/updated>/i);
    const authorMatches = Array.from(block.matchAll(/<name>([\s\S]*?)<\/name>/gi)).map((m) => m[1].trim());
    const url = idMatch?.[1]?.trim().replace(/^http:\/\//i, 'https://') || '';
    const title = (titleMatch?.[1] || '').replace(/\s+/g, ' ').trim();
    const summary = (summaryMatch?.[1] || '').replace(/\s+/g, ' ').trim().slice(0, 320);
    if (!url || !title) continue;
    entries.push({
      id: `arxiv_${url.split('/').pop()?.replace(/[^a-zA-Z0-9._\-]/g, '_') || entries.length}`,
      canonicalKey: buildCanonicalRepoKey(url),
      sourceAdapters: ['arxiv'],
      primaryAdapter: 'arxiv',
      category: 'paper',
      name: title.slice(0, 140),
      url,
      description: summary || 'Artigo científico no arXiv.',
      lastUpdated: updatedMatch?.[1]?.trim(),
      authors: authorMatches.slice(0, 4),
      officialSource: true,
    });
  }
  return entries;
}

export const arxivAdapter: ResearchAdapter = {
  id: 'arxiv',
  label: 'arXiv API',
  async run(ctx) {
    const t0 = Date.now();
    if (ctx.simulateFailureStatus) {
      return finalizeSimulatedFailure('arxiv', 'arXiv API', ctx.simulateFailureStatus, t0, ctx.usedAsFallback);
    }
    const report = createEmptyReport('arxiv', 'arXiv API', Boolean(ctx.usedAsFallback));
    const items: ResearchItemNormalized[] = [];
    const perPage = Math.max(3, Math.min(8, ctx.perPage ?? 5));

    for (const q of ctx.queries.slice(0, 2)) {
      const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(q)}&start=0&max_results=${perPage}&sortBy=lastUpdatedDate&sortOrder=descending`;
      const resp = await managedHttpFetch({
        url,
        headers: { Accept: 'application/atom+xml', 'User-Agent': 'JarvisUniversalResearch/3.0' },
        timeoutMs: 8500,
        bypassCache: ctx.bypassCache,
      });
      report.queriesExecuted.push(q);
      report.retries += resp.retries;
      if (resp.cacheHit) report.cacheHits++;
      if (resp.status) report.httpStatuses.push(resp.status);
      if (!resp.ok) {
        report.errors.push(`"${q}": ${resp.error || 'erro'}`);
        continue;
      }
      report.pagesFetched++;
      const parsed = parseArxivEntries(resp.text);
      const totalMatch = resp.text.match(/<opensearch:totalResults[^>]*>(\d+)<\/opensearch:totalResults>/i);
      if (totalMatch) {
        report.totalReported = (report.totalReported ?? 0) + Number(totalMatch[1]);
      }
      items.push(...parsed);
    }

    report.itemsReturned = items.length;
    report.status = inferStatusFromErrors(items.length, report.httpStatuses, report.errors);
    report.latencyMs = Date.now() - t0;
    return { report, items };
  },
  async probe() {
    const out = await this.run({ queries: ['voice activity detection'], maxPages: 1, perPage: 3 });
    return out.report;
  },
};

// 6. Reddit Adapter (public JSON search — honest 403/429 handling)
export const redditAdapter: ResearchAdapter = {
  id: 'reddit',
  label: 'Reddit Public JSON',
  async run(ctx) {
    const t0 = Date.now();
    if (ctx.simulateFailureStatus) {
      return finalizeSimulatedFailure('reddit', 'Reddit Public JSON', ctx.simulateFailureStatus, t0, ctx.usedAsFallback);
    }
    const report = createEmptyReport('reddit', 'Reddit Public JSON', Boolean(ctx.usedAsFallback));
    const items: ResearchItemNormalized[] = [];
    const perPage = Math.max(3, Math.min(8, ctx.perPage ?? 5));

    for (const q of ctx.queries.slice(0, 2)) {
      const url = `https://www.reddit.com/search.json?q=${encodeURIComponent(q)}&sort=relevance&limit=${perPage}&t=year`;
      const resp = await managedHttpFetch({
        url,
        headers: {
          Accept: 'application/json',
          'User-Agent': 'JarvisUniversalResearch/3.0 (research-agent; non-commercial)',
        },
        timeoutMs: 7000,
        maxRetries: 0,
        bypassCache: ctx.bypassCache,
      });
      report.queriesExecuted.push(q);
      report.retries += resp.retries;
      if (resp.cacheHit) report.cacheHits++;
      if (resp.status) report.httpStatuses.push(resp.status);
      if (!resp.ok) {
        report.errors.push(`"${q}": ${resp.error || 'erro'}`);
        if (resp.status === 403 || resp.status === 429) {
          report.limitations.push('Reddit bloqueou acesso anônimo vindo do IP do servidor (exige OAuth da Reddit API em ambientes cloud).');
          break;
        }
        continue;
      }
      report.pagesFetched++;
      try {
        const payload = JSON.parse(resp.text) as {
          data?: {
            children?: Array<{
              data?: {
                id?: string;
                title?: string;
                selftext?: string;
                permalink?: string;
                score?: number;
                num_comments?: number;
                subreddit_name_prefixed?: string;
                created_utc?: number;
              };
            }>;
          };
        };
        const children = payload.data?.children || [];
        for (const ch of children) {
          const post = ch.data;
          if (!post?.title || !post?.permalink) continue;
          const urlPost = `https://www.reddit.com${post.permalink}`;
          items.push({
            id: `rd_${post.id || items.length}`,
            canonicalKey: buildCanonicalRepoKey(urlPost),
            sourceAdapters: ['reddit'],
            primaryAdapter: 'reddit',
            category: 'discussion',
            name: String(post.title).slice(0, 140),
            url: urlPost,
            description: `${post.subreddit_name_prefixed || 'Reddit'}: ${String(post.selftext || 'Discussão da comunidade.').replace(/\s+/g, ' ').slice(0, 240)}`,
            stars: typeof post.score === 'number' ? post.score : undefined,
            openIssues: typeof post.num_comments === 'number' ? post.num_comments : undefined,
            lastUpdated: post.created_utc ? new Date(post.created_utc * 1000).toISOString() : undefined,
            officialSource: false,
          });
        }
      } catch {
        report.errors.push(`"${q}": resposta não JSON (possível bloqueio HTML anti-bot do Reddit).`);
        report.limitations.push('Reddit não retornou JSON válido nesta requisição.');
      }
    }

    report.itemsReturned = items.length;
    report.status = inferStatusFromErrors(items.length, report.httpStatuses, report.errors);
    report.latencyMs = Date.now() - t0;
    return { report, items };
  },
  async probe() {
    const out = await this.run({ queries: ['mcp server'], maxPages: 1, perPage: 3 });
    return out.report;
  },
};

// 7. Google Search Grounding Adapter (Gemini API)
export const googleSearchAdapter: ResearchAdapter = {
  id: 'google_search',
  label: 'Google Search Grounding (Gemini)',
  async run(ctx) {
    const t0 = Date.now();
    if (ctx.simulateFailureStatus) {
      return finalizeSimulatedFailure('google_search', 'Google Search Grounding (Gemini)', ctx.simulateFailureStatus, t0, ctx.usedAsFallback);
    }
    const report = createEmptyReport('google_search', 'Google Search Grounding (Gemini)', Boolean(ctx.usedAsFallback));
    const ai = getOptionalGeminiClient();
    if (!ai) {
      report.status = 'auth_required';
      report.limitations.push('GEMINI_API_KEY não configurada no servidor.');
      report.latencyMs = Date.now() - t0;
      return { report, items: [] };
    }

    const q = ctx.queries[0] || '';
    if (!q) {
      report.status = 'skipped';
      return { report, items: [] };
    }
    report.queriesExecuted.push(q);
    try {
      const resp = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: `Faça uma busca objetiva na web sobre: "${q}". Liste até 5 ferramentas, documentações oficiais ou artigos realmente retornados pela busca. Não invente links nem números.`,
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });
      const chunks = resp.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const seen = new Set<string>();
      const webSources: Array<{ title: string; uri: string }> = [];
      const items: ResearchItemNormalized[] = [];
      for (const ch of chunks) {
        const uri = ch?.web?.uri;
        if (typeof uri !== 'string' || !/^https?:\/\//i.test(uri) || seen.has(uri)) continue;
        seen.add(uri);
        const title = typeof ch?.web?.title === 'string' && ch.web.title.trim() ? ch.web.title.trim() : uri;
        webSources.push({ title, uri });
        items.push({
          id: `gs_${webSources.length}`,
          canonicalKey: buildCanonicalRepoKey(uri),
          sourceAdapters: ['google_search'],
          primaryAdapter: 'google_search',
          category: 'docs',
          name: title.slice(0, 120),
          url: uri,
          description: 'Fonte web retornada pelo Google Search Grounding.',
          officialSource: /(github\.com|gitlab\.com|modelcontextprotocol\.io|npmjs\.com|arxiv\.org|huggingface\.co|docs\.)/i.test(uri),
        });
      }
      report.pagesFetched = 1;
      report.httpStatuses.push(200);
      report.itemsReturned = items.length;
      report.status = items.length > 0 ? 'ok' : 'unavailable';
      if (items.length === 0) {
        report.limitations.push('Google Search Grounding respondeu sem groundingChunks.');
      }
      report.latencyMs = Date.now() - t0;
      return { report, items, webSources, webSummary: String(resp.text || '').trim().slice(0, 1000) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const is429 = /429|RESOURCE_EXHAUSTED|quota/i.test(msg);
      report.status = is429 ? 'rate_limited' : 'error';
      if (is429) report.httpStatuses.push(429);
      report.errors.push(msg.slice(0, 400));
      report.limitations.push(
        is429
          ? 'Cota do Google Search Grounding atingida (HTTP 429). Fallback automático acionado nas demais plataformas.'
          : 'Erro ao consultar Google Search Grounding.'
      );
      report.latencyMs = Date.now() - t0;
      return { report, items: [] };
    }
  },
  async probe() {
    const out = await this.run({ queries: ['official Model Context Protocol documentation'] });
    return out.report;
  },
};

export const ALL_RESEARCH_ADAPTERS: ResearchAdapter[] = [
  githubAdapter,
  gitlabAdapter,
  npmAdapter,
  huggingFaceAdapter,
  arxivAdapter,
  redditAdapter,
  googleSearchAdapter,
];

export const ADAPTER_BY_ID = new Map<ResearchAdapterId, ResearchAdapter>(
  ALL_RESEARCH_ADAPTERS.map((a) => [a.id, a])
);
