import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ExternalLink,
  MessageSquare,
  Phone,
  PhoneOff,
  Plus,
  Search,
  Send,
  ShoppingBag,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { CopyableBlockCard, InlineCopyButton } from './CopyableBlockCard';
import type {
  ChatMessage,
  ChatThread,
  CognitiveMode,
  CopyableBlock,
  LiveVoiceState,
  ProposedAction,
  ShoppingDealOption,
} from '../types/jarvis';

interface ChatModuleViewProps {
  threads: ChatThread[];
  activeThreadId: string;
  messages: ChatMessage[];
  proposedActions: ProposedAction[];
  sending: boolean;
  voiceState: LiveVoiceState;
  cognitiveMode: CognitiveMode;
  input: string;
  quickPrompts: string[];
  onChangeInput: (val: string) => void;
  onSendMessage: (overrideText?: string) => void;
  onSelectThread: (threadId: string) => void;
  onCreateThread: () => void;
  onDeleteThread: (threadId: string) => void;
  onToggleLiveVoice: () => void;
  onOpenStudioDeliverable: (deliverable: NonNullable<ChatMessage['studioDeliverable']>) => void;
}

function parseMessageCopyBlocks(msg: ChatMessage): CopyableBlock[] {
  if (Array.isArray(msg.copyBlocks) && msg.copyBlocks.length > 0) {
    return msg.copyBlocks;
  }
  const blocks: CopyableBlock[] = [];
  const text = String(msg.text || '');
  const taggedRx = /\[BLOCO COPI[ÁA]VEL(?:\s*:\s*([^\]]+))?\]([\s\S]*?)\[\/BLOCO COPI[ÁA]VEL\]/gi;
  let match: RegExpExecArray | null;
  let idx = 0;
  while ((match = taggedRx.exec(text)) !== null) {
    const content = match[2].trim();
    if (!content) continue;
    blocks.push({
      id: `${msg.id}_tag_${idx++}`,
      label: (match[1] || 'Bloco Copiável').trim().slice(0, 60),
      content,
    });
  }
  const fenceRx = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  while ((match = fenceRx.exec(text)) !== null) {
    const content = match[2].trim();
    if (content.length < 20) continue;
    const lang = match[1]?.trim() || 'texto';
    blocks.push({
      id: `${msg.id}_code_${idx++}`,
      label: lang.toUpperCase() === 'TEXTO' ? 'Texto / Roteiro' : `Código (${lang})`,
      language: lang,
      content,
    });
  }
  return blocks.slice(0, 6);
}

