import React, { useState } from 'react';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  Globe,
  HardDrive,
  Laptop,
  Mic,
  MicOff,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { downloadLocalAgentZip } from '../lib/agentPackage';
import type { BrowserFolderEntry, LocalAgentStatus } from '../types/jarvis';
import { InlineCopyButton } from './CopyableBlockCard';
import { PWAInstallButton } from './PWAInstallButton';

interface LocalAgentViewProps {
  agentUrl: string;
  agentToken: string;
  aiStudioAppUrl: string;
  agentStatus: LocalAgentStatus;
  checkingAgent: boolean;
  syncingAiStudioUrl?: boolean;
  togglingWake?: boolean;
  scanningDrives?: boolean;
  browserFolderName: string | null;
  browserFolderEntries: BrowserFolderEntry[];
  onChangeUrl: (url: string) => void;
  onChangeToken: (token: string) => void;
  onChangeAiStudioAppUrl: (url: string) => void;
  onSyncAiStudioAppUrl?: () => void;
  onTestConnection: () => void;
  onToggleWindowsWake: (enabled: boolean) => void;
  onScanDrives?: () => void;
  onPickBrowserFolder: () => void;
}

function isAgentAtLeast(current: string | undefined, target: string): boolean {
  if (!current) return false;
  const a = current.split('.').map((n) => parseInt(n, 10) || 0);
  const b = target.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return true;
}

