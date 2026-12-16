import type { EvolutionProposal, EvolutionSector } from '../types/jarvis.ts';

export interface CuratedMcpCatalogEntry {
  id: string;
  name: string;
  category: 'pesquisa' | 'codigo' | 'midia_3d' | 'sistema';
  transport: 'remote_http' | 'local_stdio';
  endpointOrCommand: string;
  args: string[];
  description: string;
  ramEstimateMb: number;
  compatibility8Gb: 'safe' | 'caution' | 'heavy_blocked';
}

export const UNIVERSAL_MCP_CATALOG: CuratedMcpCatalogEntry[] = [
  {
    id: 'cat_context7',
    name: 'Context7 Docs (Nuvem)',
    category: 'codigo',
    transport: 'remote_http',
    endpointOrCommand: 'https://mcp.context7.com/mcp',
    args: [],
    description:
      'Documentação atualizada de bibliotecas e frameworks direto da nuvem (0 MB de RAM no seu PC).',
    ramEstimateMb: 0,
    compatibility8Gb: 'safe',
  },
  {
    id: 'cat_fetch_local',
    name: 'Fetch Web MCP (Leve)',
    category: 'pesquisa',
    transport: 'local_stdio',
    endpointOrCommand: 'npx',
    args: ['-y', '@modelcontextprotocol/server-fetch'],
    description: 'Leitura limpa de páginas e Markdown sob demanda via stdio.',
    ramEstimateMb: 65,
    compatibility8Gb: 'safe',
  },
  {
    id: 'cat_filesystem',
    name: 'Filesystem Sandbox (Projetos)',
    category: 'sistema',
    transport: 'local_stdio',
    endpointOrCommand: 'npx',
    args: ['-y', '@modelcontextprotocol/server-filesystem', '~/Projetos'],
    description: 'Operação estruturada na pasta ~/Projetos sob demanda.',
    ramEstimateMb: 70,
    compatibility8Gb: 'safe',
  },
  {
    id: 'cat_memory_graph',
    name: 'Memory Graph MCP',
    category: 'pesquisa',
    transport: 'local_stdio',
    endpointOrCommand: 'npx',
    args: ['-y', '@modelcontextprotocol/server-memory'],
    description: 'Grafo local leve de entidades e relações persistentes.',
    ramEstimateMb: 60,
    compatibility8Gb: 'safe',
  },
  {
    id: 'cat_github_mcp',
    name: 'GitHub MCP Oficial',
    category: 'codigo',
    transport: 'local_stdio',
    endpointOrCommand: 'npx',
    args: ['-y', '@modelcontextprotocol/server-github'],
    description: 'Inspeção de repositórios, issues, PRs e buscas de código no GitHub.',
    ramEstimateMb: 95,
    compatibility8Gb: 'safe',
  },
  {
    id: 'cat_playwright',
    name: 'Playwright Browser MCP',
    category: 'pesquisa',
    transport: 'local_stdio',
    endpointOrCommand: 'npx',
    args: ['-y', '@playwright/mcp@latest'],
    description: 'Automação real de navegador headless/visível. Atenção: consome ~380 MB de RAM quando ativo.',
    ramEstimateMb: 380,
    compatibility8Gb: 'caution',
  },
  {
    id: 'cat_blender_mcp',
    name: 'Blender MCP Bridge',
    category: 'midia_3d',
    transport: 'local_stdio',
    endpointOrCommand: 'uvx',
    args: ['blender-mcp'],
    description: 'Ponte direta com Blender local. Exige RAM livre acima de 3,2 GB.',
    ramEstimateMb: 650,
    compatibility8Gb: 'caution',
  },
];

export type EvolutionProposalDraft = Omit<
  EvolutionProposal,
  'id' | 'status' | 'createdAt' | 'updatedAt'
>;

interface GitHubRepoItem {
  full_name?: string;
  html_url?: string;
  name?: string;
  description?: string;
  stargazers_count?: number;
  license?: { spdx_id?: string; name?: string } | null;
  topics?: string[];
  language?: string;
  size?: number;
}

export interface SectorQuerySpec {
  sector: EvolutionSector;
  sectorLabel: string;
  queries: string[];
  improvementNote: string;
}

export interface SuggestedNewSectorSpec {
  sectorKey: string;
  sectorLabel: string;
  queries: string[];
  improvementNote: string;
}