function ShoppingDealsGrid({ deals }: { deals: ShoppingDealOption[] }) {
  if (!deals || deals.length === 0) return null;
  return (
    <div className="mt-3 space-y-2 border-t border-emerald-500/15 pt-3">
      <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
        <ShoppingBag className="h-3.5 w-3.5 text-emerald-400" />
        <span>Ofertas Verificadas (HTTP Live · Campo Maior - PI)</span>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {deals.map((deal, idx) => {
          const isHttpOk = deal.verifiedHttpStatus >= 200 && deal.verifiedHttpStatus < 400;
          return (
            <div
              key={`${deal.url}_${idx}`}
              className={`flex flex-col justify-between rounded-lg border p-3 transition-colors ${
                deal.isBestValue
                  ? 'border-emerald-400/50 bg-emerald-950/35 shadow-[0_0_18px_-6px_rgba(16,185,129,0.45)]'
                  : 'border-emerald-500/20 bg-[#040906]'
              }`}
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
                  <span className="font-semibold text-emerald-300">{deal.store}</span>
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
                      isHttpOk ? 'text-emerald-400' : 'text-amber-300'
                    }`}
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    {deal.isBestValue ? 'Melhor Custo-Benefício' : 'Link Verificado'}
                  </span>
                </div>
                <p className="mt-1 text-xs font-semibold text-emerald-50 line-clamp-2">{deal.title}</p>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="font-mono text-sm font-bold text-emerald-300 tabular-nums">
                    {deal.priceText}
                  </span>
                  <span className="font-mono text-[10px] text-emerald-400/90">
                    HTTP {deal.verifiedHttpStatus} OK
                  </span>
                </div>
                {deal.shippingNote && (
                  <p className="mt-1 text-[11px] text-slate-300">{deal.shippingNote}</p>
                )}
                {deal.reason && (
                  <p className="mt-1 text-[11px] text-slate-400 leading-snug">{deal.reason}</p>
                )}
              </div>

              <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-emerald-500/15 pt-2">
                <a
                  href={deal.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-300 hover:text-emerald-200 whitespace-nowrap"
                >
                  <span>Abrir oferta</span>
                  <ExternalLink className="h-3 w-3" />
                </a>
                <InlineCopyButton
                  text={`${deal.title} — ${deal.store} — ${deal.priceText}\n${deal.url}`}
                  label="Copiar oferta"
                />
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

const COGNITIVE_BADGE: Record<CognitiveMode, string> = {
  balanced: 'Equilibrado',
  rigorous: 'Rigor Verificado',
  creative: 'Fora da Caixa',
  multi_ai: 'Multi-IA Nuvem',
};

export function ChatModuleView({
  threads,
  activeThreadId,
  messages,
  proposedActions,
  sending,
  voiceState,
  cognitiveMode,
  input,
  quickPrompts,
  onChangeInput,
  onSendMessage,
  onSelectThread,
  onCreateThread,
  onDeleteThread,
  onToggleLiveVoice,
  onOpenStudioDeliverable,
}: ChatModuleViewProps) {
  const [threadFilter, setThreadFilter] = useState('');
  const endRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, sending, activeThreadId]);

  const filteredThreads = useMemo(() => {
    const q = threadFilter.trim().toLowerCase();
    const sorted = [...threads].sort(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    );
    if (!q) return sorted;
    return sorted.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.messages.some((m) => m.text.toLowerCase().includes(q))
    );
  }, [threads, threadFilter]);

  const activeThread = threads.find((t) => t.id === activeThreadId);
  const isLiveOpen = voiceState !== 'disconnected' && voiceState !== 'standby_wake';

  return (
    <div className="flex h-[calc(100vh-61px)] min-h-[540px] flex-1 overflow-hidden bg-black text-slate-100">
      {/* Left Sidebar: Conversas / Tópicos */}
      <aside className="hidden w-72 shrink-0 flex-col border-r border-emerald-500/20 bg-[#030704] md:flex lg:w-80">
        <div className="flex items-center justify-between gap-2 border-b border-emerald-500/20 px-4 py-3.5">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2.5 w-2.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
            </span>
            <MessageSquare className="h-4 w-4 text-emerald-400" />
            <span className="font-display text-sm font-semibold text-emerald-50">
              Conversas ({threads.length})
            </span>
          </div>
          <button
            type="button"
            onClick={onCreateThread}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1.5 text-xs font-semibold text-black shadow-[0_0_16px_-4px_rgba(16,185,129,0.65)] transition-all hover:bg-emerald-400 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo Chat
          </button>
        </div>

        <div className="border-b border-emerald-500/15 p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-emerald-500/70" />
            <input
              type="text"
              value={threadFilter}
              onChange={(e) => setThreadFilter(e.target.value)}
              placeholder="Buscar no histórico..."
              className="w-full rounded-lg border border-emerald-500/20 bg-[#060D08] py-1.5 pr-2.5 pl-8 text-xs text-emerald-50 placeholder:text-emerald-700/80 focus:border-emerald-400/70 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex-1 space-y-1.5 overflow-y-auto p-3">
          {filteredThreads.map((t) => {
            const isActive = t.id === activeThreadId;
            return (
              <div
                key={t.id}
                className={`group flex items-start justify-between gap-2 rounded-lg border px-3 py-2.5 transition-all duration-200 ${
                  isActive
                    ? 'border-emerald-400/55 bg-emerald-950/45 shadow-[0_0_18px_-6px_rgba(16,185,129,0.5)]'
                    : 'border-emerald-500/10 bg-[#050B07] hover:border-emerald-500/30 hover:bg-[#07110A]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectThread(t.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className={`truncate text-xs font-semibold ${isActive ? 'text-emerald-200' : 'text-slate-100'}`}>
                    {t.title}
                  </p>
                  <div className="mt-1 flex items-center gap-1.5 text-[10px] text-emerald-400/70 tabular-nums">
                    <span>{t.messages.length} msgs</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {new Date(t.updatedAt).toLocaleDateString('pt-BR', {
                        day: '2-digit',
                        month: '2-digit',
                      })}
                    </span>
                  </div>
                </button>
                {threads.length > 1 && (
                  <button
                    type="button"
                    onClick={() => onDeleteThread(t.id)}
                    title="Excluir conversa"
                    className="rounded p-1 text-slate-500 opacity-60 transition-opacity hover:bg-emerald-500/10 hover:text-rose-400 group-hover:opacity-100"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </aside>

      {/* Main Conversation Stream */}
      <div className="relative flex flex-1 flex-col overflow-hidden bg-gradient-to-b from-black via-[#020603] to-black">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-emerald-500/20 bg-[#030704] px-6 py-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  isLiveOpen
                    ? 'animate-ping bg-emerald-400'
                    : 'animate-pulse bg-emerald-500'
                }`}
              />
              <h2 className="truncate font-display text-sm font-semibold text-emerald-50 sm:text-base">
                {activeThread?.title || 'Conversa Atual'}
              </h2>
              <span className="rounded border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[11px] text-emerald-300 whitespace-nowrap">
                {COGNITIVE_BADGE[cognitiveMode]}
              </span>
            </div>
            <p className="mt-0.5 text-[11px] text-emerald-400/70">
              Sincronizado em tempo real com Voz ao Vivo, Comando, Cérebro e Fila de Concessão.
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onCreateThread}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/25 bg-[#060D08] px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/10 md:hidden whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5 text-emerald-400" />
              Novo Chat
            </button>
            <button
              type="button"
              onClick={onToggleLiveVoice}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition-all whitespace-nowrap ${
                isLiveOpen
                  ? 'border border-rose-500/50 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
                  : 'bg-emerald-500 text-black shadow-[0_0_18px_-4px_rgba(16,185,129,0.75)] hover:bg-emerald-400'
              }`}
            >
              {isLiveOpen ? (
                <>
                  <PhoneOff className="h-3.5 w-3.5" />
                  Encerrar Voz
                </>
              ) : (
                <>
                  <Phone className="h-3.5 w-3.5" />
                  Falar ao Vivo
                </>
              )}
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8">
          <div className="mx-auto max-w-4xl space-y-5">
            {messages.map((msg) => {
              const copyBlocks = parseMessageCopyBlocks(msg);
              const linkedBrowserActions = (msg.proposedActionIds || [])
                .map((id) => proposedActions.find((a) => a.id === id))
                .filter(
                  (a): a is ProposedAction =>
                    Boolean(a && (a.category === 'browser' || a.category === 'chrome_control') && a.status === 'executed')
                );
              const cleanedText =
                msg.text
                  .replace(/\[BLOCO COPI[ÁA]VEL(?:\s*:[^\]]*)?\][\s\S]*?\[\/BLOCO COPI[ÁA]VEL\]/gi, '')
                  .trim() || msg.text;

              return (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`w-full max-w-3xl rounded-xl border px-5 py-4 transition-colors ${
                      msg.role === 'user'
                        ? 'border-emerald-400/35 bg-emerald-950/35 text-emerald-50 shadow-[0_0_24px_-10px_rgba(16,185,129,0.4)]'
                        : 'border-emerald-500/20 bg-[#050B07] text-slate-100'
                    }`}
                  >
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-emerald-400/75">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className={`font-semibold ${msg.role === 'user' ? 'text-emerald-200' : 'text-emerald-300'}`}>
                          {msg.role === 'user' ? 'Você' : 'Jarvis'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(msg.timestamp).toLocaleTimeString('pt-BR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                        {msg.isLiveTranscript && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-emerald-300">
                              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                              Voz ao vivo
                            </span>
                          </>
                        )}
                        {msg.providerLabel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-slate-400">{msg.providerLabel}</span>
                          </>
                        )}
                        {msg.specialistLabel && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-emerald-300">{msg.specialistLabel}</span>
                          </>
                        )}
                      </div>
                      <InlineCopyButton text={cleanedText} label="Copiar resposta" />
                    </div>

                    <p className="whitespace-pre-wrap text-sm leading-relaxed">{cleanedText}</p>

                    {msg.shoppingDeals && msg.shoppingDeals.length > 0 && (
                      <ShoppingDealsGrid deals={msg.shoppingDeals} />
                    )}

                    {copyBlocks.length > 0 && (
                      <div className="mt-3 space-y-2.5 border-t border-emerald-500/15 pt-3">
                        {copyBlocks.map((blk) => (
                          <CopyableBlockCard
                            key={blk.id}
                            label={blk.label}
                            content={blk.content}
                            language={blk.language}
                          />
                        ))}
                      </div>
                    )}

                    {msg.studioDeliverable && (
                      <div className="mt-3 border-t border-emerald-500/15 pt-3">
                        <button
                          type="button"
                          onClick={() => onOpenStudioDeliverable(msg.studioDeliverable!)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/45 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 transition-colors hover:bg-emerald-500/25"
                        >
                          <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                          Abrir no Estúdio ({msg.studioDeliverable.title})
                        </button>
                      </div>
                    )}

                    {msg.crossReview?.enabled && (
                      <div className="mt-3 border-t border-emerald-500/15 pt-2 text-[11px] text-slate-400">
                        <span
                          className={
                            msg.crossReview.passed
                              ? 'font-medium text-emerald-400'
                              : 'font-medium text-amber-300'
                          }
                        >
                          Revisor Cruzado ({msg.crossReview.reviewerLabel} ·{' '}
                          {msg.crossReview.qualityScore}/10)
                        </span>
                        {msg.crossReview.summaryNote && <span>: {msg.crossReview.summaryNote}</span>}
                      </div>
                    )}

                    {Array.isArray(msg.sources) && msg.sources.length > 0 && (
                      <div className="mt-3 border-t border-emerald-500/15 pt-2.5">
                        <p className="text-[11px] font-medium text-emerald-300">
                          Fontes verificadas:
                        </p>
                        <div className="mt-1.5 space-y-1">
                          {msg.sources.slice(0, 6).map((src) => (
                            <div
                              key={src.uri}
                              className="flex items-center justify-between gap-2 text-[11px]"
                            >
                              <a
                                href={src.uri}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-w-0 items-center gap-1.5 text-emerald-300 hover:text-emerald-200"
                              >
                                <ExternalLink className="h-3 w-3 shrink-0" />
                                <span className="truncate">{src.title || src.uri}</span>
                              </a>
                              <InlineCopyButton text={src.uri} label="URL" />
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {linkedBrowserActions.map((ba) =>
                      typeof ba.args.resolvedUrl === 'string' &&
                      /^https?:\/\//i.test(ba.args.resolvedUrl) ? (
                        <div
                          key={ba.id}
                          className="mt-3 flex items-center justify-between gap-2 border-t border-emerald-500/15 pt-2.5"
                        >
                          <a
                            href={ba.args.resolvedUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/15 px-3.5 py-1.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25"
                          >
                            <span>Abrir link no Chrome</span>
                            <ExternalLink className="h-3.5 w-3.5" />
                          </a>
                          <InlineCopyButton text={ba.args.resolvedUrl} label="Copiar URL" />
                        </div>
                      ) : null
                    )}
                  </div>
                </div>
              );
            })}

            {sending && (
              <div className="flex justify-start">
                <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/35 bg-[#050C07] px-4 py-3 text-xs text-emerald-300 shadow-[0_0_20px_-8px_rgba(16,185,129,0.5)]">
                  <span className="flex gap-1">
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-emerald-400" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-emerald-400 [animation-delay:120ms]" />
                    <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-emerald-400 [animation-delay:240ms]" />
                  </span>
                  <span>Jarvis está processando e verificando fontes reais...</span>
                </div>
              </div>
            )}

            {messages.length <= 2 && (
              <div className="grid gap-2 pt-2 sm:grid-cols-2">
                {quickPrompts.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => onSendMessage(q)}
                    className="rounded-lg border border-emerald-500/20 bg-[#050B07] px-3.5 py-2.5 text-left text-xs text-slate-300 transition-all hover:border-emerald-400/55 hover:bg-emerald-950/35 hover:text-emerald-200"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}

            <div ref={endRef} />
          </div>
        </div>

        {/* Bottom Composer */}
        <div className="border-t border-emerald-500/20 bg-[#030704] px-4 py-3 sm:px-8">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              onSendMessage();
            }}
            className="mx-auto flex max-w-4xl items-end gap-2 rounded-xl border border-emerald-500/30 bg-[#060D08] p-2 transition-colors focus-within:border-emerald-400/70 focus-within:shadow-[0_0_22px_-8px_rgba(16,185,129,0.55)]"
          >
            <textarea
              rows={2}
              value={input}
              onChange={(e) => onChangeInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  onSendMessage();
                }
              }}
              placeholder="Escreva qualquer comando, pesquisa de preço (Campo Maior - PI), script, música ou controle do Chrome..."
              className="min-h-[42px] max-h-36 flex-1 resize-y bg-transparent px-2.5 py-1.5 text-sm text-emerald-50 placeholder:text-emerald-700/80 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!input.trim()}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-lg bg-emerald-500 px-5 text-xs font-semibold text-black shadow-[0_0_16px_-4px_rgba(16,185,129,0.7)] transition-all hover:bg-emerald-400 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <Send className="h-4 w-4" />
              Enviar
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
