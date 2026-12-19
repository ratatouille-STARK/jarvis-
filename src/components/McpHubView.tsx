import React, { useEffect, useState } from 'react';
import {
  Blocks,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  ExternalLink,
  KeyRound,
  Laptop,
  Plus,
  RefreshCw,
  Trash2,
  Wrench,
} from 'lucide-react';
import {
  discoverLocalMcpToolsClient,
  discoverRemoteMcpToolsClient,
} from '../lib/localBridge';
import { InlineCopyButton } from './CopyableBlockCard';
import type { CloudProviderStatus, McpServerConfig, McpToolSchema } from '../types/jarvis';

interface CatalogEntry {
  id: string;
  name: string;
  category: string;
  transport: 'remote_http' | 'local_stdio';
  endpointOrCommand: string;
  args: string[];
  description: string;
  ramEstimateMb: number;
  compatibility8Gb: 'safe' | 'caution' | 'heavy_blocked';
}

interface McpHubViewProps {
  mcpServers: McpServerConfig[];
  activeMcpIds?: string[];
  agentConnected: boolean;
  agentUrl: string;
  agentToken: string;
  pendingEvolutionCount?: number;
  onRunGitHubEvolutionScan?: (force?: boolean) => Promise<number>;
  onOpenApprovals?: () => void;
  onAddMcpServer: (input: {
    name: string;
    transport: 'remote_http' | 'local_stdio';
    endpointOrCommand: string;
    args: string[];
    description: string;
    requireConcession: boolean;
  }) => Promise<McpServerConfig>;
  onUpdateDiscoveredTools: (
    serverId: string,
    tools: McpToolSchema[],
    status: 'ok' | 'error',
    message?: string
  ) => void;
  onToggleMcpEnabled: (serverId: string, enabled: boolean) => Promise<void>;
  onDeleteMcpServer: (serverId: string) => Promise<void>;
}