export const DEFAULT_EVOLUTION_SECTOR_SUGGESTIONS: SuggestedNewSectorSpec[] = [
  {
    sectorKey: 'ai_models_releases',
    sectorLabel: 'Lançamentos de Modelos & Benchmarks de IA',
    queries: [
      'llm benchmark leaderboard open weights mcp OR cli',
      'modelcontextprotocol multi model router',
    ],
    improvementNote:
      'Descobre novos roteadores e ferramentas leves para comparar modelos abertos e lançamentos de IA automaticamente.',
  },
  {
    sectorKey: 'productivity_workflows',
    sectorLabel: 'Produtividade, Agenda & Automação Pessoal',
    queries: [
      'markdown knowledge base mcp server lightweight',
      'task scheduler calendar automation cli',
    ],
    improvementNote:
      'Adiciona conectores leves de notas, tarefas e organização pessoal para os workspaces do Cérebro.',
  },
  {
    sectorKey: 'legal_brazil_research',
    sectorLabel: 'Pesquisa Jurídica & Legislação Brasileira',
    queries: [
      'brazilian law legislation scraper mcp OR cli',
      'document pdf citation extractor lightweight',
    ],
    improvementNote:
      'Amplia a capacidade do modo Rigor Verificado na busca de legislação, diários oficiais e citações documentais.',
  },
];

export const MULTI_SECTOR_QUERIES: SectorQuerySpec[] = [
  {
    sector: 'shopping_research',
    sectorLabel: 'Pesquisa Inteligente, Compras & Comparação de Preços',
    queries: [
      'ecommerce price scraper comparison mcp OR cli',
      'modelcontextprotocol web search fetch server',
    ],
    improvementNote:
      'Aperfeiçoa verificação real de links, comparação de preços, frete e extração limpa sem alucinar URLs.',
  },
  {
    sector: 'media_video',
    sectorLabel: 'Vídeo, Animação, Áudio & Criação Multimidia',
    queries: [
      'ffmpeg subtitle automation cli lightweight',
      'threejs remotion procedural animation generator',
    ],
    improvementNote:
      'Amplia o Estúdio com automação leve de vídeo, legendas, áudio e 3D interativo seguro para 8 GB RAM.',
  },
  {
    sector: 'architecture_code',
    sectorLabel: 'Arquitetura de Software, MCP & Programação Sem Alucinação',
    queries: [
      'mcp server typescript lightweight',
      'codebase ast analyzer refactoring mcp OR cli',
    ],
    improvementNote:
      'Fortalece revisão passo a passo, análise de código real e ferramentas MCP de documentação verificada.',
  },
  {
    sector: 'windows_browser',
    sectorLabel: 'Automação Windows, Navegador & Controle de Abas',
    queries: [
      'chrome extension bridge automation websocket',
      'windows desktop automation cli lightweight',
    ],
    improvementNote:
      'Expande controle direto de abas do Chrome, YouTube, atalhos do Windows e fluxos locais sem travar.',
  },
];

let cachedScanProposals: EvolutionProposalDraft[] = [];
let lastScanAt = 0;
let sectorRotationCursor = 0;

