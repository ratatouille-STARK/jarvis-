import React, { useState } from 'react';
import {
  ArrowRight,
  Blocks,
  Box,
  Download,
  Eye,
  FolderOpen,
  GitBranch,
  Globe,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { McpHubView } from './McpHubView';
import type { McpServerConfig, McpToolSchema } from '../types/jarvis';

interface ModulesViewProps {
  mcpServers: McpServerConfig[];
  agentConnected: boolean;
  agentUrl: string;
  agentToken: string;
  pendingEvolutionCount?: number;
  onRunGitHubEvolutionScan?: (force?: boolean) => Promise<number>;
  onOpenApprovals?: () => void;
  onRunPrompt: (prompt: string) => void;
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

const MODULES = [
  {
    icon: Globe,
    title: 'Chrome e YouTube',
    description:
      'Pesquisa vídeos e canais no YouTube, localiza links e abre direto no seu navegador Chrome após aprovação.',
    examplePrompt: 'Jarvis, entra no YouTube, pesquisa um vídeo do Paulo Muzy e abre para mim.',
  },
  {
    icon: Eye,
    title: 'Ghost Pilot (Visão e Mouse)',
    description:
      'Captura a tela do seu Windows, localiza botões com visão de IA e executa cliques, digitação e atalhos com sua permissão.',
    examplePrompt: 'Jarvis, tira um print da minha tela agora para analisarmos o que está aberto.',
  },
  {
    icon: GitBranch,
    title: 'Git Forge (Código e Git)',
    description:
      'Verifica status, diffs, branches, histórico de commits e cria commits seguros nos repositórios do seu computador.',
    examplePrompt:
      'Jarvis, verifica o status e os últimos commits do repositório Git na pasta do meu projeto.',
  },
  {
    icon: FolderOpen,
    title: 'Arquivos e Pastas do PC',
    description:
      'Lista diretórios, cria pastas, lê documentos, organiza arquivos e remove itens somente com sua concessão.',
    examplePrompt: 'Jarvis, lista os arquivos da minha pasta Downloads para vermos o que limpar.',
  },
  {
    icon: Sparkles,
    title: 'Otimização do Windows',
    description:
      'Limpa arquivos temporários, renova o cache DNS, lista processos pesados em RAM e ajusta o plano de energia.',
    examplePrompt:
      'Jarvis, otimiza meu PC e verifica quais programas estão consumindo mais memória.',
  },
  {
    icon: Box,
    title: 'Estúdio 3D no Blender',
    description:
      'Gera scripts Python (bpy) completos com malhas, modificadores, materiais e iluminação e abre direto no Blender.',
    examplePrompt:
      'Jarvis, vamos modelar um capacete futurista estilizado no Blender com material metálico e iluminação de estúdio.',
  },
  {
    icon: Download,
    title: 'Downloads e Aplicativos (Winget)',
    description:
      'Baixa arquivos HTTPS para a pasta Downloads ou instala aplicativos oficiais no Windows via winget.',
    examplePrompt: 'Jarvis, prepare a instalação do Blender ou VLC usando winget no meu Windows.',
  },
  {
    icon: Terminal,
    title: 'Diagnóstico e Apps do Sistema',
    description:
      'Consulta hardware, espaço disponível, uso de memória e abre utilitários do sistema com segurança.',
    examplePrompt:
      'Jarvis, faça um diagnóstico completo das especificações e memória do meu computador.',
  },
  {
    icon: Sparkles,
    title: 'Estúdio 3D Web, Sites, Slides & Design SVG',
    description:
      'Gera prévias interativas Three.js PBR sem pesar no PC, páginas HTML ao vivo, decks de slides e artes SVG prontas para exportar.',
    examplePrompt:
      'Jarvis, crie no Estúdio uma cena 3D interativa de um drone autônomo estilizado com materiais metálicos e iluminação de estúdio.',
  },
  {
    icon: Download,
    title: 'Edição de Vídeo, Legendas & FFmpeg Leve',
    description:
      'Disseca vídeos frame a frame, gera legendas .srt estilizadas e cria comandos FFmpeg em baixa prioridade (-threads 2) seguros para 8 GB.',
    examplePrompt:
      'Jarvis, monte um roteiro completo de edição dinâmica para um vídeo curto de 30s com cortes, SFX, legendas .srt e comando FFmpeg leve.',
  },
  {
    icon: Globe,
    title: 'Engenharia Reversa & Radar de Hype',
    description:
      'Inspeciona estrutura DOM/CSS/animações/física de sites públicos, cruza tendências reais na busca web e projeta reconstrução fiel.',
    examplePrompt:
      'Jarvis, faça uma leitura de Hype Radar no Brasil sobre automação e micro-SaaS separando o que está subindo do que já saturou.',
  },
];

export function ModulesView({
  mcpServers,
  agentConnected,
  agentUrl,
  agentToken,
  pendingEvolutionCount = 0,
  onRunGitHubEvolutionScan,
  onOpenApprovals,
  onRunPrompt,
  onAddMcpServer,
  onUpdateDiscoveredTools,
  onToggleMcpEnabled,
  onDeleteMcpServer,
}: ModulesViewProps) {
  const [section, setSection] = useState<'mcp' | 'native'>('mcp');

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-6 lg:p-8">
      <div className="flex flex-col justify-between gap-4 border-b border-white/[0.06] pb-6 sm:flex-row sm:items-end">
        <div>
          <h2 className="font-display text-2xl font-semibold text-slate-100">
            MCP &amp; Módulos do Jarvis
          </h2>
          <p className="mt-1.5 text-sm text-slate-400">
            Conecte plugins MCP universais, acompanhe provedores gratuitos de IA na nuvem e acione os módulos nativos do PC.
          </p>
        </div>

        <div className="inline-flex rounded-lg border border-white/[0.08] bg-[#131A29] p-1 shrink-0">
          <button
            type="button"
            onClick={() => setSection('mcp')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              section === 'mcp'
                ? 'bg-amber-500 text-slate-950 font-semibold'
                : 'text-slate-300 hover:text-slate-100'
            }`}
          >
            <Blocks className="h-3.5 w-3.5" />
            Plugins MCP &amp; Nuvem
          </button>
          <button
            type="button"
            onClick={() => setSection('native')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              section === 'native'
                ? 'bg-amber-500 text-slate-950 font-semibold'
                : 'text-slate-300 hover:text-slate-100'
            }`}
          >
            <Terminal className="h-3.5 w-3.5" />
            Módulos Nativos ({MODULES.length})
          </button>
        </div>
      </div>

      {section === 'mcp' ? (
        <McpHubView
          mcpServers={mcpServers}
          agentConnected={agentConnected}
          agentUrl={agentUrl}
          agentToken={agentToken}
          pendingEvolutionCount={pendingEvolutionCount}
          onRunGitHubEvolutionScan={onRunGitHubEvolutionScan}
          onOpenApprovals={onOpenApprovals}
          onAddMcpServer={onAddMcpServer}
          onUpdateDiscoveredTools={onUpdateDiscoveredTools}
          onToggleMcpEnabled={onToggleMcpEnabled}
          onDeleteMcpServer={onDeleteMcpServer}
        />
      ) : (
        <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {MODULES.map((mod) => {
            const Icon = mod.icon;
            return (
              <div
                key={mod.title}
                className="flex flex-col justify-between rounded-xl border border-white/[0.07] bg-[#131A29] p-5"
              >
                <div>
                  <div className="inline-flex rounded-lg border border-white/[0.07] bg-[#0D121D] p-2.5 text-amber-400">
                    <Icon className="h-5 w-5" />
                  </div>
                  <h3 className="mt-4 font-display text-base font-semibold text-slate-100">
                    {mod.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-slate-400">
                    {mod.description}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => onRunPrompt(mod.examplePrompt)}
                  className="mt-5 inline-flex items-center justify-between gap-2 rounded-lg border border-white/[0.08] bg-[#0D121D] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-amber-400/40 hover:text-amber-300"
                >
                  <span className="truncate">Testar comando</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0" />
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
