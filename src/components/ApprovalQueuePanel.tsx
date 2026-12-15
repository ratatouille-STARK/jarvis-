import React, { useState } from 'react';
import {
  Blocks,
  Box,
  Check,
  ChevronDown,
  ChevronUp,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  Film,
  FolderOpen,
  GitBranch,
  Globe,
  HardDrive,
  Play,
  ShieldAlert,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { CopyableBlockCard, InlineCopyButton } from './CopyableBlockCard';
import type {
  ActionCategory,
  AutonomousMission,
  EvolutionProposal,
  MissionStepStatus,
  ProposedAction,
  RiskLevel,
  VisualTheme,
} from '../types/jarvis';

interface ApprovalQueuePanelProps {
  actions: ProposedAction[];
  missions: AutonomousMission[];
  evolutionProposals?: EvolutionProposal[];
  agentConnected: boolean;
  browserFolderName: string | null;
  executingId: string | null;
  runningMissionId: string | null;
  visualTheme: VisualTheme;
  defaultMissionCycles: number;
  onApprove: (action: ProposedAction) => void;
  onDeny: (action: ProposedAction) => void;
  onStartMission: (mission: AutonomousMission, maxCycles: number) => void;
  onResumeMission: (mission: AutonomousMission) => void;
  onDenyMission: (mission: AutonomousMission) => void;
  onOpenBlenderGui: (mission: AutonomousMission) => void;
  onOpenAgentSetup: () => void;
  onLocateOnScreenshot?: (screenshotDataUrl: string, goal: string) => Promise<void>;
  onCropScreenshot?: () => void;
  onApproveEvolution?: (proposal: EvolutionProposal) => void;
  onRejectEvolution?: (proposal: EvolutionProposal) => void;
}

const CATEGORY_META: Record<
  ActionCategory,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  files: { label: 'Arquivos e Pastas', icon: FolderOpen },
  browser: { label: 'Chrome e YouTube', icon: Globe },
  chrome_control: { label: 'Controle Chrome / YouTube', icon: Globe },
  optimize: { label: 'Otimização do PC', icon: Sparkles },
  blender: { label: 'Estúdio Blender 3D', icon: Box },
  download: { label: 'Downloads e Apps', icon: Download },
  system: { label: 'Sistema Windows', icon: Terminal },
  git: { label: 'Git Forge', icon: GitBranch },
  vision_input: { label: 'Ghost Pilot (Tela/Mouse)', icon: Eye },
  mcp: { label: 'Plugin MCP', icon: Blocks },
  mission: { label: 'Missão Autônoma Sandbox', icon: Cpu },
  studio: { label: 'Estúdio Mídia & FFmpeg', icon: Film },
  reverse_eng: { label: 'Engenharia Reversa', icon: Globe },
  evolution: { label: 'Auto-Evolução GitHub', icon: Sparkles },
};

const RISK_LABEL: Record<RiskLevel, { text: string; colorClass: string }> = {
  low: { text: 'Baixo impacto', colorClass: 'text-emerald-400' },
  medium: { text: 'Requer revisão', colorClass: 'text-amber-300' },
  high: { text: 'Ação sensível', colorClass: 'text-rose-400' },
};

const MISSION_STATUS_LABEL: Record<MissionStepStatus, { text: string; colorClass: string }> = {
  awaiting_concession: { text: 'Aguardando concessão', colorClass: 'text-amber-300' },
  planning: { text: 'Planejando código', colorClass: 'text-cyan-300' },
  executing: { text: 'Executando na sandbox', colorClass: 'text-sky-300' },
  inspecting: { text: 'Inspecionando render/logs', colorClass: 'text-cyan-300' },
  self_correcting: { text: 'Autocorrigindo', colorClass: 'text-amber-400' },
  completed: { text: 'Validada e salva', colorClass: 'text-emerald-400' },
  paused_quota: { text: 'Pausada (limite de cota)', colorClass: 'text-amber-300' },
  failed: { text: 'Encerrada sem êxito', colorClass: 'text-rose-400' },
  denied: { text: 'Cancelada', colorClass: 'text-slate-400' },
};