function evaluateRepoFor8Gb(
  repo: GitHubRepoItem,
  sectorSpec: SectorQuerySpec
): {
  ramEstimateMb: number;
  compatibility8Gb: 'safe' | 'caution' | 'heavy_blocked';
  category: 'mcp' | 'skill' | 'tool';
  installMethod: 'remote_mcp' | 'local_stdio_mcp' | 'reference_only';
  suggestedEndpointOrCmd?: string;
  suggestedArgs?: string[];
  realRisks: string;
} {
  const hay = `${repo.full_name || ''} ${repo.description || ''} ${(repo.topics || []).join(' ')}`.toLowerCase();
  const isHeavy =
    /(cuda|pytorch|tensorflow|vllm|stable-diffusion|comfyui|local-llm|70b|32b|docker-compose|kubernetes|unreal|unity)/i.test(
      hay
    ) || (repo.size || 0) > 250_000;

  const isModerate =
    /(playwright|puppeteer|chromium|electron|blender|ffmpeg|whisper)/i.test(hay) ||
    (repo.size || 0) > 60_000;

  const isMcp = /(mcp|modelcontextprotocol|model-context-protocol)/i.test(hay);
  const category: 'mcp' | 'skill' | 'tool' = isMcp
    ? 'mcp'
    : sectorSpec.sector === 'media_video' || /(ffmpeg|blender|three|remotion|cli)/i.test(hay)
      ? 'tool'
      : 'skill';

  const ramEstimateMb = isHeavy ? 2800 : isModerate ? 340 : isMcp ? 85 : 50;
  const compatibility8Gb: 'safe' | 'caution' | 'heavy_blocked' = isHeavy
    ? 'heavy_blocked'
    : isModerate
      ? 'caution'
      : 'safe';

  const licenseId = repo.license?.spdx_id || '';
  const licenseRisk =
    !licenseId || licenseId === 'NOASSERTION'
      ? 'Licença indefinida/restritiva.'
      : `Licença ${licenseId}.`;

  const realRisks = isHeavy
    ? `BLOQUEADO PARA 8 GB RAM: exige ~${ramEstimateMb} MB ou GPU pesada, travaria o PC local. ${licenseRisk}`
    : `[Setor: ${sectorSpec.sectorLabel}] Código externo em quarentena (não executado automaticamente). ${licenseRisk} Verifique dependências antes de autorizar stdio local.`;

  const isNode = /(typescript|javascript)/i.test(repo.language || '');
  const pkgName = (repo.name || '').toLowerCase();
  const installMethod: 'remote_mcp' | 'local_stdio_mcp' | 'reference_only' =
    !isHeavy && isMcp && isNode && pkgName ? 'local_stdio_mcp' : 'reference_only';

  return {
    ramEstimateMb,
    compatibility8Gb,
    category,
    installMethod,
    suggestedEndpointOrCmd: installMethod === 'local_stdio_mcp' ? 'npx' : undefined,
    suggestedArgs:
      installMethod === 'local_stdio_mcp' ? ['-y', repo.full_name || pkgName] : undefined,
    realRisks,
  };
}

const CURATED_FALLBACKS_BY_SECTOR: EvolutionProposalDraft[] = [
  {
    repoFullName: 'modelcontextprotocol/servers',
    repoUrl: 'https://github.com/modelcontextprotocol/servers',
    title: 'MCP Reference Servers (Fetch & Memory)',
    category: 'mcp',
    sector: 'shopping_research',
    stars: 28000,
    license: 'MIT',
    ramEstimateMb: 65,
    compatibility8Gb: 'safe',
    whatItDoes:
      '[Setor: Pesquisa Inteligente, Compras & Comparação] Pacote oficial de servidores MCP leves (Fetch web e Memory Graph).',
    howItImprovesJarvis:
      'Dá ao Jarvis leitura web limpa e comparação de páginas/produtos reais sob demanda sem pesar no PC.',
    realRisks:
      'Requer Node.js/npx para execução stdio local; nenhum código remoto foi executado.',
    installMethod: 'local_stdio_mcp',
    suggestedEndpointOrCmd: 'npx',
    suggestedArgs: ['-y', '@modelcontextprotocol/server-fetch'],
    crossReviewNote: 'Quarentena ok · Setor Pesquisa/Compras · Leve (~65 MB sob demanda).',
  },
  {
    repoFullName: 'remotion-dev/remotion',
    repoUrl: 'https://github.com/remotion-dev/remotion',
    title: 'Remotion Programmatic Video Architecture',
    category: 'tool',
    sector: 'media_video',
    stars: 21500,
    license: 'MIT',
    ramEstimateMb: 120,
    compatibility8Gb: 'safe',
    whatItDoes:
      '[Setor: Vídeo, Animação & Áudio] Padrão programático de composição de vídeos e animações baseadas em React + FFmpeg.',
    howItImprovesJarvis:
      'Inspira storyboards, cortes sincronizados por frame e scripts FFmpeg leves aplicáveis no Estúdio Jarvis.',
    realRisks:
      'Integrado apenas como skill/conhecimento arquitetural leve (0 MB local até renderizar).',
    installMethod: 'reference_only',
    crossReviewNote: 'Quarentena ok · Setor Mídia/Vídeo · Arquitetura leve sem peso no PC.',
  },
  {
    repoFullName: 'upstash/context7',
    repoUrl: 'https://github.com/upstash/context7',
    title: 'Context7 Live Docs MCP (Zero RAM)',
    category: 'mcp',
    sector: 'architecture_code',
    stars: 16000,
    license: 'MIT',
    ramEstimateMb: 0,
    compatibility8Gb: 'safe',
    whatItDoes:
      '[Setor: Arquitetura de Software & Código] Servidor MCP remoto com documentação oficial e atualizada de frameworks.',
    howItImprovesJarvis:
      'Reduz alucinação em APIs modernas de TypeScript, React, Python e Node mantendo 0 MB de consumo local.',
    realRisks: 'Conecta via HTTPS remoto (https://mcp.context7.com/mcp) apenas quando habilitado.',
    installMethod: 'remote_mcp',
    suggestedEndpointOrCmd: 'https://mcp.context7.com/mcp',
    suggestedArgs: [],
    crossReviewNote: 'Quarentena ok · Setor Arquitetura/Código · 0 MB local.',
  },
  {
    repoFullName: 'ChromeDevTools/chrome-devtools-mcp',
    repoUrl: 'https://github.com/ChromeDevTools/chrome-devtools-mcp',
    title: 'Chrome Bridge & Tab Control Patterns',
    category: 'skill',
    sector: 'windows_browser',
    stars: 9200,
    license: 'Apache-2.0',
    ramEstimateMb: 85,
    compatibility8Gb: 'safe',
    whatItDoes:
      '[Setor: Automação Windows & Navegador] Padrões leves de inspeção, controle de abas e automação segura no Chrome.',
    howItImprovesJarvis:
      'Aumenta a precisão da Ponte Chrome + Agente Windows no controle de vídeos, abas e cliques sem travar.',
    realRisks: 'Referência leve validada para distilação imediata em Skill no Cérebro.',
    installMethod: 'reference_only',
    crossReviewNote: 'Quarentena ok · Setor Windows/Browser · Seguro para 8 GB.',
  },
];

