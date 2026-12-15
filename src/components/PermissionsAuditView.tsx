import React, { useState } from 'react';
import { Lock, Search, ShieldCheck } from 'lucide-react';
import { InlineCopyButton } from './CopyableBlockCard';
import type { AuditEntry, PermissionPolicy } from '../types/jarvis';

interface PermissionsAuditViewProps {
  policy: PermissionPolicy;
  auditLog: AuditEntry[];
  onTogglePolicy: (key: keyof PermissionPolicy) => void;
}

const POLICY_ITEMS: Array<{
  key: keyof PermissionPolicy;
  title: string;
  description: string;
}> = [
  {
    key: 'confirmFileCreateOrEdit',
    title: 'Criar, editar ou mover arquivos e pastas',
    description: 'Exige clique em Autorizar antes de salvar ou organizar documentos no PC.',
  },
  {
    key: 'confirmFileDelete',
    title: 'Apagar arquivos ou pastas',
    description: 'Bloqueia qualquer remoção sem confirmação explícita na Fila de Concessão.',
  },
  {
    key: 'confirmBrowserNavigation',
    title: 'Controlar Chrome e abrir YouTube',
    description: 'Mostra exatamente o link ou pesquisa antes de abrir abas no navegador.',
  },
  {
    key: 'confirmSystemOptimization',
    title: 'Otimizar PC e alterar configurações',
    description: 'Pede permissão antes de limpar temporários, limpar DNS ou mudar energia.',
  },
  {
    key: 'confirmBlenderExecution',
    title: 'Executar scripts Python no Blender',
    description: 'Permite revisar o código 3D gerado antes de abrir no Blender.',
  },
  {
    key: 'confirmGitOperations',
    title: 'Operações de código e Git Forge',
    description: 'Exige confirmação antes de inspecionar diffs ou criar commits locais.',
  },
  {
    key: 'confirmVisionInput',
    title: 'Ghost Pilot (captura de tela, mouse e teclado)',
    description: 'Mostra coordenadas exatas (X, Y) ou atalhos antes de controlar o mouse/teclado.',
  },
  {
    key: 'confirmDownloadsAndInstalls',
    title: 'Baixar arquivos e instalar aplicativos (winget)',
    description: 'Exige aprovação explícita antes de iniciar downloads ou instalações.',
  },
  {
    key: 'confirmMcpTools',
    title: 'Executar ferramentas de plugins MCP',
    description: 'Exige concessão explícita antes de acionar conectores externos ou locais via MCP.',
  },
];

export function PermissionsAuditView({
  policy,
  auditLog,
  onTogglePolicy,
}: PermissionsAuditViewProps) {
  const [search, setSearch] = useState('');

  const filteredLog = auditLog.filter((entry) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return (
      entry.title.toLowerCase().includes(q) ||
      entry.target.toLowerCase().includes(q) ||
      entry.details.toLowerCase().includes(q)
    );
  });

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-6 lg:p-8">
      <div className="border-b border-white/[0.06] pb-6">
        <h2 className="font-display text-2xl font-semibold text-slate-100">
          Permissões e Auditoria
        </h2>
        <p className="mt-1.5 text-sm text-slate-400">
          Controle exatamente onde o Jarvis precisa pedir sua concessão e acompanhe o registro de todas as decisões.
        </p>
      </div>

      <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
        <div className="flex items-center gap-2.5">
          <Lock className="h-5 w-5 text-amber-400" />
          <h3 className="font-display text-base font-semibold text-slate-100">
            Regras de Concessão Obrigatória
          </h3>
        </div>
        <p className="mt-1 text-xs text-slate-400">
          Cada regra abaixo controla em tempo real a execução no Comando, no Chat e na Voz ao Vivo (salva automaticamente no navegador).
        </p>
        <div className="mt-4 divide-y divide-white/[0.06]">
          {POLICY_ITEMS.map((item) => {
            const active = policy[item.key];
            return (
              <div
                key={item.key}
                className="flex items-center justify-between gap-4 py-3.5"
              >
                <div>
                  <p className="text-sm font-medium text-slate-100">{item.title}</p>
                  <p className="mt-0.5 text-xs text-slate-400">{item.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onTogglePolicy(item.key)}
                  aria-pressed={active}
                  className={`rounded-lg border px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                      : 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                  }`}
                >
                  {active ? 'Perguntar sempre' : 'Executar automático'}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="h-5 w-5 text-sky-400" />
            <h3 className="font-display text-base font-semibold text-slate-100">
              Histórico de Auditoria
            </h3>
          </div>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar histórico..."
              className="w-full rounded-lg border border-white/[0.08] bg-[#0D121D] py-2 pr-3 pl-9 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400/60 focus:outline-none"
            />
          </div>
        </div>

        {filteredLog.length === 0 ? (
          <div className="mt-6 rounded-lg border border-white/[0.06] bg-[#0D121D] p-6 text-center">
            <p className="text-sm text-slate-300">Nenhum registro encontrado.</p>
            <p className="mt-1 text-xs text-slate-500">
              Quando você autorizar ou negar ações do Jarvis, elas ficarão registradas aqui.
            </p>
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.06] text-slate-400">
                  <th className="py-2.5 pr-4 font-medium">Horário</th>
                  <th className="py-2.5 pr-4 font-medium">Ação</th>
                  <th className="py-2.5 pr-4 font-medium">Decisão</th>
                  <th className="py-2.5 pr-4 font-medium">Resultado</th>
                  <th className="py-2.5 text-right font-medium">Copiar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {filteredLog.map((entry) => (
                  <tr key={entry.id} className="hover:bg-white/[0.03]">
                    <td className="py-3 pr-4 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                      {new Date(entry.timestamp).toLocaleTimeString('pt-BR')}
                    </td>
                    <td className="py-3 pr-4 font-medium text-slate-200">{entry.title}</td>
                    <td className="py-3 pr-4 whitespace-nowrap">
                      <span
                        className={
                          entry.decision === 'Autorizado'
                            ? 'text-emerald-400'
                            : entry.decision === 'Negado'
                              ? 'text-slate-400'
                              : 'text-rose-400'
                        }
                      >
                        {entry.decision}
                      </span>
                    </td>
                    <td className="py-3 pr-4 font-mono text-slate-400">{entry.details}</td>
                    <td className="py-3 text-right">
                      <InlineCopyButton
                        text={`[${entry.decision}] ${entry.title} (${entry.target}) — ${entry.details}`}
                        label="Copiar"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
