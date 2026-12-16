import React, { useRef, useState } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  History,
  LogIn,
  LogOut,
  Plus,
  Search,
  Sliders,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { CopyableBlockCard, InlineCopyButton } from './CopyableBlockCard';
import type {
  CerebroMemory,
  CognitiveMode,
  ConversationEpisode,
  HuntThrottleLevel,
  OpenRoutingPriority,
  PersonalityMode,
  PreferredOpenFamily,
  VadSensitivity,
  ValidatedSkill,
  VisualTheme,
} from '../types/jarvis';

interface CerebroViewProps {
  user: User | null;
  authReady: boolean;
  memories: CerebroMemory[];
  episodes: ConversationEpisode[];
  skills: ValidatedSkill[];
  personalityMode: PersonalityMode;
  voiceName: string;
  vadSensitivity: VadSensitivity;
  cognitiveMode: CognitiveMode;
  visualTheme: VisualTheme;
  defaultMissionCycles: number;
  openRoutingPriority: OpenRoutingPriority;
  preferredOpenFamily: PreferredOpenFamily;
  crossReviewEnabled?: boolean;
  autoEvolutionEnabled?: boolean;
  dailyBriefingEnabled?: boolean;
  huntThrottleLevel?: HuntThrottleLevel;
  savingProfile: boolean;
  onSignInGoogle: () => void;
  onSignOut: () => void;
  onUpdateSettings: (updates: {
    personalityMode?: PersonalityMode;
    voiceName?: string;
    vadSensitivity?: VadSensitivity;
    cognitiveMode?: CognitiveMode;
    visualTheme?: VisualTheme;
    defaultMissionCycles?: number;
    openRoutingPriority?: OpenRoutingPriority;
    preferredOpenFamily?: PreferredOpenFamily;
    crossReviewEnabled?: boolean;
    autoEvolutionEnabled?: boolean;
    dailyBriefingEnabled?: boolean;
  }) => void;
  onAddMemory: (input: {
    category: CerebroMemory['category'];
    title: string;
    content: string;
    aliases?: string;
    sourceUrl?: string;
  }) => Promise<void>;
  onDeleteMemory: (id: string) => Promise<void>;
  onDeleteEpisode: (id: string) => Promise<void>;
  onDeleteSkill: (id: string) => Promise<void>;
  onExportBackup?: () => void;
  onImportBackup?: (rawJson: unknown) => Promise<{ ok: boolean; message: string }>;
}

const PERSONALITY_OPTIONS: Array<{
  id: PersonalityMode;
  title: string;
  description: string;
}> = [
  {
    id: 'stark_witty',
    title: 'Refinado estilo Stark',
    description: 'Articulado, humano, proativo e com humor sutil inteligente.',
  },
  {
    id: 'relaxed_partner',
    title: 'Parceiro descontraído',
    description: 'Leve, coloquial e natural como um colega de laboratório.',
  },
  {
    id: 'direct_pro',
    title: 'Direto e técnico',
    description: 'Respostas cirúrgicas, precisas e focadas em velocidade.',
  },
];

const VAD_OPTIONS: Array<{
  id: VadSensitivity;
  label: string;
  detail: string;
}> = [
  { id: 'fast', label: 'Ágil (650 ms)', detail: 'Resposta quase instantânea sem cortar sua voz.' },
  { id: 'natural', label: 'Natural (1150 ms)', detail: 'Equilíbrio ideal estilo Gemini Live entre rapidez e respiro.' },
  {
    id: 'reflective',
    label: 'Reflexivo (2100 ms)',
    detail: 'Aguarda pausas mais longas de raciocínio antes de responder.',
  },
];

const COGNITIVE_OPTIONS: Array<{
  id: CognitiveMode;
  label: string;
  detail: string;
}> = [
  {
    id: 'balanced',
    label: 'Equilibrado',
    detail: 'Velocidade e profundidade multidisciplinar para o dia a dia.',
  },
  {
    id: 'rigorous',
    label: 'Rigor Verificado (Busca + Fontes)',
    detail: 'Consulta a web para comprovar fatos, leis e artigos sem invenções.',
  },
  {
    id: 'creative',
    label: 'Fora da Caixa (Raciocínio Profundo)',
    detail: 'Usa thinking máximo para conexões inéditas e sugestões estratégicas.',
  },
  {
    id: 'multi_ai',
    label: 'Roteador Multi-IA Gratuito',
    detail: 'Alterna e combina Gemini + APIs gratuitas na nuvem (Groq/OpenRouter/Mistral).',
  },
];