export function McpHubView({
  mcpServers,
  activeMcpIds = [],
  agentConnected,
  agentUrl,
  agentToken,
  pendingEvolutionCount = 0,
  onRunGitHubEvolutionScan,
  onOpenApprovals,
  onAddMcpServer,
  onUpdateDiscoveredTools,
  onToggleMcpEnabled,
  onDeleteMcpServer,
}: McpHubViewProps) {
  const [providers, setProviders] = useState<CloudProviderStatus[]>([]);
  const [loadingProviders, setLoadingProviders] = useState(true);
  const [refreshingProviders, setRefreshingProviders] = useState(false);
  const [catalog, setCatalog] = useState<CatalogEntry[]>([]);
  const [addingCatalogId, setAddingCatalogId] = useState<string | null>(null);
  const [scanningEvolution, setScanningEvolution] = useState(false);
  const [evolutionMsg, setEvolutionMsg] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [transport, setTransport] = useState<'remote_http' | 'local_stdio'>('remote_http');
  const [endpointOrCommand, setEndpointOrCommand] = useState('');
  const [argsText, setArgsText] = useState('');
  const [description, setDescription] = useState('');
  const [requireConcession, setRequireConcession] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [testingId, setTestingId] = useState<string | null>(null);
  const [copiedEnvKey, setCopiedEnvKey] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const handleCopyEnvVar = async (envVarName: string) => {
    try {
      await navigator.clipboard.writeText(envVarName);
      setCopiedEnvKey(envVarName);
      setTimeout(() => setCopiedEnvKey(null), 1800);
    } catch {
      // Clipboard indisponivel
    }
  };

  const loadProviders = async (refresh = false) => {
    if (refresh) setRefreshingProviders(true);
    try {
      const res = await fetch(refresh ? '/api/jarvis/providers/refresh' : '/api/jarvis/providers', {
        method: refresh ? 'POST' : 'GET',
      });
      const data = (await res.json()) as { providers?: CloudProviderStatus[] };
      if (Array.isArray(data.providers)) {
        setProviders(data.providers);
      }
    } catch {
      // Silencioso
    } finally {
      setLoadingProviders(false);
      setRefreshingProviders(false);
    }
  };

  useEffect(() => {
    void loadProviders(false);
    fetch('/api/jarvis/mcp/catalog')
      .then((r) => r.json())
      .then((d: { catalog?: CatalogEntry[] }) => {
        if (Array.isArray(d.catalog)) setCatalog(d.catalog);
      })
      .catch(() => {});
  }, []);

  const handleInstallCatalogEntry = async (entry: CatalogEntry) => {
    setAddingCatalogId(entry.id);
    setFormError(null);
    try {
      const created = await onAddMcpServer({
        name: entry.name,
        transport: entry.transport,
        endpointOrCommand: entry.endpointOrCommand,
        args: entry.args,
        description: entry.description,
        requireConcession: true,
      });
      await handleDiscover(created);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao conectar item do catálogo MCP.');
    } finally {
      setAddingCatalogId(null);
    }
  };

  const handleScanEvolution = async () => {
    if (!onRunGitHubEvolutionScan || scanningEvolution) return;
    setScanningEvolution(true);
    setEvolutionMsg(null);
    try {
      const added = await onRunGitHubEvolutionScan(true);
      setEvolutionMsg(
        added > 0
          ? `${added} nova(s) proposta(s) enviada(s) para quarentena na aba Permissões.`
          : 'Nenhuma novidade inédita acima das propostas já existentes na fila.'
      );
    } catch (err) {
      setEvolutionMsg(err instanceof Error ? err.message : 'Falha na varredura em quarentena.');
    } finally {
      setScanningEvolution(false);
    }
  };

  const handleDiscover = async (srv: McpServerConfig) => {
    setTestingId(srv.id);
    try {
      let tools: McpToolSchema[] = [];
      if (srv.transport === 'remote_http') {
        tools = await discoverRemoteMcpToolsClient(srv.endpointOrCommand);
      } else {
        if (!agentConnected) {
          throw new Error('Conecte o Agente Local v6.0 para testar plugins MCP locais (stdio).');
        }
        tools = await discoverLocalMcpToolsClient(
          agentUrl,
          agentToken,
          srv.endpointOrCommand,
          srv.args
        );
      }
      onUpdateDiscoveredTools(
        srv.id,
        tools,
        'ok',
        `${tools.length} ferramenta${tools.length === 1 ? '' : 's'} pronta${tools.length === 1 ? '' : 's'} para uso.`
      );
    } catch (err) {
      onUpdateDiscoveredTools(
        srv.id,
        srv.discoveredTools || [],
        'error',
        err instanceof Error ? err.message : 'Falha ao testar servidor MCP.'
      );
    } finally {
      setTestingId(null);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!name.trim() || !endpointOrCommand.trim() || submitting) return;

    if (transport === 'remote_http' && !/^https:\/\//i.test(endpointOrCommand.trim())) {
      setFormError('Servidores MCP remotos exigem URL https:// válida.');
      return;
    }

    setSubmitting(true);
    try {
      const parsedArgs =
        transport === 'local_stdio'
          ? argsText
              .split(/\s+/)
              .map((a) => a.trim())
              .filter(Boolean)
          : [];
      const created = await onAddMcpServer({
        name: name.trim(),
        transport,
        endpointOrCommand: endpointOrCommand.trim(),
        args: parsedArgs,
        description: description.trim() || 'Plugin MCP conectado ao Jarvis.',
        requireConcession,
      });
      setName('');
      setEndpointOrCommand('');
      setArgsText('');
      setDescription('');
      await handleDiscover(created);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Erro ao registrar plugin MCP.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-8">
      {/* Roteador Gratuito de IAs na Nuvem */}
      <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
        <div className="flex flex-col justify-between gap-3 border-b border-white/[0.06] pb-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex items-center gap-2.5">
              <Cloud className="h-5 w-5 text-cyan-400" />
              <h3 className="font-display text-lg font-semibold text-slate-100">
                Roteador Gratuito de Inteligência na Nuvem
              </h3>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Tudo roda 100% na nuvem sem pesar no seu computador. Caso algum provedor atinja o limite gratuito momentâneo, o Jarvis alterna automaticamente para os provedores gratuitos configurados em <strong className="text-slate-200">Settings &gt; Secrets</strong>.
            </p>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            <span className="text-xs font-medium text-cyan-400 whitespace-nowrap tabular-nums">
              {providers.filter((p) => p.configured).length} / {providers.length || 5} ativos
            </span>
            <button
              type="button"
              disabled={refreshingProviders}
              onClick={() => void loadProviders(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${refreshingProviders ? 'animate-spin' : ''}`} />
              {refreshingProviders ? 'Consultando...' : 'Atualizar Catálogo'}
            </button>
          </div>
        </div>

        {loadingProviders ? (
          <p className="mt-4 text-xs text-slate-400">Consultando catálogos gratuitos em tempo real...</p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {providers.map((prov) => (
              <div
                key={prov.id}
                className="flex flex-col justify-between rounded-lg border border-white/[0.06] bg-[#0D121D] p-4"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-slate-100">{prov.name}</span>
                    <span
                      className={`text-[11px] font-medium whitespace-nowrap tabular-nums ${
                        !prov.configured
                          ? 'text-slate-500'
                          : prov.status === 'cooldown'
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                      }`}
                    >
                      {!prov.configured
                        ? 'Opcional (Secrets)'
                        : prov.status === 'cooldown'
                          ? `Pausa ${prov.cooldownRemainingSec}s`
                          : 'Pronto na nuvem'}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                    {prov.freeTierSummary}
                  </p>
                  {prov.activeCeilingModel && (
                    <p className="mt-2 truncate font-mono text-[11px] text-cyan-300">
                      Teto ativo: {prov.activeCeilingModel}
                    </p>
                  )}
                </div>
                <p className="mt-2.5 truncate font-mono text-[11px] text-slate-500">
                  {prov.models.slice(0, 4).join(' · ')}
                </p>
              </div>
            ))}
          </div>
        )}

        {/* Guia Rapido de Ativacao (1 min) em Settings > Secrets */}
        {!loadingProviders && providers.some((p) => p.id !== 'gemini' && !p.configured) && (
          <div className="mt-5 border-t border-white/[0.06] pt-5">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div className="flex items-start gap-2.5">
                <KeyRound className="mt-0.5 h-4 w-4 text-amber-400 shrink-0" />
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    Guia Rápido de Ativação (1 min — Settings &gt; Secrets)
                  </h4>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Gere uma chave gratuita em qualquer provedor abaixo, copie o nome exato da variável e cole em{' '}
                    <strong className="text-slate-200">Settings &gt; Secrets</strong> no menu lateral do projeto.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={refreshingProviders}
                onClick={() => void loadProviders(true)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${refreshingProviders ? 'animate-spin' : ''}`} />
                Já colei em Secrets — Verificar agora
              </button>
            </div>

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {providers
                .filter((p) => p.id !== 'gemini')
                .map((prov) => {
                  const envName = prov.envVarName || '';
                  const isCopied = copiedEnvKey === envName;
                  return (
                    <div
                      key={`guide-${prov.id}`}
                      className="flex flex-col justify-between rounded-lg border border-white/[0.06] bg-[#0D121D] p-3.5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-100">{prov.name}</span>
                          <span
                            className={`text-[11px] font-medium whitespace-nowrap ${
                              prov.configured ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {prov.configured ? 'Ativo na nuvem' : 'Aguardando chave'}
                          </span>
                        </div>
                        {prov.setupHint && (
                          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                            {prov.setupHint}
                          </p>
                        )}
                      </div>

                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] pt-2.5">
                        {envName && (
                          <button
                            type="button"
                            onClick={() => void handleCopyEnvVar(envName)}
                            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.08] bg-[#131A29] px-2.5 py-1 font-mono text-[11px] text-slate-200 transition-colors hover:bg-white/[0.06] whitespace-nowrap shrink-0"
                          >
                            {isCopied ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-400" />
                                <span className="text-emerald-300">Copiado</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3 text-cyan-300" />
                                <span>{envName}</span>
                              </>
                            )}
                          </button>
                        )}
                        {prov.keySetupUrl && /^https:\/\//i.test(prov.keySetupUrl) && (
                          <a
                            href={prov.keySetupUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-cyan-300 transition-colors hover:text-cyan-200 whitespace-nowrap shrink-0"
                          >
                            <span>Abrir site</span>
                            <ExternalLink className="h-3 w-3" />
                          </a>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </section>

      {/* Radar de Auto-Evolucao GitHub em Quarentena */}
      <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-100">
              Radar de Auto-Evolução GitHub (Quarentena 8 GB)
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Varredura periódica na nuvem (somente metadados — nada é baixado ou executado no seu PC sem aprovação). Projetos pesados demais para 8 GB de RAM são bloqueados antes da fila.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {pendingEvolutionCount > 0 && onOpenApprovals && (
              <button
                type="button"
                onClick={onOpenApprovals}
                className="rounded-lg border border-amber-400/40 bg-amber-500/10 px-3 py-2 text-xs font-semibold text-amber-300 hover:bg-amber-500/20 whitespace-nowrap tabular-nums"
              >
                Ver {pendingEvolutionCount} proposta(s) na Fila
              </button>
            )}
            <button
              type="button"
              disabled={scanningEvolution || !onRunGitHubEvolutionScan}
              onClick={() => void handleScanEvolution()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-400/40 bg-cyan-500/15 px-3.5 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${scanningEvolution ? 'animate-spin' : ''}`} />
              {scanningEvolution ? 'Analisando GitHub...' : 'Varrer GitHub Agora'}
            </button>
          </div>
        </div>
        {evolutionMsg && (
          <p className="mt-3 text-xs text-cyan-300">{evolutionMsg}</p>
        )}
      </section>

      {/* Registro Universal de Plugins MCP */}
      <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Blocks className="h-5 w-5 text-amber-400" />
            <h3 className="font-display text-lg font-semibold text-slate-100">
              Registro Universal de Plugins MCP (Sob Demanda)
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs tabular-nums">
            <span className="rounded-md border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-1 font-medium text-cyan-200">
              {mcpServers.filter((s) => s.enabled).length} instalado(s) (0 MB ociosos)
            </span>
            <span
              className={`rounded-md border px-2.5 py-1 font-medium ${
                activeMcpIds.length > 0
                  ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-200'
                  : 'border-white/[0.08] bg-[#0D121D] text-slate-400'
              }`}
            >
              {activeMcpIds.length} ativo(s) agora
            </span>
          </div>
        </div>
        <p className="mt-1 text-xs leading-relaxed text-slate-400">
          Conecte servidores Model Context Protocol remotos (<code className="text-cyan-300">https://</code>) direto pela nuvem ou servidores locais (<code className="text-amber-300">stdio</code>) sob demanda com 0 MB em repouso. Todas as chamadas passam pela Fila de Concessão.
        </p>

        {catalog.length > 0 && (
          <div className="mt-4">
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Catálogo Rápido Sob Demanda (0 MB em repouso)
            </p>
            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {catalog.map((item) => {
                const alreadyAdded = mcpServers.some(
                  (s) =>
                    s.name.toLowerCase() === item.name.toLowerCase() ||
                    (s.endpointOrCommand === item.endpointOrCommand &&
                      s.args.join(' ') === item.args.join(' '))
                );
                const busy = addingCatalogId === item.id;
                return (
                  <div
                    key={item.id}
                    className="flex flex-col justify-between rounded-lg border border-white/[0.06] bg-[#0D121D] p-3.5"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-100 truncate">
                          {item.name}
                        </span>
                        <span
                          className={`font-mono text-[10px] tabular-nums shrink-0 ${
                            item.compatibility8Gb === 'safe'
                              ? 'text-emerald-400'
                              : 'text-amber-300'
                          }`}
                        >
                          ~{item.ramEstimateMb} MB
                        </span>
                      </div>
                      <p className="mt-1 line-clamp-2 text-[11px] text-slate-400">
                        {item.description}
                      </p>
                    </div>
                    <div className="mt-3 flex items-center gap-2">
                      <button
                        type="button"
                        disabled={alreadyAdded || busy}
                        onClick={() => void handleInstallCatalogEntry(item)}
                        className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-white/[0.08] bg-[#131A29] px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:border-amber-400/50 hover:text-amber-300 disabled:opacity-45"
                      >
                        <Plus className="h-3 w-3" />
                        {alreadyAdded
                          ? 'Já conectado'
                          : busy
                            ? 'Conectando...'
                            : 'Conectar Sob Demanda'}
                      </button>
                      <InlineCopyButton
                        text={`${item.endpointOrCommand} ${item.args.join(' ')}`.trim()}
                        label="Cmd"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        <form onSubmit={handleCreate} className="mt-5 grid gap-4 rounded-lg border border-white/[0.06] bg-[#0D121D] p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-medium text-slate-300">Nome do plugin</label>
              <input
                type="text"
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: GitHub MCP ou Context7"
                className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#131A29] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">Tipo de conexão</label>
              <select
                value={transport}
                onChange={(e) =>
                  setTransport(e.target.value as 'remote_http' | 'local_stdio')
                }
                className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#131A29] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
              >
                <option value="remote_http">Remoto na Nuvem (HTTPS)</option>
                <option value="local_stdio">Local no PC (stdio via Agente v6.0)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">
                {transport === 'remote_http' ? 'Endpoint HTTPS do MCP' : 'Comando executável'}
              </label>
              <input
                type="text"
                maxLength={300}
                value={endpointOrCommand}
                onChange={(e) => setEndpointOrCommand(e.target.value)}
                placeholder={
                  transport === 'remote_http'
                    ? 'https://mcp.exemplo.com/mcp'
                    : 'npx'
                }
                className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#131A29] px-3 py-2 font-mono text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            {transport === 'local_stdio' && (
              <div>
                <label className="block text-xs font-medium text-slate-300">
                  Argumentos (separados por espaço)
                </label>
                <input
                  type="text"
                  value={argsText}
                  onChange={(e) => setArgsText(e.target.value)}
                  placeholder="Ex: -y @modelcontextprotocol/server-filesystem C:\\Projetos"
                  className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#131A29] px-3 py-2 font-mono text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
                />
              </div>
            )}

            <div className={transport === 'remote_http' ? 'sm:col-span-2' : ''}>
              <label className="block text-xs font-medium text-slate-300">
                Finalidade deste conector
              </label>
              <input
                type="text"
                maxLength={300}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ex: Consultar documentação técnica em tempo real ou gerenciar issues"
                className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#131A29] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={requireConcession}
                onChange={(e) => setRequireConcession(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-600 bg-slate-900 accent-amber-500"
              />
              Exigir aprovação explícita na Fila de Concessão antes de executar ferramentas
            </label>

            <button
              type="submit"
              disabled={submitting || !name.trim() || !endpointOrCommand.trim()}
              className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              {submitting ? 'Conectando...' : 'Conectar & Descobrir Ferramentas'}
            </button>
          </div>

          {formError && <p className="text-xs text-rose-400">{formError}</p>}
        </form>

        <div className="mt-5 space-y-3">
          {mcpServers.length > 0 && (
            <p className="text-[11px] text-slate-400">
              Execução sob demanda ativa: conectores instalados permanecem ociosos (0 MB de RAM) e só conectam durante a tarefa solicitada.
            </p>
          )}
          {mcpServers.length === 0 ? (
            <div className="rounded-lg border border-white/[0.06] bg-[#0D121D] p-5 text-center">
              <p className="text-sm text-slate-300">Nenhum plugin MCP registrado ainda.</p>
              <p className="mt-1 text-xs text-slate-500">
                Adicione qualquer servidor MCP remoto (HTTPS) ou local (stdio) acima para expandir as ferramentas do Jarvis.
              </p>
            </div>
          ) : (
            mcpServers.map((srv) => {
              const isTesting = testingId === srv.id;
              const isRunningNow = activeMcpIds.includes(srv.id);
              const tools = srv.discoveredTools || [];
              return (
                <div
                  key={srv.id}
                  className="rounded-lg border border-white/[0.06] bg-[#0D121D] p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
                        <span className="inline-flex items-center gap-1 font-medium text-cyan-400">
                          {srv.transport === 'remote_http' ? (
                            <Cloud className="h-3.5 w-3.5" />
                          ) : (
                            <Laptop className="h-3.5 w-3.5" />
                          )}
                          {srv.transport === 'remote_http' ? 'Remoto HTTPS' : 'Local stdio'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono truncate text-slate-400">
                          {srv.endpointOrCommand} {srv.args.join(' ')}
                        </span>
                      </div>
                      <h4 className="mt-1 text-sm font-semibold text-slate-100">{srv.name}</h4>
                      {srv.description && (
                        <p className="mt-0.5 text-xs text-slate-400">{srv.description}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <InlineCopyButton
                        text={`${srv.endpointOrCommand} ${srv.args.join(' ')}`.trim()}
                        label="Copiar cmd"
                      />
                      <button
                        type="button"
                        disabled={isTesting}
                        onClick={() => handleDiscover(srv)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#131A29] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.06] disabled:opacity-50 whitespace-nowrap"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${isTesting ? 'animate-spin' : ''}`} />
                        {isTesting ? 'Lendo...' : 'Descobrir'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleMcpEnabled(srv.id, !srv.enabled)}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold whitespace-nowrap ${
                          isRunningNow
                            ? 'border-emerald-400/60 bg-emerald-500/25 text-emerald-200'
                            : srv.enabled
                              ? 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200'
                              : 'border-white/[0.08] bg-[#131A29] text-slate-400'
                        }`}
                      >
                        {isRunningNow && (
                          <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
                        )}
                        {isRunningNow
                          ? 'Ativo agora em tarefa'
                          : srv.enabled
                            ? 'Instalado · Sob demanda (Ocioso · 0 MB RAM)'
                            : 'Pausado (0 MB RAM)'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteMcpServer(srv.id)}
                        title="Remover plugin MCP"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {srv.lastTestMessage && (
                    <div
                      className={`mt-2.5 flex items-center gap-1.5 text-xs ${
                        srv.lastTestStatus === 'error' ? 'text-rose-400' : 'text-emerald-400'
                      }`}
                    >
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>{srv.lastTestMessage}</span>
                    </div>
                  )}

                  {tools.length > 0 && (
                    <div className="mt-3 grid gap-2 border-t border-white/[0.06] pt-3 sm:grid-cols-2">
                      {tools.slice(0, 10).map((t) => (
                        <div
                          key={t.name}
                          className="rounded border border-white/[0.07] bg-[#131A29] px-3 py-2"
                        >
                          <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-amber-300">
                            <Wrench className="h-3 w-3 shrink-0" />
                            <span className="truncate">{t.name}</span>
                          </div>
                          <p className="mt-0.5 line-clamp-2 text-[11px] text-slate-400">
                            {t.description}
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
}