export function ApprovalQueuePanel({
  actions,
  missions,
  evolutionProposals = [],
  agentConnected,
  browserFolderName,
  executingId,
  runningMissionId,
  defaultMissionCycles,
  onApprove,
  onDeny,
  onStartMission,
  onResumeMission,
  onDenyMission,
  onOpenBlenderGui,
  onOpenAgentSetup,
  onLocateOnScreenshot,
  onCropScreenshot,
  onApproveEvolution,
  onRejectEvolution,
}: ApprovalQueuePanelProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [visionGoal, setVisionGoal] = useState('');
  const [locating, setLocating] = useState(false);
  const [missionCycleOverrides, setMissionCycleOverrides] = useState<Record<string, number>>({});

  const pending = actions.filter((a) => a.status === 'pending');
  const pendingEvolutions = evolutionProposals.filter((e) => e.status === 'pending');
  const activeMissions = missions.filter((m) => m.status !== 'denied').slice(0, 6);
  const pendingMissionsCount = missions.filter(
    (m) => m.status === 'awaiting_concession' || m.status === 'paused_quota'
  ).length;
  const totalPendingCount = pending.length + pendingMissionsCount + pendingEvolutions.length;
  const history = actions.filter((a) => a.status !== 'pending').slice(0, 8);
  const latestScreenshot = actions.find((a) => Boolean(a.screenshotDataUrl))?.screenshotDataUrl;

  const primaryBtnClass = 'bg-amber-500 text-slate-950 hover:bg-amber-400';

  const handleDownloadPython = (action: ProposedAction) => {
    if (!action.previewCode) return;
    const blob = new Blob([action.previewCode], { type: 'text/x-python' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modelo_jarvis_blender.py';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleVisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!latestScreenshot || !visionGoal.trim() || !onLocateOnScreenshot || locating) return;
    setLocating(true);
    try {
      await onLocateOnScreenshot(latestScreenshot, visionGoal.trim());
      setVisionGoal('');
    } finally {
      setLocating(false);
    }
  };

  return (
    <aside className="flex h-full flex-col bg-[#0D121D]">
      <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
        <div>
          <h2 className="font-display text-base font-semibold text-slate-100">
            Fila de Concessão
          </h2>
          <p className="mt-0.5 text-xs text-slate-400 tabular-nums">
            {totalPendingCount} pendente
            {totalPendingCount === 1 ? '' : 's'} de sua autorização
          </p>
        </div>
        <span className="text-xs font-medium text-slate-400 tabular-nums">
          {agentConnected ? 'Agente v5.2 ativo' : browserFolderName ? 'Pasta local' : 'Modo painel'}
        </span>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {latestScreenshot && (
          <div className="rounded-xl border border-white/[0.07] bg-[#131A29] p-4">
            <div className="flex items-center justify-between gap-2 text-xs font-medium text-slate-200">
              <span>Última captura de tela (Ghost Pilot DPI 1:1)</span>
              <div className="flex items-center gap-2">
                {onCropScreenshot && agentConnected && (
                  <button
                    type="button"
                    onClick={onCropScreenshot}
                    className="rounded-md border border-cyan-400/35 bg-cyan-500/10 px-2 py-0.5 text-[11px] text-cyan-200 hover:bg-cyan-500/20 whitespace-nowrap"
                  >
                    Zoom HD Centro
                  </button>
                )}
                <span className="font-mono text-[11px] text-cyan-300">Visão IA</span>
              </div>
            </div>
            <img
              src={latestScreenshot}
              alt="Captura atual da tela do computador"
              referrerPolicy="no-referrer"
              className="mt-2.5 max-h-40 w-full rounded-lg border border-white/[0.06] object-cover"
            />
            {onLocateOnScreenshot && (
              <form onSubmit={handleVisionSubmit} className="mt-2.5 flex gap-2">
                <input
                  type="text"
                  value={visionGoal}
                  onChange={(e) => setVisionGoal(e.target.value)}
                  placeholder="Onde clicar? Ex: botão Inscrever-se"
                  className="flex-1 rounded-lg border border-white/[0.08] bg-[#0D121D] px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyan-400/60 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={locating || !visionGoal.trim()}
                  className="rounded-lg bg-cyan-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-cyan-400 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {locating ? 'Lendo...' : 'Mapear'}
                </button>
              </form>
            )}
          </div>
        )}

        {pendingEvolutions.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-400">
              Auto-Evolução GitHub (Quarentena)
            </h3>
            {pendingEvolutions.map((evo) => (
              <div
                key={evo.id}
                className="space-y-2.5 rounded-xl border border-cyan-500/25 bg-[#131A29] p-4"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
                      <span className="font-medium text-cyan-300 uppercase">{evo.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>★ {evo.stars.toLocaleString('pt-BR')}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          evo.compatibility8Gb === 'safe'
                            ? 'text-emerald-400'
                            : evo.compatibility8Gb === 'caution'
                              ? 'text-amber-300'
                              : 'text-rose-400'
                        }
                      >
                        ~{evo.ramEstimateMb} MB ({evo.license})
                      </span>
                    </div>
                    <h4 className="mt-1 text-sm font-semibold text-slate-100">{evo.title}</h4>
                    <a
                      href={evo.repoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-0.5 inline-flex items-center gap-1 font-mono text-[11px] text-sky-300 hover:text-sky-200"
                    >
                      <span>{evo.repoFullName}</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  </div>
                  <InlineCopyButton
                    text={`${evo.repoUrl}${evo.suggestedEndpointOrCmd ? `\n${evo.suggestedEndpointOrCmd} ${(evo.suggestedArgs || []).join(' ')}`.trimEnd() : ''}`}
                    label="Copiar"
                  />
                </div>

                <div className="space-y-1.5 rounded-lg border border-white/[0.06] bg-[#0D121D] p-3 text-[11px] leading-relaxed">
                  <p className="text-slate-300">
                    <span className="font-medium text-slate-100">O que faz:</span> {evo.whatItDoes}
                  </p>
                  <p className="text-slate-300">
                    <span className="font-medium text-cyan-300">Como melhora o Jarvis:</span>{' '}
                    {evo.howItImprovesJarvis}
                  </p>
                  <p className="text-slate-300">
                    <span className="font-medium text-amber-300">Riscos reais:</span> {evo.realRisks}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {onApproveEvolution && (
                    <button
                      type="button"
                      disabled={evo.compatibility8Gb === 'heavy_blocked'}
                      onClick={() => onApproveEvolution(evo)}
                      className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-45 whitespace-nowrap ${primaryBtnClass}`}
                    >
                      <Check className="h-3.5 w-3.5" />
                      {evo.installMethod === 'reference_only'
                        ? 'Aprovar Referência'
                        : 'Autorizar & Conectar'}
                    </button>
                  )}
                  {onRejectEvolution && (
                    <button
                      type="button"
                      onClick={() => onRejectEvolution(evo)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.05] whitespace-nowrap"
                    >
                      <X className="h-3.5 w-3.5" />
                      Rejeitar
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Missoes Autonomas Sandbox */}
        {activeMissions.length > 0 && (
          <div className="space-y-3">
            <h3 className="text-xs font-semibold text-slate-400">
              Missões Autônomas (Sandbox)
            </h3>
            {activeMissions.map((mission) => {
              const statusMeta = MISSION_STATUS_LABEL[mission.status];
              const isBusy = runningMissionId === mission.id;
              const isExpanded = expandedId === mission.id;
              const chosenCycles =
                missionCycleOverrides[mission.id] ?? mission.maxCycles ?? defaultMissionCycles;

              return (
                <div
                  key={mission.id}
                  className="space-y-3 rounded-xl border border-white/[0.07] bg-[#131A29] p-4"
                >
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 rounded-lg border border-white/[0.07] bg-[#0D121D] p-2 text-cyan-300">
                      <Cpu className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-400">
                        <span className={statusMeta.colorClass}>{statusMeta.text}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          Ciclo {mission.currentCycle}/{chosenCycles}
                        </span>
                      </div>
                      <h4 className="mt-1 text-sm font-semibold text-slate-100">
                        {mission.title}
                      </h4>
                      <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                        ~/{mission.workspaceFolder}/{mission.targetFileName}
                      </p>
                    </div>
                  </div>

                  <p className="text-xs leading-relaxed text-slate-300">{mission.summary}</p>

                  {(mission.advisorRecommendation || mission.advisorRiskNote || mission.advisorNextStep) && (
                    <div className="space-y-1.5 rounded-lg border border-white/[0.06] bg-[#0D121D] p-3 text-[11px] leading-relaxed">
                      <p className="font-semibold text-cyan-300">Parecer do Jarvis</p>
                      {mission.advisorRecommendation && (
                        <p className="text-slate-300">
                          <span className="font-medium text-slate-100">Recomendação:</span>{' '}
                          {mission.advisorRecommendation}
                        </p>
                      )}
                      {mission.advisorRiskNote && (
                        <p className="text-slate-300">
                          <span className="font-medium text-amber-300">Risco:</span>{' '}
                          {mission.advisorRiskNote}
                        </p>
                      )}
                      {mission.advisorNextStep && (
                        <p className="text-slate-300">
                          <span className="font-medium text-emerald-300">Próximo passo:</span>{' '}
                          {mission.advisorNextStep}
                        </p>
                      )}
                    </div>
                  )}

                  {mission.hardwareGuardWarning && (
                    <div className="rounded-lg border border-amber-400/35 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200">
                      {mission.hardwareGuardWarning}
                    </div>
                  )}

                  {mission.previewDataUrl && (
                    <div className="space-y-1">
                      <span className="text-[11px] font-medium text-cyan-300">
                        Render Prévio Headless (640x360)
                      </span>
                      <img
                        src={mission.previewDataUrl}
                        alt="Render prévio gerado pelo Blender"
                        referrerPolicy="no-referrer"
                        className="max-h-40 w-full rounded-lg border border-white/[0.06] object-cover"
                      />
                    </div>
                  )}

                  {mission.lastCritique && (
                    <div className="flex items-start justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#0D121D] p-2.5 text-xs text-slate-300">
                      <span>{mission.lastCritique}</span>
                      <InlineCopyButton text={mission.lastCritique} label="Copiar" />
                    </div>
                  )}

                  {mission.errorMessage && (
                    <div className="rounded-lg border border-amber-400/30 bg-amber-500/10 p-2.5 text-xs text-amber-200">
                      {mission.errorMessage}
                    </div>
                  )}

                  {mission.currentScript && (
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : mission.id)}
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300 hover:text-sky-200 whitespace-nowrap"
                        >
                          {isExpanded ? (
                            <>
                              <ChevronUp className="h-3.5 w-3.5" />
                              Ocultar script atual
                            </>
                          ) : (
                            <>
                              <ChevronDown className="h-3.5 w-3.5" />
                              Inspecionar script da missão
                            </>
                          )}
                        </button>
                        <InlineCopyButton text={mission.currentScript} label="Copiar script" />
                      </div>
                      {isExpanded && (
                        <div className="mt-2">
                          <CopyableBlockCard
                            label={mission.targetFileName}
                            language={mission.missionType === 'blender_3d' ? 'python' : 'código'}
                            content={mission.currentScript}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {mission.status === 'awaiting_concession' && (
                    <div className="space-y-3 pt-1">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <label className="text-slate-400">Limite de autocorreção:</label>
                        <select
                          value={chosenCycles}
                          onChange={(e) =>
                            setMissionCycleOverrides((prev) => ({
                              ...prev,
                              [mission.id]: Number(e.target.value),
                            }))
                          }
                          className="rounded-lg border border-white/[0.08] bg-[#0D121D] px-2.5 py-1 text-xs text-slate-100 tabular-nums focus:outline-none"
                        >
                          <option value={1}>1 ciclo</option>
                          <option value={2}>2 ciclos</option>
                          <option value={3}>3 ciclos (Padrão)</option>
                          <option value={4}>4 ciclos</option>
                          <option value={5}>5 ciclos (Máximo)</option>
                        </select>
                      </div>

                      {!agentConnected && (
                        <div className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                          Conecte o Agente Local v5.2 para executar a missão sandbox.{' '}
                          <button
                            type="button"
                            onClick={onOpenAgentSetup}
                            className="font-semibold underline hover:text-amber-100"
                          >
                            Configurar agente
                          </button>
                        </div>
                      )}

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onStartMission(mission, chosenCycles)}
                          className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 ${primaryBtnClass}`}
                        >
                          <Play className="h-3.5 w-3.5" />
                          Autorizar Missão
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onDenyMission(mission)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0D121D] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.05] whitespace-nowrap shrink-0"
                        >
                          <X className="h-3.5 w-3.5" />
                          Negar
                        </button>
                      </div>
                    </div>
                  )}

                  {mission.status === 'paused_quota' && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => onResumeMission(mission)}
                        className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${primaryBtnClass}`}
                      >
                        <Play className="h-3.5 w-3.5" />
                        Retomar Ciclo
                      </button>
                      <button
                        type="button"
                        onClick={() => onDenyMission(mission)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0D121D] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.05] whitespace-nowrap shrink-0"
                      >
                        Cancelar
                      </button>
                    </div>
                  )}

                  {mission.status === 'completed' && mission.blendOutputPath && (
                    <button
                      type="button"
                      onClick={() => onOpenBlenderGui(mission)}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25 whitespace-nowrap"
                    >
                      <Box className="h-3.5 w-3.5" />
                      Abrir Cena Validada no Blender
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {pending.length === 0 && activeMissions.length === 0 && pendingEvolutions.length === 0 ? (
          <div className="rounded-xl border border-white/[0.07] bg-[#131A29] p-5">
            <div className="flex items-center gap-2.5 text-slate-200">
              <ShieldAlert className="h-4 w-4 text-amber-400 shrink-0" />
              <span className="text-sm font-medium">Nenhuma ação aguardando aprovação</span>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-400">
              Ações seguras de leitura, discos e YouTube rodam direto em segundo plano. Apenas ações sensíveis (alterar/apagar arquivos, instalar programas, otimizar sistema ou Blender) passam por aqui — clique ou diga &ldquo;Sim&rdquo;.
            </p>
          </div>
        ) : (
          pending.map((action) => {
            const meta = CATEGORY_META[action.category];
            const Icon = meta.icon;
            const risk = RISK_LABEL[action.riskLevel];
            const isExpanded =
              expandedId === action.id ||
              action.category === 'blender' ||
              action.category === 'git' ||
              action.category === 'vision_input' ||
              action.category === 'mcp';
            const isBusy = executingId === action.id;
            const canRunBrowserFolder =
              action.supportsBrowserFolder && Boolean(browserFolderName);
            const canRunDirectBrowser = action.category === 'browser';
            const needsAgentSetup =
              action.requiresLocalAgent && !agentConnected && !canRunBrowserFolder;

            return (
              <div
                key={action.id}
                className="rounded-xl border border-white/[0.07] bg-[#131A29] p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 rounded-lg border border-white/[0.07] bg-[#0D121D] p-2 text-amber-400">
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-400">
                        <span>{meta.label}</span>
                        <span aria-hidden="true">·</span>
                        <span className={risk.colorClass}>{risk.text}</span>
                      </div>
                      <h3 className="mt-1 text-sm font-semibold text-slate-100">
                        {action.title}
                      </h3>
                    </div>
                  </div>
                </div>

                <p className="mt-2.5 text-xs leading-relaxed text-slate-300">
                  {action.summary}
                </p>

                {(action.advisorRecommendation || action.advisorRiskNote || action.advisorNextStep) && (
                  <div className="mt-3 space-y-1.5 rounded-lg border border-white/[0.06] bg-[#0D121D] p-3 text-[11px] leading-relaxed">
                    <p className="font-semibold text-cyan-300">Parecer do Jarvis</p>
                    {action.advisorRecommendation && (
                      <p className="text-slate-300">
                        <span className="font-medium text-slate-100">Recomendação:</span>{' '}
                        {action.advisorRecommendation}
                      </p>
                    )}
                    {action.advisorRiskNote && (
                      <p className="text-slate-300">
                        <span className="font-medium text-amber-300">Risco:</span>{' '}
                        {action.advisorRiskNote}
                      </p>
                    )}
                    {action.advisorNextStep && (
                      <p className="text-slate-300">
                        <span className="font-medium text-emerald-300">Próximo passo:</span>{' '}
                        {action.advisorNextStep}
                      </p>
                    )}
                  </div>
                )}

                {action.hardwareGuardWarning && (
                  <div className="mt-3 rounded-lg border border-amber-400/35 bg-amber-500/10 p-2.5 text-[11px] leading-relaxed text-amber-200">
                    {action.hardwareGuardWarning}
                  </div>
                )}

                {action.previewCode && (
                  <div className="mt-3">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : action.id)}
                        className="inline-flex items-center gap-1.5 text-xs font-medium text-sky-300 hover:text-sky-200 whitespace-nowrap shrink-0"
                      >
                        {isExpanded ? (
                          <>
                            <ChevronUp className="h-3.5 w-3.5" />
                            Ocultar detalhes técnicos
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3.5 w-3.5" />
                            Inspecionar comando/código
                          </>
                        )}
                      </button>

                      <div className="flex items-center gap-2">
                        <InlineCopyButton text={action.previewCode || ''} label="Copiar" />
                        {action.category === 'blender' && (
                          <button
                            type="button"
                            onClick={() => handleDownloadPython(action)}
                            className="inline-flex items-center gap-1 text-xs text-amber-300 hover:text-amber-200 whitespace-nowrap shrink-0"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Baixar .py
                          </button>
                        )}
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-2">
                        <CopyableBlockCard
                          label="Comando / Script"
                          language={action.previewLanguage || 'código'}
                          content={action.previewCode}
                        />
                      </div>
                    )}
                  </div>
                )}

                {needsAgentSetup && (
                  <div className="mt-3 rounded-lg border border-amber-400/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                    Para rodar direto no seu PC, conecte o Agente Local v5.2.{' '}
                    <button
                      type="button"
                      onClick={onOpenAgentSetup}
                      className="font-semibold underline hover:text-amber-100"
                    >
                      Configurar agente
                    </button>
                  </div>
                )}

                <p className="mt-3 text-[11px] text-slate-400">
                  Dica de voz: diga &ldquo;Sim&rdquo; ou &ldquo;Pode fazer&rdquo; para autorizar sem clicar.
                </p>

                <div className="mt-4 flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onApprove(action)}
                    className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 ${primaryBtnClass}`}
                  >
                    <Check className="h-3.5 w-3.5" />
                    {isBusy
                      ? 'Executando...'
                      : canRunDirectBrowser && !agentConnected
                        ? 'Autorizar e Abrir'
                        : 'Autorizar Execução'}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => onDeny(action)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#0D121D] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.05] disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <X className="h-3.5 w-3.5" />
                    Negar
                  </button>
                </div>
              </div>
            );
          })
        )}

        {history.length > 0 && (
          <div className="border-t border-white/[0.06] pt-4">
            <h3 className="text-xs font-semibold text-slate-400">
              Decisões recentes
            </h3>
            <div className="mt-2.5 divide-y divide-white/[0.05] rounded-xl border border-white/[0.07] bg-[#131A29]">
              {history.map((item) => (
                <div key={item.id} className="px-3.5 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-medium text-slate-200">
                      {item.title}
                    </span>
                    <span
                      className={`text-[11px] font-medium whitespace-nowrap shrink-0 ${
                        item.status === 'executed'
                          ? 'text-emerald-400'
                          : item.status === 'denied'
                            ? 'text-slate-400'
                            : 'text-rose-400'
                      }`}
                    >
                      {item.status === 'executed'
                        ? 'Executado'
                        : item.status === 'denied'
                          ? 'Negado'
                          : 'Falhou'}
                    </span>
                  </div>
                  {(item.executionOutput || item.errorMessage) && (
                    <p className="mt-1 line-clamp-2 font-mono text-[11px] text-slate-400">
                      {item.errorMessage || item.executionOutput}
                    </p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {!agentConnected && (
          <div className="rounded-xl border border-white/[0.07] bg-[#131A29] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <HardDrive className="h-4 w-4 text-sky-400" />
              <span>Controle total do computador</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              O Agente Local v5.2 conecta todos os discos e pendrives (C:, D:, E:, USBs), pastas sandbox, Chrome Bridge, Blender headless com inspeção visual, Ghost Pilot DPI 1:1 e plugins MCP locais.
            </p>
            <button
              type="button"
              onClick={onOpenAgentSetup}
              className="mt-3 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-white/[0.05] whitespace-nowrap"
            >
              Abrir configuração do Agente Local
            </button>
          </div>
        )}
      </div>
    </aside>
  );
}