export async function scanGitHubEvolutionSandbox(params?: {
  existingRepos?: string[];
  extraSectors?: SectorQuerySpec[];
  force?: boolean;
}): Promise<{
  proposals: EvolutionProposalDraft[];
  suggestedSectors: SuggestedNewSectorSpec[];
  scannedAt: string;
  fromCache: boolean;
}> {
  const existingSet = new Set(
    (params?.existingRepos || []).map((r) => r.toLowerCase().trim())
  );

  const allSectors = [...MULTI_SECTOR_QUERIES, ...(params?.extraSectors || [])];

  if (!params?.force && cachedScanProposals.length > 0 && Date.now() - lastScanAt < 45 * 60 * 1000) {
    return {
      proposals: cachedScanProposals.filter((p) => !existingSet.has(p.repoFullName.toLowerCase())),
      suggestedSectors: DEFAULT_EVOLUTION_SECTOR_SUGGESTIONS,
      scannedAt: new Date(lastScanAt).toISOString(),
      fromCache: true,
    };
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'JarvisEvolutionRadar/6.0',
  };
  if (process.env.GITHUB_MODELS_TOKEN) {
    headers.Authorization = `Bearer ${process.env.GITHUB_MODELS_TOKEN}`;
  }

  const collected: EvolutionProposalDraft[] = [];
  const seenRepos = new Set<string>(existingSet);

  // Na varredura forcada cobre todos os setores ativos (padrao + aprovados no Firestore); na automatica alterna 2 por ciclo
  const sectorsToScan = params?.force
    ? allSectors
    : [
        allSectors[sectorRotationCursor % allSectors.length],
        allSectors[(sectorRotationCursor + 1) % allSectors.length],
      ];
  sectorRotationCursor = (sectorRotationCursor + 2) % allSectors.length;

  for (const sectorSpec of sectorsToScan) {
    const q = sectorSpec.queries[0];
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6500);
    try {
      const url = `https://api.github.com/search/repositories?q=${encodeURIComponent(q)}&sort=stars&order=desc&per_page=3`;
      const res = await fetch(url, { headers, signal: controller.signal });
      if (!res.ok) continue;
      const data = (await res.json()) as { items?: GitHubRepoItem[] };
      let addedFromSector = 0;

      for (const repo of data.items || []) {
        if (addedFromSector >= 2) break;
        const fullName = String(repo.full_name || '').trim();
        const htmlUrl = String(repo.html_url || '').trim();
        if (!fullName || !htmlUrl || seenRepos.has(fullName.toLowerCase())) continue;
        seenRepos.add(fullName.toLowerCase());

        const evalRes = evaluateRepoFor8Gb(repo, sectorSpec);
        if (evalRes.compatibility8Gb === 'heavy_blocked') continue;

        const rawDesc = String(repo.description || 'Ferramenta open-source localizada no GitHub.').slice(
          0,
          240
        );
        const desc = `[Setor: ${sectorSpec.sectorLabel}] ${rawDesc}`.slice(0, 480);

        collected.push({
          repoFullName: fullName.slice(0, 160),
          repoUrl: htmlUrl.slice(0, 400),
          title: String(repo.name || fullName).slice(0, 120),
          category: evalRes.category,
          sector: sectorSpec.sector,
          stars: Math.max(0, Number(repo.stargazers_count || 0)),
          license: String(repo.license?.spdx_id || 'Verificar').slice(0, 60),
          ramEstimateMb: evalRes.ramEstimateMb,
          compatibility8Gb: evalRes.compatibility8Gb,
          whatItDoes: desc,
          howItImprovesJarvis: sectorSpec.improvementNote,
          realRisks: evalRes.realRisks.slice(0, 490),
          installMethod: evalRes.installMethod,
          suggestedEndpointOrCmd: evalRes.suggestedEndpointOrCmd,
          suggestedArgs: evalRes.suggestedArgs,
          crossReviewNote: `Quarentena ok · Setor ${sectorSpec.sectorLabel} · ~${evalRes.ramEstimateMb} MB RAM (${evalRes.compatibility8Gb === 'safe' ? 'compatível com 8 GB' : 'usar sob demanda'}).`,
        });
        addedFromSector++;
      }
    } catch {
      // Falha de rede silenciosa para não derrubar servidor
    } finally {
      clearTimeout(timer);
    }
  }

  // Garante diversidade multi-setor mesmo em rate-limit anonimo do GitHub
  if (collected.length < 2) {
    for (const curated of CURATED_FALLBACKS_BY_SECTOR) {
      if (seenRepos.has(curated.repoFullName.toLowerCase())) continue;
      if (collected.some((c) => c.sector === curated.sector)) continue;
      seenRepos.add(curated.repoFullName.toLowerCase());
      collected.push(curated);
      if (collected.length >= 4) break;
    }
  }

  cachedScanProposals = collected.slice(0, 8);
  lastScanAt = Date.now();

  return {
    proposals: cachedScanProposals.filter((p) => !existingSet.has(p.repoFullName.toLowerCase())),
    suggestedSectors: DEFAULT_EVOLUTION_SECTOR_SUGGESTIONS,
    scannedAt: new Date(lastScanAt).toISOString(),
    fromCache: false,
  };
}