export function LocalAgentView({
  agentUrl,
  agentToken,
  aiStudioAppUrl,
  agentStatus,
  checkingAgent,
  syncingAiStudioUrl = false,
  togglingWake = false,
  scanningDrives = false,
  browserFolderName,
  browserFolderEntries,
  onChangeUrl,
  onChangeToken,
  onChangeAiStudioAppUrl,
  onSyncAiStudioAppUrl,
  onTestConnection,
  onToggleWindowsWake,
  onScanDrives,
  onPickBrowserFolder,
}: LocalAgentViewProps) {
  const [downloading, setDownloading] = useState(false);

  const handleDownload = async () => {
    setDownloading(true);
    try {
      await downloadLocalAgentZip(window.location.href, aiStudioAppUrl);
    } finally {
      setDownloading(false);
    }
  };

  const capabilityBadges = [
    { label: 'Blender 3D', ok: Boolean(agentStatus.blenderInstalled) },
    { label: 'FFmpeg', ok: Boolean(agentStatus.ffmpegInstalled) },
    { label: 'Python', ok: Boolean(agentStatus.pythonInstalled) },
    { label: 'yt-dlp', ok: Boolean(agentStatus.ytDlpInstalled) },
    { label: 'Git', ok: Boolean(agentStatus.gitInstalled) },
    { label: 'Chrome/Edge', ok: Boolean(agentStatus.chromeDetected) },
    { label: 'Chrome Bridge', ok: Boolean(agentStatus.chromeBridgeConnected) },
    { label: 'MCP stdio', ok: Boolean(agentStatus.mcpStdioSupported) },
    { label: 'Autostart', ok: Boolean(agentStatus.autostartInstalled) },
  ];

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-6 lg:p-8">
      <div className="flex flex-col justify-between gap-4 border-b border-white/[0.06] pb-6 md:flex-row md:items-end">
        <div>
          <h2 className="font-display text-2xl font-semibold text-slate-100">
            Agente Local &amp; Proteção de Hardware
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-slate-400">
            Instale a ponte v6.0.0 multi-conta em até 3 cliques (<code className="font-mono text-slate-200">Conectar-Jarvis.bat</code> + atalho <strong>Jarvis Central</strong>): libera automaticamente qualquer nova conta/domínio do AI Studio, varre portas <code className="font-mono text-slate-200">8765..8770</code>, usa relay MV3 se o Chrome bloquear PNA e sincroniza tudo em <code className="font-mono text-slate-200">dados/</code>.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <PWAInstallButton />
          <button
            type="button"
            disabled={downloading}
            onClick={handleDownload}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-amber-500 px-5 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" />
            {downloading ? 'Gerando pacote...' : 'Baixar Agente Local (ZIP v6.0.0)'}
          </button>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
          <div className="flex items-center gap-2.5">
            <Terminal className="h-5 w-5 text-amber-400" />
            <h3 className="font-display text-base font-semibold text-slate-100">
              1. Conexão em até 3 Cliques + Troca de Conta
            </h3>
          </div>
          <ol className="mt-4 space-y-3 text-sm text-slate-300">
            <li className="flex gap-3">
              <span className="font-mono text-xs font-semibold text-amber-400 tabular-nums">01.</span>
              <span className="flex flex-wrap items-center gap-1.5">
                Clique em <strong>Baixar Agente Local (ZIP v6.0.0)</strong> e extraia para{' '}
                <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-slate-200">
                  C:\JarvisAgente
                </code>
                <InlineCopyButton text="C:\\JarvisAgente" label="Copiar pasta" />
              </span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-xs font-semibold text-amber-400 tabular-nums">02.</span>
              <span>
                Dê duplo clique em{' '}
                <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-emerald-300">
                  Conectar-Jarvis.bat
                </code>{' '}
                (ou execute{' '}
                <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-sky-300">
                  instalar-autostart-windows.bat
                </code>{' '}
                para iniciar com o Windows).
              </span>
            </li>
            <li className="flex gap-3">
              <span className="font-mono text-xs font-semibold text-amber-400 tabular-nums">03.</span>
              <span>
                Se esta aba já estiver aberta no perfil certo do Chrome, o painel descobre a porta ativa (8765..8770), pareia sozinho e restaura memórias/skills da pasta{' '}
                <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-xs text-amber-300">
                  dados/
                </code>{' '}
                mesmo ao trocar de conta Google.
              </span>
            </li>
          </ol>

          <div className="mt-5 rounded-lg border border-white/[0.06] bg-[#0D121D] p-4">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span>Defesa &amp; Resiliência Multi-Conta v6.0.0</span>
            </div>
            <p className="mt-1.5 font-mono text-[11px] leading-relaxed text-slate-400">
              CORS + Private-Network em todas as respostas + fallback automático de portas 8765..8770 + relay Extensão Chrome MV3 + sync automático em C:\JarvisAgente\dados\.
            </p>
          </div>
        </section>

        <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Laptop className="h-5 w-5 text-sky-400" />
              <h3 className="font-display text-base font-semibold text-slate-100">
                2. Pareamento Persistente e Reconexão
              </h3>
            </div>
            <span
              className={`text-xs font-medium ${
                agentStatus.connected ? 'text-emerald-400' : 'text-slate-400'
              }`}
            >
              {agentStatus.connected ? 'Conectado ao PC' : 'Aguardando agente'}
            </span>
          </div>

          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            Pareamento desacoplado de perfil único: o agente guarda o token em <code className="font-mono text-slate-300">.jarvis-token</code> e entrega automaticamente para sua aba autenticada do AI Studio.
          </p>

          <div className="mt-4 space-y-3.5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-300">
                  Endereço local do agente
                </label>
                <InlineCopyButton text={agentUrl} label="Copiar URL" />
              </div>
              <input
                type="text"
                value={agentUrl}
                onChange={(e) => onChangeUrl(e.target.value)}
                placeholder="http://127.0.0.1:8765"
                className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3.5 py-2 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-300">
                  Token de pareamento (.jarvis-token)
                </label>
                {agentToken && <InlineCopyButton text={agentToken} label="Copiar token" />}
              </div>
              <input
                type="password"
                value={agentToken}
                onChange={(e) => onChangeToken(e.target.value)}
                placeholder="Preenchido automaticamente pelo /pair/claim ou cole do .jarvis-token"
                className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3.5 py-2 font-mono text-xs text-slate-100 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="block text-xs font-medium text-slate-300">
                  URL Atual do App (p/ sincronizar atalho Jarvis Central)
                </label>
                {onSyncAiStudioAppUrl && agentStatus.connected && (
                  <button
                    type="button"
                    disabled={syncingAiStudioUrl}
                    onClick={onSyncAiStudioAppUrl}
                    className="rounded border border-emerald-500/35 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-50"
                  >
                    {syncingAiStudioUrl ? 'Salvando...' : 'Atualizar Atalho'}
                  </button>
                )}
              </div>
              <input
                type="text"
                value={aiStudioAppUrl}
                onChange={(e) => onChangeAiStudioAppUrl(e.target.value)}
                placeholder="https://aistudio.google.com/apps/... ou https://*.run.app"
                className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3.5 py-2 font-mono text-[11px] text-slate-200 focus:border-amber-500 focus:outline-none"
              />
            </div>

            <button
              type="button"
              disabled={checkingAgent}
              onClick={onTestConnection}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/15 px-4 py-2.5 text-xs font-semibold text-sky-300 transition-colors hover:bg-sky-500/25 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${checkingAgent ? 'animate-spin' : ''}`} />
              {checkingAgent ? 'Verificando portas 8765..8770...' : 'Reconectar e Atualizar Diagnóstico'}
            </button>

            {agentStatus.error && !agentStatus.connected && (
              <div className="rounded-lg border border-amber-500/30 bg-amber-950/20 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200">
                {agentStatus.error}
              </div>
            )}
          </div>
        </section>
      </div>

      {agentStatus.diagnostics && (
        <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-display text-sm font-semibold text-slate-100">
              Diagnóstico Granular da Ponte Local (6 etapas)
            </h3>
            <span className="font-mono text-[11px] text-slate-400">
              Alvo: {agentStatus.url}
              {agentStatus.viaExtension ? ' · via Extensão Chrome MV3' : ''}
            </span>
          </div>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {[
              { key: 'processPid', label: '1. Processo / PID', stage: agentStatus.diagnostics.processPid },
              { key: 'tcpPort', label: '2. Porta TCP', stage: agentStatus.diagnostics.tcpPort },
              { key: 'healthCheck', label: '3. Endpoint /health', stage: agentStatus.diagnostics.healthCheck },
              { key: 'statusAuth', label: '4. Auth /status', stage: agentStatus.diagnostics.statusAuth },
              { key: 'corsPna', label: '5. CORS / Rede Local', stage: agentStatus.diagnostics.corsPna },
              { key: 'dadosSync', label: '6. Sync dados/', stage: agentStatus.diagnostics.dadosSync },
            ].map(({ key, label, stage }) => (
              <div
                key={key}
                className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                  stage.status === 'ok'
                    ? 'border-emerald-500/30 bg-emerald-950/15 text-emerald-200'
                    : stage.status === 'warn'
                      ? 'border-amber-500/30 bg-amber-950/15 text-amber-200'
                      : 'border-rose-500/35 bg-rose-950/20 text-rose-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 font-semibold">
                  <span>{label}</span>
                  <span className="font-mono text-[10px] uppercase">
                    {stage.status === 'ok' ? 'OK' : stage.status === 'warn' ? 'AVISO' : 'FALHA'}
                  </span>
                </div>
                <p className="mt-1 font-mono text-[11px] leading-snug opacity-90">{stage.detail}</p>
              </div>
            ))}
          </div>
        </section>
      )}

      {agentStatus.connected && (
        <section className="rounded-xl border border-emerald-500/30 bg-[#131A29] p-6">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
            <div>
              <div className="flex items-center gap-2.5 text-emerald-400">
                <CheckCircle2 className="h-5 w-5" />
                <h3 className="font-display text-base font-semibold text-slate-100">
                  Computador conectado em tempo real
                </h3>
                {agentStatus.viaExtension && (
                  <span className="rounded border border-cyan-400/40 bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] font-medium text-cyan-200">
                    via Extensão Chrome MV3
                  </span>
                )}
              </div>
              <p className="mt-1 font-mono text-[11px] text-slate-400">
                Operador: {agentStatus.username || 'local'} · Porta: {agentStatus.port || 8765} · PID: {agentStatus.pid ?? '?'} · Sistema: {agentStatus.platform || 'Windows'}
                {agentStatus.lastCheckedAt
                  ? ` · Verificado às ${new Date(agentStatus.lastCheckedAt).toLocaleTimeString('pt-BR')}`
                  : ''}
              </p>
            </div>

            <button
              type="button"
              disabled={togglingWake}
              onClick={() => onToggleWindowsWake(!agentStatus.wakeListenerActive)}
              className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                agentStatus.wakeListenerActive
                  ? 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200 hover:bg-cyan-500/25'
                  : 'border-white/[0.08] bg-[#0D121D] text-slate-300 hover:bg-white/[0.06]'
              }`}
            >
              {agentStatus.wakeListenerActive ? (
                <>
                  <MicOff className="h-3.5 w-3.5" />
                  {togglingWake ? 'Aplicando...' : 'Pausar Escuta Nativa (Fone Bluetooth)'}
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5 text-cyan-300" />
                  {togglingWake ? 'Ativando...' : 'Ativar Escuta Nativa Windows'}
                </>
              )}
            </button>
          </div>

          <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-lg border border-white/[0.06] bg-[#0D121D] p-3.5">
              <span className="text-xs text-slate-400">Máquina e Autostart</span>
              <p className="mt-1 font-mono text-sm font-medium text-slate-100 truncate">
                {agentStatus.hostname} · {agentStatus.autostartInstalled ? 'Autostart OK' : 'Manual'}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 truncate" title={agentStatus.gpuName}>
                {agentStatus.gpuName || 'GPU padrão'}
              </p>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#0D121D] p-3.5">
              <span className="text-xs text-slate-400">Memória RAM Livre</span>
              <p
                className={`mt-1 font-mono text-sm font-medium tabular-nums ${
                  agentStatus.hardwareTier === 'red'
                    ? 'text-rose-400'
                    : agentStatus.hardwareTier === 'yellow'
                      ? 'text-amber-300'
                      : 'text-emerald-400'
                }`}
              >
                {agentStatus.ramFreeGb} GB / {agentStatus.ramTotalGb} GB
              </p>
              <p
                className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums truncate"
                title={agentStatus.cpuModel}
              >
                {agentStatus.cpuCores || '?'} núcleos · Carga {agentStatus.cpuLoadPct ?? 0}% · {agentStatus.cpuModel || 'CPU'}
              </p>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#0D121D] p-3.5">
              <span className="text-xs text-slate-400">Disco Livre (Sistema)</span>
              <p className="mt-1 font-mono text-sm font-medium text-slate-100 tabular-nums">
                {agentStatus.diskFreeGb !== undefined
                  ? `${agentStatus.diskFreeGb} GB / ${agentStatus.diskTotalGb ?? '?'} GB`
                  : 'Disponível'}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-500 truncate">
                Agente v{agentStatus.version || '6.0.0'} · {isAgentAtLeast(agentStatus.version, '6.0.0') ? 'Atualizado' : 'Atualizar para v6.0.0'}
              </p>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#0D121D] p-3.5">
              <span className="text-xs text-slate-400">Motores Principais</span>
              <p className="mt-1 font-mono text-xs font-medium text-slate-100 leading-relaxed">
                {agentStatus.blenderInstalled ? 'Blender OK' : 'Blender n/d'} ·{' '}
                {agentStatus.ffmpegInstalled ? 'FFmpeg OK' : 'FFmpeg n/d'} ·{' '}
                {agentStatus.ytDlpInstalled ? 'yt-dlp OK' : 'yt-dlp n/d'}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-slate-500 truncate">
                {agentStatus.pythonInstalled ? 'Python OK' : 'Py n/d'} · {agentStatus.gitInstalled ? 'Git OK' : 'Git n/d'}
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-lg border border-white/[0.06] bg-[#0D121D] p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-200">
                Matriz de Capacidades &amp; Conectividade ao Vivo
              </span>
              <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                {capabilityBadges.filter((c) => c.ok).length}/{capabilityBadges.length} ativos
              </span>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {capabilityBadges.map((cap) => (
                <span
                  key={cap.label}
                  className={`rounded-md border px-2.5 py-1 font-mono text-[11px] font-medium ${
                    cap.ok
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                      : 'border-white/[0.06] bg-[#131A29] text-slate-500'
                  }`}
                >
                  {cap.ok ? '● ' : '○ '}
                  {cap.label}
                </span>
              ))}
            </div>
          </div>

          {agentStatus.hardwareGuardReason && (
            <div
              className={`mt-4 rounded-lg border px-4 py-3 text-xs ${
                agentStatus.hardwareTier === 'red'
                  ? 'border-rose-500/40 bg-rose-950/20 text-rose-200'
                  : agentStatus.hardwareTier === 'yellow'
                    ? 'border-amber-500/35 bg-amber-950/20 text-amber-200'
                    : 'border-emerald-500/25 bg-emerald-950/15 text-emerald-200'
              }`}
            >
              <span className="font-semibold">Hardware Guard (8 GB): </span>
              <span>{agentStatus.hardwareGuardReason}</span>
            </div>
          )}

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-white/[0.06] bg-[#0D121D] px-4 py-3 text-xs text-slate-300">
              <div>
                <span className="font-semibold text-cyan-300">Escuta Nativa (&ldquo;Jarvis&rdquo;): </span>
                <span className="text-slate-300">
                  {agentStatus.wakeListenerStatus || 'Status indisponível'}
                </span>
              </div>
              {agentStatus.lastWakePhrase && (
                <p className="mt-1 font-mono text-[11px] text-slate-400">
                  Último gatilho: &ldquo;{agentStatus.lastWakePhrase}&rdquo;
                  {agentStatus.lastWakeAt
                    ? ` às ${new Date(agentStatus.lastWakeAt).toLocaleTimeString('pt-BR')}`
                    : ''}
                </p>
              )}
            </div>
            {agentStatus.missionWhitelist && agentStatus.missionWhitelist.length > 0 && (
              <div className="flex items-start justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#0D121D] px-4 py-3 text-xs text-slate-300">
                <div>
                  <span className="font-semibold text-emerald-400">Whitelist Sandbox: </span>
                  <span className="font-mono text-slate-400">
                    {agentStatus.missionWhitelist.join(' · ')}
                  </span>
                </div>
                <InlineCopyButton text={agentStatus.missionWhitelist.join('\n')} label="Copiar" />
              </div>
            )}
          </div>

          {/* Chrome Bridge v6.0.0 Status Card */}
          <div className="mt-4 rounded-lg border border-white/[0.06] bg-[#0D121D] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <Globe className="h-4 w-4 text-cyan-400" />
                <span>Chrome Bridge MV3 v6.0.0 (Relay PNA Local, YouTube Play/Skip Ad e Abas)</span>
              </div>
              <span
                className={`text-xs font-medium ${
                  agentStatus.chromeBridgeConnected ? 'text-emerald-400' : 'text-amber-300'
                }`}
              >
                {agentStatus.chromeBridgeConnected
                  ? 'Extensão Chrome pareada ao vivo'
                  : agentStatus.chromeDetected
                    ? 'Chrome detectado — extensão opcional (modo teclado ativo)'
                    : 'Extensão opcional (modo teclado ativo)'}
              </span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
              A extensão em <code className="font-mono text-slate-200">chrome-extension\</code> já vem pré-pareada pelo{' '}
              <code className="font-mono text-sky-300">setup-jarvis.mjs</code>. Para controle direto do player do YouTube (pular anúncios automático e manipulação de abas), carregue a pasta em{' '}
              <code className="font-mono text-slate-200">chrome://extensions</code> (Modo Desenvolvedor).
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              <InlineCopyButton text="chrome://extensions" label="Copiar chrome://extensions" />
            </div>
          </div>

          <div className="mt-4 rounded-lg border border-white/[0.06] bg-[#0D121D] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                <HardDrive className="h-4 w-4 text-amber-400" />
                <span>Unidades, SSDs e Pendrives Conectados</span>
              </div>
              {onScanDrives && (
                <button
                  type="button"
                  disabled={scanningDrives}
                  onClick={onScanDrives}
                  className="inline-flex items-center gap-1.5 rounded-md border border-amber-400/35 bg-amber-500/15 px-3 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${scanningDrives ? 'animate-spin' : ''}`} />
                  {scanningDrives ? 'Escaneando...' : 'Escanear Discos Agora'}
                </button>
              )}
            </div>
            {agentStatus.drives && agentStatus.drives.length > 0 ? (
              <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                {agentStatus.drives.map((vol) => (
                  <div
                    key={vol.rootPath}
                    className="rounded-md border border-white/[0.06] bg-[#131A29] p-3 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono font-semibold text-amber-300 truncate">
                        {vol.rootPath} · {vol.label || 'Disco'}
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="font-mono text-[10px] uppercase text-slate-400">
                          {vol.driveType === 'removable' ? 'USB/Ext' : 'Fixo'}
                        </span>
                        <InlineCopyButton text={vol.rootPath} label="Rota" />
                      </div>
                    </div>
                    <p className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                      {vol.freeGb} GB livres / {vol.totalGb} GB{vol.fileSystem ? ` · ${vol.fileSystem}` : ''}
                    </p>
                    {vol.categoryCounts && (
                      <div className="mt-2 flex flex-wrap gap-1 font-mono text-[10px] text-slate-300 tabular-nums">
                        <span className="rounded bg-[#0D121D] px-1.5 py-0.5">
                          docs {vol.categoryCounts.documentos}
                        </span>
                        <span className="rounded bg-[#0D121D] px-1.5 py-0.5">
                          mídia {vol.categoryCounts.midia}
                        </span>
                        <span className="rounded bg-[#0D121D] px-1.5 py-0.5">
                          instal. {vol.categoryCounts.instaladores}
                        </span>
                        <span className="rounded bg-[#0D121D] px-1.5 py-0.5">
                          proj. {vol.categoryCounts.projetos}
                        </span>
                      </div>
                    )}
                    {vol.topEntries.length > 0 && (
                      <p className="mt-1.5 truncate text-[11px] text-slate-500">
                        {vol.topEntries.slice(0, 5).map((e) => e.name).join(', ')}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            ) : (
              <p className="mt-2 text-xs text-slate-500">
                {isAgentAtLeast(agentStatus.version, '6.0.0')
                  ? 'Clique em "Escanear Discos Agora" para mapear todas as unidades conectadas.'
                  : 'Baixe o ZIP v6.0.0 e execute Conectar-Jarvis.bat para encerrar qualquer versão antiga na porta 8765 e ativar o diagnóstico completo.'}
              </p>
            )}
          </div>
        </section>
      )}

      <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <div className="flex items-center gap-2">
              <FolderOpen className="h-5 w-5 text-amber-400" />
              <h3 className="font-display text-base font-semibold text-slate-100">
                Acesso direto a uma pasta pelo Chrome (sem instalar nada)
              </h3>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              Você também pode autorizar uma pasta específica agora pelo navegador para o Jarvis listar, criar, ler ou apagar arquivos nela após sua concessão.
            </p>
          </div>
          <button
            type="button"
            onClick={onPickBrowserFolder}
            className="inline-flex items-center gap-2 rounded-lg border border-white/[0.08] bg-[#0D121D] px-4 py-2 text-xs font-semibold text-slate-100 transition-colors hover:bg-white/[0.06] whitespace-nowrap shrink-0"
          >
            <HardDrive className="h-3.5 w-3.5" />
            {browserFolderName ? 'Trocar pasta autorizada' : 'Selecionar pasta do PC'}
          </button>
        </div>

        {browserFolderName && (
          <div className="mt-4 rounded-lg border border-white/[0.06] bg-[#0D121D] p-4">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>
                Pasta ativa: <strong className="text-amber-300">{browserFolderName}</strong>
              </span>
              <span className="font-mono text-slate-400 tabular-nums">
                {browserFolderEntries.length} itens
              </span>
            </div>
            {browserFolderEntries.length > 0 && (
              <div className="mt-3 grid max-h-40 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
                {browserFolderEntries.slice(0, 24).map((entry) => (
                  <div
                    key={entry.name}
                    className="flex items-center justify-between rounded border border-white/[0.06] bg-[#131A29] px-2.5 py-1.5 font-mono text-[11px] text-slate-300"
                  >
                    <span className="truncate">{entry.name}</span>
                    <span className="ml-2 text-slate-500 shrink-0">
                      {entry.kind === 'directory' ? 'pasta' : 'arq'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