const VOICE_OPTIONS = [
  { id: 'Charon', label: 'Charon (Grave e refinada)' },
  { id: 'Fenrir', label: 'Fenrir (Firme e expressiva)' },
  { id: 'Puck', label: 'Puck (Ágil e descontraída)' },
  { id: 'Zephyr', label: 'Zephyr (Suave e equilibrada)' },
  { id: 'Kore', label: 'Kore (Clara e natural)' },
];

const CATEGORY_LABELS: Record<CerebroMemory['category'], string> = {
  preference: 'Preferência',
  project: 'Projeto',
  habit: 'Hábito',
  shortcut: 'Atalho',
  knowledge: 'Conhecimento',
  legal_ref: 'Base Jurídica',
};

export function CerebroView({
  user,
  authReady,
  memories,
  episodes,
  skills,
  personalityMode,
  voiceName,
  vadSensitivity,
  cognitiveMode,
  visualTheme,
  defaultMissionCycles,
  openRoutingPriority,
  preferredOpenFamily,
  crossReviewEnabled = true,
  autoEvolutionEnabled = true,
  dailyBriefingEnabled = true,
  huntThrottleLevel = 'normal',
  savingProfile,
  onSignInGoogle,
  onSignOut,
  onUpdateSettings,
  onAddMemory,
  onDeleteMemory,
  onDeleteEpisode,
  onDeleteSkill,
  onExportBackup,
  onImportBackup,
}: CerebroViewProps) {
  const [category, setCategory] = useState<CerebroMemory['category']>('project');
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [aliases, setAliases] = useState('');
  const [sourceUrl, setSourceUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [episodeSearch, setEpisodeSearch] = useState('');
  const [expandedEpisodeId, setExpandedEpisodeId] = useState<string | null>(null);
  const [expandedSkillId, setExpandedSkillId] = useState<string | null>(null);
  const [backupFeedback, setBackupFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [importingBackup, setImportingBackup] = useState(false);
  const backupInputRef = useRef<HTMLInputElement | null>(null);

  const handleBackupFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onImportBackup) return;
    setImportingBackup(true);
    setBackupFeedback(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const res = await onImportBackup(parsed);
      setBackupFeedback({ ok: res.ok, text: res.message });
    } catch (err) {
      setBackupFeedback({
        ok: false,
        text: err instanceof Error ? `Arquivo JSON inválido: ${err.message}` : 'Falha ao ler o backup JSON.',
      });
    } finally {
      setImportingBackup(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim() || submitting) return;
    setSubmitting(true);
    try {
      await onAddMemory({
        category,
        title: title.trim(),
        content: content.trim(),
        aliases: aliases.trim() || undefined,
        sourceUrl: sourceUrl.trim() || undefined,
      });
      setTitle('');
      setContent('');
      setAliases('');
      setSourceUrl('');
    } finally {
      setSubmitting(false);
    }
  };

  const filteredEpisodes = episodes.filter((ep) => {
    const q = episodeSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      ep.sessionLabel.toLowerCase().includes(q) ||
      ep.summary.toLowerCase().includes(q) ||
      ep.transcriptText.toLowerCase().includes(q)
    );
  });

  return (
    <div className="mx-auto max-w-5xl space-y-8 p-6 lg:p-8">
      <div className="flex flex-col justify-between gap-4 border-b border-white/[0.06] pb-6 sm:flex-row sm:items-center">
        <div>
          <h2 className="font-display text-2xl font-semibold text-slate-100">
            Cérebro — Memória Total, Cognição e Voz
          </h2>
          <p className="mt-1.5 text-sm text-slate-400">
            Recall vetorial + arquivo episódico palavra por palavra, calibragem anti-cortes da voz ao vivo e personalidade cognitiva do Jarvis.
          </p>
        </div>

        {authReady && (
          <div>
            {user ? (
              <div className="flex items-center gap-3">
                <span className="text-xs text-emerald-400">
                  Sincronizado ({user.displayName || 'Conta Google'})
                </span>
                <button
                  type="button"
                  onClick={onSignOut}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#131A29] px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[#192235] whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sair
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={onSignInGoogle}
                className="inline-flex items-center gap-2 rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 whitespace-nowrap shrink-0"
              >
                <LogIn className="h-3.5 w-3.5" />
                Entrar com Google (Nuvem)
              </button>
            )}
          </div>
        )}
      </div>

      {/* Backup e Restauracao JSON */}
      <section className="rounded-xl border border-emerald-500/25 bg-[#0D121D] p-5">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <h3 className="font-display text-base font-semibold text-slate-100">
              Backup &amp; Restauração Portátil (.json)
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Exporte ou restaure memórias, histórico de conversas, skills validadas, plugins MCP, políticas de permissão e preferências em um único arquivo JSON.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <input
              ref={backupInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleBackupFileSelected(e)}
              className="hidden"
            />
            {onExportBackup && (
              <button
                type="button"
                onClick={() => {
                  onExportBackup();
                  setBackupFeedback({
                    ok: true,
                    text: 'Backup JSON gerado e baixado com sucesso.',
                  });
                }}
                className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar Backup (.json)
              </button>
            )}
            {onImportBackup && (
              <button
                type="button"
                disabled={importingBackup}
                onClick={() => backupInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] bg-[#131A29] px-3.5 py-2 text-xs font-semibold text-slate-100 transition-colors hover:bg-white/[0.08] disabled:opacity-50 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5 text-amber-400" />
                {importingBackup ? 'Restaurando...' : 'Restaurar Backup (.json)'}
              </button>
            )}
          </div>
        </div>
        {backupFeedback && (
          <p
            className={`mt-3 rounded-lg border px-3 py-2 text-xs ${
              backupFeedback.ok
                ? 'border-emerald-500/35 bg-emerald-950/30 text-emerald-300'
                : 'border-rose-500/35 bg-rose-950/30 text-rose-300'
            }`}
          >
            {backupFeedback.text}
          </p>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="space-y-5 rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
          <div className="flex items-center gap-2.5">
            <Volume2 className="h-5 w-5 text-amber-400" />
            <h3 className="font-display text-base font-semibold text-slate-100">
              Voz ao Vivo, Pausas &amp; Personalidade
            </h3>
          </div>

          <div className="space-y-2">
            {PERSONALITY_OPTIONS.map((opt) => {
              const active = personalityMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={savingProfile}
                  onClick={() => onUpdateSettings({ personalityMode: opt.id })}
                  className={`w-full rounded-lg border p-3 text-left transition-colors ${
                    active
                      ? 'border-amber-500/50 bg-amber-500/10'
                      : 'border-white/[0.06] bg-[#0D121D] hover:border-white/[0.14]'
                  }`}
                >
                  <p className="text-sm font-semibold text-slate-100">{opt.title}</p>
                  <p className="mt-0.5 text-xs text-slate-400">{opt.description}</p>
                </button>
              );
            })}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-300">
                Timbre na chamada ao vivo
              </label>
              <select
                value={voiceName}
                disabled={savingProfile}
                onChange={(e) => onUpdateSettings({ voiceName: e.target.value })}
                className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
              >
                {VOICE_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">
                Paciência na escuta (Anti-corte)
              </label>
              <select
                value={vadSensitivity}
                disabled={savingProfile}
                onChange={(e) =>
                  onUpdateSettings({ vadSensitivity: e.target.value as VadSensitivity })
                }
                className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
              >
                {VAD_OPTIONS.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.06] bg-[#0D121D] p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
              <Sliders className="h-3.5 w-3.5 text-cyan-400" />
              <span>Modo Cognitivo Padrão</span>
            </div>
            <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
              {COGNITIVE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  disabled={savingProfile}
                  onClick={() => onUpdateSettings({ cognitiveMode: opt.id })}
                  className={`rounded-lg border p-2.5 text-left transition-colors ${
                    cognitiveMode === opt.id
                      ? 'border-cyan-500/50 bg-cyan-500/10'
                      : 'border-white/[0.07] bg-[#131A29] hover:border-white/[0.14]'
                  }`}
                >
                  <p className="text-xs font-semibold text-slate-100">{opt.label}</p>
                  <p className="mt-0.5 text-[11px] leading-snug text-slate-400">{opt.detail}</p>
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-300">
                Prioridade de Teto Gratuito
              </label>
              <select
                value={openRoutingPriority}
                disabled={savingProfile}
                onChange={(e) =>
                  onUpdateSettings({ openRoutingPriority: e.target.value as OpenRoutingPriority })
                }
                className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
              >
                <option value="open_ceiling_first">
                  Adaptativo Máximo (Leve no simples, Teto Aberto no pesado)
                </option>
                <option value="auto_domain">
                  Automático por Domínio (Pesados no Aberto)
                </option>
                <option value="gemini_first">
                  Gemini Principal Primeiro (Abertos em Reserva)
                </option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">
                Família Aberta Preferida
              </label>
              <select
                value={preferredOpenFamily}
                disabled={savingProfile}
                onChange={(e) =>
                  onUpdateSettings({ preferredOpenFamily: e.target.value as PreferredOpenFamily })
                }
                className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
              >
                <option value="auto">Automático (Jarvis Decide a Melhor Família)</option>
                <option value="kimi">Kimi (Moonshot)</option>
                <option value="qwen">Qwen (Alibaba)</option>
                <option value="deepseek">DeepSeek (R1 / V3 / V4)</option>
                <option value="llama">Llama (Meta)</option>
                <option value="gpt_oss">GPT-OSS (120B)</option>
              </select>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-medium text-slate-300">
                Paleta de Cor do Orbe
              </label>
              <select
                value={visualTheme}
                disabled={savingProfile}
                onChange={(e) => onUpdateSettings({ visualTheme: e.target.value as VisualTheme })}
                className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
              >
                <option value="jarvis">Ciano &amp; Âmbar (Clássico)</option>
                <option value="ruby">Rubi &amp; Âmbar (Sutil)</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">
                Ciclos Autônomos (Autocorreção)
              </label>
              <select
                value={defaultMissionCycles}
                disabled={savingProfile}
                onChange={(e) =>
                  onUpdateSettings({ defaultMissionCycles: Number(e.target.value) })
                }
                className="mt-1.5 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs text-slate-100 tabular-nums focus:border-amber-400/60 focus:outline-none"
              >
                <option value={1}>1 ciclo (Execução única)</option>
                <option value={2}>2 ciclos</option>
                <option value={3}>3 ciclos (Padrão)</option>
                <option value={4}>4 ciclos</option>
                <option value={5}>5 ciclos (Máximo)</option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 pt-1 sm:grid-cols-3">
            <button
              type="button"
              disabled={savingProfile}
              onClick={() => onUpdateSettings({ crossReviewEnabled: !crossReviewEnabled })}
              className={`rounded-lg border p-3 text-left transition-colors ${
                crossReviewEnabled
                  ? 'border-emerald-500/40 bg-emerald-500/10'
                  : 'border-white/[0.06] bg-[#0D121D]'
              }`}
            >
              <p className="text-xs font-semibold text-slate-100">
                Revisão Cruzada: {crossReviewEnabled ? 'Ativa' : 'Desativada'}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Segundo modelo audita entregas complexas ponto a ponto antes de exibir.
              </p>
            </button>

            <button
              type="button"
              disabled={savingProfile}
              onClick={() => onUpdateSettings({ autoEvolutionEnabled: !autoEvolutionEnabled })}
              className={`rounded-lg border p-3 text-left transition-colors ${
                autoEvolutionEnabled
                  ? 'border-cyan-500/40 bg-cyan-500/10'
                  : 'border-white/[0.06] bg-[#0D121D]'
              }`}
            >
              <p className="text-xs font-semibold text-slate-100">
                Caçada Contínua 24h: {autoEvolutionEnabled ? (huntThrottleLevel === 'paused' ? 'Pausada (RAM)' : huntThrottleLevel === 'reduced' ? 'Econômica (RAM)' : 'Ativa') : 'Desligada'}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Busca melhorias em quarentena e desacelera sozinha se os 8 GB RAM apertarem.
              </p>
            </button>

            <button
              type="button"
              disabled={savingProfile}
              onClick={() => onUpdateSettings({ dailyBriefingEnabled: !dailyBriefingEnabled })}
              className={`rounded-lg border p-3 text-left transition-colors ${
                dailyBriefingEnabled
                  ? 'border-amber-500/40 bg-amber-500/10'
                  : 'border-white/[0.06] bg-[#0D121D]'
              }`}
            >
              <p className="text-xs font-semibold text-slate-100">
                Briefing Diário: {dailyBriefingEnabled ? 'Ativo' : 'Manual'}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Notícias, oportunidades, nichos virais e status do PC no início do dia.
              </p>
            </button>
          </div>
        </section>

        <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
          <div className="flex items-center gap-2.5">
            <Brain className="h-5 w-5 text-sky-400" />
            <h3 className="font-display text-base font-semibold text-slate-100">
              Salvar Conhecimento ou Referência Vetorial
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Cada memória recebe indexação semântica automática na nuvem para recall exato em conversas futuras.
          </p>

          <form onSubmit={handleCreate} className="mt-4 space-y-3.5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-300">Categoria</label>
                <select
                  value={category}
                  onChange={(e) => setCategory(e.target.value as CerebroMemory['category'])}
                  className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
                >
                  <option value="project">Projeto</option>
                  <option value="knowledge">Conhecimento Estratégico</option>
                  <option value="legal_ref">Base Jurídica Comprovada</option>
                  <option value="preference">Preferência</option>
                  <option value="habit">Hábito</option>
                  <option value="shortcut">Atalho</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300">Título curto</label>
                <input
                  type="text"
                  maxLength={120}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Ex: Art. 5º CF ou Arquitetura SaaS"
                  className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">
                Conteúdo detalhado para recall
              </label>
              <textarea
                rows={4}
                maxLength={1800}
                value={content}
                onChange={(e) => setContent(e.target.value)}
                placeholder="Descreva fatos, regras, caminhos ou interpretações jurídicas comprovadas..."
                className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">
                Apelidos / termos alternativos de busca (opcional)
              </label>
              <input
                type="text"
                maxLength={180}
                value={aliases}
                onChange={(e) => setAliases(e.target.value)}
                placeholder="Ex: projeto beta, aplicativo antigo, aquele dashboard"
                className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300">
                URL de fonte oficial (opcional)
              </label>
              <input
                type="url"
                value={sourceUrl}
                onChange={(e) => setSourceUrl(e.target.value)}
                placeholder="https://www.planalto.gov.br/..."
                className="mt-1 w-full rounded-lg border border-white/[0.08] bg-[#0D121D] px-3 py-2 text-xs text-slate-100 focus:border-amber-400/60 focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting || !title.trim() || !content.trim()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-45"
            >
              <Plus className="h-4 w-4" />
              {submitting ? 'Indexando vetor...' : 'Salvar no Cérebro'}
            </button>
          </form>
        </section>
      </div>

      {/* Memorias Destiladas */}
      <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-display text-base font-semibold text-slate-100 tabular-nums">
            Memórias Indexadas ({memories.length})
          </h3>
          {!user && (
            <span className="text-xs text-amber-300">
              Entre com Google acima para salvar vetores e episódios na nuvem
            </span>
          )}
        </div>

        {memories.length === 0 ? (
          <div className="mt-4 rounded-lg border border-white/[0.06] bg-[#0D121D] p-6 text-center">
            <p className="text-sm text-slate-300">Nenhuma memória registrada ainda.</p>
            <p className="mt-1 text-xs text-slate-500">
              Fale naturalmente com o Jarvis ou salve fatos e referências no formulário acima.
            </p>
          </div>
        ) : (
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {memories.map((mem) => (
              <div
                key={mem.id}
                className="flex items-start justify-between gap-3 rounded-lg border border-white/[0.06] bg-[#0D121D] p-4"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                    <span className="text-sky-400 font-medium">
                      {CATEGORY_LABELS[mem.category] || 'Memória'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {new Date(mem.updatedAt).toLocaleDateString('pt-BR')}
                    </span>
                    {mem.embedding && mem.embedding.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-emerald-400">Vetorial</span>
                      </>
                    )}
                  </div>
                  <p className="mt-1 text-sm font-semibold text-slate-100">{mem.title}</p>
                  <p className="mt-1 text-xs leading-relaxed text-slate-300">{mem.content}</p>
                  {mem.aliases && (
                    <p className="mt-1.5 text-[11px] text-slate-400">
                      Apelidos: <span className="text-cyan-300">{mem.aliases}</span>
                    </p>
                  )}
                  {mem.sourceUrl && (
                    <a
                      href={mem.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-2 inline-flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300"
                    >
                      <span>Fonte verificada</span>
                      <ExternalLink className="h-3 w-3" />
                    </a>
                  )}
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <InlineCopyButton
                    text={`${mem.title}\n${mem.content}${mem.sourceUrl ? `\nFonte: ${mem.sourceUrl}` : ''}`}
                    label="Copiar"
                  />
                  <button
                    type="button"
                    onClick={() => onDeleteMemory(mem.id)}
                    title="Excluir memória"
                    className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Biblioteca de Skills Auto-Aprendidas */}
      <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-5 w-5 text-emerald-400" />
            <div>
              <h3 className="font-display text-base font-semibold text-slate-100 tabular-nums">
                Biblioteca de Skills Auto-Aprendidas ({skills.length})
              </h3>
              <p className="text-xs text-slate-400">
                Scripts e padrões salvos automaticamente apenas após validação real (código de saída 0) e inspeção aprovada.
              </p>
            </div>
          </div>
        </div>

        {skills.length === 0 ? (
          <div className="mt-4 rounded-lg border border-white/[0.06] bg-[#0D121D] p-6 text-center">
            <p className="text-sm text-slate-300">Nenhuma skill validada ainda.</p>
            <p className="mt-1 text-xs text-slate-500">
              Ao concluir missões autônomas de Blender 3D ou código no PC, o Jarvis armazena aqui as soluções que funcionaram.
            </p>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {skills.map((sk) => {
              const isOpen = expandedSkillId === sk.id;
              return (
                <div
                  key={sk.id}
                  className="rounded-lg border border-white/[0.06] bg-[#0D121D] p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        <span className="font-medium text-emerald-400 uppercase">{sk.domain}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{sk.usageCount}x reutilizada</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(sk.updatedAt).toLocaleDateString('pt-BR')}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-slate-100">{sk.title}</p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">{sk.summary}</p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <InlineCopyButton text={sk.validatedScript} label="Copiar script" />
                      <button
                        type="button"
                        onClick={() => setExpandedSkillId(isOpen ? null : sk.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#131A29] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/[0.06] whitespace-nowrap"
                      >
                        {isOpen ? (
                          <>
                            <ChevronUp className="h-3.5 w-3.5" />
                            Ocultar código
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3.5 w-3.5" />
                            Ver código validado
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteSkill(sk.id)}
                        title="Excluir skill"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="mt-3">
                      <CopyableBlockCard
                        label={`Skill Validada · ${sk.title}`}
                        language={sk.domain === 'blender' ? 'python' : 'código'}
                        content={sk.validatedScript}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Arquivo Episodico Completo (Recall Palavra por Palavra) */}
      <section className="rounded-xl border border-white/[0.07] bg-[#131A29] p-6">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2.5">
            <History className="h-5 w-5 text-amber-400" />
            <div>
              <h3 className="font-display text-base font-semibold text-slate-100 tabular-nums">
                Arquivo Episódico Completo ({episodes.length})
              </h3>
              <p className="text-xs text-slate-400">
                Conversas salvas palavra por palavra na nuvem para o Jarvis nunca perder o raciocínio.
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-slate-500" />
            <input
              type="text"
              value={episodeSearch}
              onChange={(e) => setEpisodeSearch(e.target.value)}
              placeholder="Buscar em conversas anteriores..."
              className="w-full rounded-lg border border-white/[0.08] bg-[#0D121D] py-2 pr-3 pl-9 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-400/60 focus:outline-none"
            />
          </div>
        </div>

        {filteredEpisodes.length === 0 ? (
          <div className="mt-4 rounded-lg border border-white/[0.06] bg-[#0D121D] p-6 text-center">
            <p className="text-sm text-slate-300">Nenhum episódio arquivado ainda.</p>
            <p className="mt-1 text-xs text-slate-500">
              Conforme você conversa com o Jarvis (logado no Google), as sessões são arquivadas automaticamente aqui.
            </p>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {filteredEpisodes.map((ep) => {
              const isOpen = expandedEpisodeId === ep.id;
              return (
                <div
                  key={ep.id}
                  className="rounded-lg border border-white/[0.06] bg-[#0D121D] p-4"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
                        <span className="font-mono tabular-nums text-amber-400">
                          {new Date(ep.updatedAt).toLocaleString('pt-BR')}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">{ep.turnCount} turnos</span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-slate-100">
                        {ep.sessionLabel}
                      </p>
                      <p className="mt-1 text-xs leading-relaxed text-slate-400">{ep.summary}</p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <InlineCopyButton text={ep.transcriptText} label="Copiar diálogo" />
                      <button
                        type="button"
                        onClick={() => setExpandedEpisodeId(isOpen ? null : ep.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#131A29] px-2.5 py-1.5 text-xs text-slate-200 hover:bg-white/[0.06] whitespace-nowrap"
                      >
                        {isOpen ? (
                          <>
                            <ChevronUp className="h-3.5 w-3.5" />
                            Ocultar transcrição
                          </>
                        ) : (
                          <>
                            <ChevronDown className="h-3.5 w-3.5" />
                            Ler transcrição
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDeleteEpisode(ep.id)}
                        title="Excluir episódio"
                        className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>

                  {isOpen && (
                    <div className="mt-3">
                      <CopyableBlockCard
                        label={`Transcrição · ${ep.sessionLabel}`}
                        language="texto"
                        content={ep.transcriptText}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