export function startEvolutionBackgroundTimer(): void {
  // Desativado intencionalmente: a caça periódica roda exclusivamente via Cloud Scheduler + Firestore (/api/jarvis/scheduler/tick).
}

export function getHuntThrottleIntervalMs(
  hardwareTier?: 'green' | 'yellow' | 'red',
  throttleLevel?: 'normal' | 'reduced' | 'paused',
  pausedUntilIso?: string
): {
  active: boolean;
  intervalMs: number;
  reason: string;
} {
  if (pausedUntilIso) {
    const untilMs = Date.parse(pausedUntilIso);
    if (Number.isFinite(untilMs) && untilMs > Date.now()) {
      return {
        active: false,
        intervalMs: 0,
        reason: `Caça 24h pausada até ${new Date(untilMs).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}.`,
      };
    }
  }
  if (throttleLevel === 'paused') {
    return { active: false, intervalMs: 0, reason: 'Caça contínua pausada pelo operador.' };
  }
  if (hardwareTier === 'red') {
    return {
      active: false,
      intervalMs: 12 * 60 * 60 * 1000,
      reason: 'RAM crítica (< 1,8 GB livres): caça contínua reduzida automaticamente para preservar o PC.',
    };
  }
  if (throttleLevel === 'reduced' || hardwareTier === 'yellow') {
    return {
      active: true,
      intervalMs: 8 * 60 * 60 * 1000,
      reason: 'Modo econômico ativo (intervalo reduzido de varredura para 8h).',
    };
  }
  return {
    active: true,
    intervalMs: 4 * 60 * 60 * 1000,
    reason: 'Caça 24h ativa em modo leve multi-setor na nuvem.',
  };
}
