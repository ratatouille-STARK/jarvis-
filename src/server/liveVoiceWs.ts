import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import {
  ActivityHandling,
  EndSensitivity,
  GoogleGenAI,
  InteractionStatus,
  type LiveServerMessage,
  Modality,
  StartSensitivity,
} from '@google/genai';
import {
  getLiveGeminiClient,
  getOptionalGeminiClient,
  invokeDistinctReviewer,
  raceOpenModelsParallel,
  resolveExternalBench,
  routeCognitiveChat,
} from './cloudRouter.ts';
import type {
  CognitiveMode,
  ModelCategoryRanking,
  OpenRoutingPriority,
  PreferredOpenFamily,
  StudioDeliverable,
} from '../types/jarvis.ts';
import { generateMusicCompositionDeliverable, inspectTargetUrlDeep } from './studioEngine.ts';
import { dispatchBackgroundJob, subscribeBackgroundJob } from './backgroundJobs.ts';
import { searchBestProductDeals } from './shoppingEngine.ts';
import {
  listResearchEvidenceLogs,
  runCapabilityDiagnostics,
  runDeepResearch,
} from './deepResearchEngine.ts';
import { CHAT_TOOLS, LIVE_TOOLS } from './jarvisTools.ts';
import {
  type ActiveMcpSummary,
  type ChatHistoryInput,
  buildReminderFromArgs,
  buildStudioDeliverableFromArgs,
  buildSystemInstruction,
  enrichProposedActionsWithYouTube,
  mapToolCallToMission,
  mapToolCallToProposalWithAdvice,
} from './proposalMappers.ts';

interface PendingEvolutionItem {
  id: string;
  title: string;
  sector?: string;
  category?: string;
  repoFullName?: string;
  whatItDoes?: string;
  howItImprovesJarvis?: string;
  ramEstimateMb?: number;
  compatibility8Gb?: string;
  realRisks?: string;
  installMethod?: string;
  status?: string;
}

function getSilenceDurationMs(vadSensitivity?: string): number {
  if (vadSensitivity === 'fast') return 650;
  if (vadSensitivity === 'reflective') return 2100;
  return 1150;
}

let cachedLiveApiKey = '';
let cachedLiveAi: GoogleGenAI | null = null;

function getSharedLiveClient(): GoogleGenAI | null {
  const client = getLiveGeminiClient();
  if (!client) return null;
  const currentKey =
    process.env.GEMINI_API_KEY ||
    process.env.API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.GOOGLE_GEMINI_API_KEY ||
    '';
  if (cachedLiveAi && cachedLiveApiKey === currentKey && currentKey) {
    return cachedLiveAi;
  }
  cachedLiveApiKey = currentKey;
  cachedLiveAi = client;
  return cachedLiveAi;
}

const HOLD_TRIGGER_REGEX =
  /^\s*(?:jarvis[,\s]+)?(espera(?:\s+a[ií]|\s+um\s+(?:pouco|segundo|instante))?|segura\s+a[ií]|calma\s+a[ií]|pausa(?:\s+a[ií])?|aguarda(?:\s+a[ií])?|t[oô]\s+pensando|n[aã]o\s+terminei)\s*[.!?,]*\s*$/i;
const RESUME_TRIGGER_REGEX =
  /\b(pode continuar|continua|retoma|prossegue|manda ver|pode falar|pode seguir)\b/i;
const CONFIRM_VOICE_REGEX =
  /^\s*(?:jarvis[,\s]+)?(sim|pode fazer|pode abrir|pode executar|pode seguir|pode prosseguir|autorizado|autorizo|t[aá] autorizado|confirmo|executa|manda ver|manda bala|pode ir|pode falar|pode dizer)\s*[.!?,]*\s*$/i;

export function registerLiveVoiceWs(server: http.Server): void {
  // Servidor WebSocket para conversa de voz em tempo real (Gemini Live API com VAD equilibrado + Pista 2)
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
      const pathname = new URL(req.url || '/', 'http://127.0.0.1').pathname;
      if (pathname === '/live') {
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
        return;
      }
      if (pathname === '/__vite_ws') {
        return;
      }
    } catch {
      // Ignora URL malformada
    }
    socket.destroy();
  });

  wss.on('connection', (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let isClosing = false;
    let isHoldPaused = false;
    let readySent = false;
    let setupCompleteReceived = false;
    let lastOutputBuffer = '';
    let clientAlive = true;
    let activeMcpCache: ActiveMcpSummary[] = [];
    let latestTelemetryCache: Record<string, unknown> | null = null;
    let latestCognitiveMode: CognitiveMode = 'balanced';
    let latestOpenPriority: OpenRoutingPriority = 'open_ceiling_first';
    let latestPreferredFamily: PreferredOpenFamily = 'auto';
    let latestCrossReview = true;
    let latestRankings: ModelCategoryRanking[] = [];
    let pendingEvolutionsCache: PendingEvolutionItem[] = [];
    let recentDialogueCache: ChatHistoryInput[] = [];
    let latestActiveTab = 'command';
    const jobUnsubs: Array<() => void> = [];
    const pendingEvolutionRequests = new Map<
      string,
      (result: {
        ok: boolean;
        error?: string;
        integratedTitles?: string[];
        rejectedTitles?: string[];
        remainingPendingCount?: number;
        localAgentSaved?: boolean;
      }) => void
    >();
    const actionExecutionWaiters = new Map<string, (res: { ok: boolean; output?: string }) => void>();

    const sendSafe = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        try {
          clientWs.send(JSON.stringify(payload));
        } catch {
          // Cliente desconectou durante o envio
        }
      }
    };

    const emitReadyOnce = () => {
      if (!readySent && !isClosing && liveSession && setupCompleteReceived) {
        readySent = true;
        sendSafe({ type: 'ready' });
      }
    };

    const sendRealtimeTextSafe = (text: string) => {
      if (isClosing || !liveSession || !text.trim()) return;
      try {
        liveSession.sendRealtimeInput({ text: text.trim() });
      } catch (err) {
        console.warn('Falha ao enviar texto ao Gemini Live:', err instanceof Error ? err.message : String(err));
      }
    };

    clientWs.on('pong', () => {
      clientAlive = true;
    });

    const heartbeatTimer = setInterval(() => {
      if (clientWs.readyState !== WebSocket.OPEN) {
        clearInterval(heartbeatTimer);
        return;
      }
      if (!clientAlive) {
        try {
          clientWs.terminate();
        } catch {
          // Ignora
        }
        clearInterval(heartbeatTimer);
        return;
      }
      clientAlive = false;
      try {
        clientWs.ping();
      } catch {
        // Ignora
      }
    }, 20_000);

    clientWs.on('message', async (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString()) as {
          type?: string;
          audio?: string;
          text?: string;
          personalityMode?: string;
          cognitiveMode?: CognitiveMode;
          openRoutingPriority?: OpenRoutingPriority;
          preferredOpenFamily?: PreferredOpenFamily;
          crossReviewEnabled?: boolean;
          modelRankings?: ModelCategoryRanking[];
          vadSensitivity?: string;
          voiceName?: string;
          agentConnected?: boolean;
          browserFolderName?: string | null;
          systemTelemetry?: Record<string, unknown> | null;
          memoriesSummary?: string;
          recallContext?: string;
          skillsSummary?: string;
          defaultMissionCycles?: number;
          activeMcpTools?: ActiveMcpSummary[];
          pendingEvolutionsSummary?: string;
          pendingEvolutionsList?: PendingEvolutionItem[];
          pendingActionsSummary?: string;
          activeTab?: string;
          recentDialogue?: ChatHistoryInput[];
          actionTitle?: string;
          decision?: string;
          output?: string;
          requestId?: string;
          ok?: boolean;
          error?: string;
          integratedTitles?: string[];
          rejectedTitles?: string[];
          remainingPendingCount?: number;
          localAgentSaved?: boolean;
          actionId?: string;
        };

        if (msg.type === 'init') {
          const liveAi = getSharedLiveClient();
          if (!liveAi) {
            sendSafe({
              type: 'error',
              fatal: true,
              error:
                'Voz ao vivo Gemini indisponível: defina GEMINI_API_KEY ou API_KEY no ambiente para ativar a chamada de áudio. O chat em texto continua operando normalmente.',
            });
            return;
          }
          if (liveSession) {
            try {
              liveSession.close();
            } catch {
              // Ignora sessao anterior ja fechada
            }
            liveSession = null;
          }
          readySent = false;
          setupCompleteReceived = false;
          isHoldPaused = false;
          lastOutputBuffer = '';

          activeMcpCache = Array.isArray(msg.activeMcpTools) ? msg.activeMcpTools : [];
          latestTelemetryCache = msg.systemTelemetry ?? null;
          latestCognitiveMode = msg.cognitiveMode || 'balanced';
          latestOpenPriority = msg.openRoutingPriority || 'open_ceiling_first';
          latestPreferredFamily = msg.preferredOpenFamily || 'auto';
          latestCrossReview = msg.crossReviewEnabled !== false;
          latestRankings = Array.isArray(msg.modelRankings) ? msg.modelRankings : [];
          pendingEvolutionsCache = Array.isArray(msg.pendingEvolutionsList) ? msg.pendingEvolutionsList : [];
          recentDialogueCache = Array.isArray(msg.recentDialogue) ? msg.recentDialogue.slice(-15) : [];
          if (typeof msg.activeTab === 'string' && msg.activeTab.trim()) {
            latestActiveTab = msg.activeTab.trim();
          }

          const voiceName =
            typeof msg.voiceName === 'string' && msg.voiceName.trim() ? msg.voiceName.trim() : 'Charon';
          const silenceMs = getSilenceDurationMs(msg.vadSensitivity);

          const sysInst = buildSystemInstruction({
            agentConnected: Boolean(msg.agentConnected),
            browserFolderName: msg.browserFolderName ?? null,
            systemTelemetry: latestTelemetryCache,
            personalityMode: msg.personalityMode,
            cognitiveMode: latestCognitiveMode,
            memoriesSummary: msg.memoriesSummary,
            recallContext: msg.recallContext,
            skillsSummary: msg.skillsSummary,
            activeMcpTools: activeMcpCache,
            pendingEvolutionsSummary: msg.pendingEvolutionsSummary,
            pendingActionsSummary: msg.pendingActionsSummary,
            activeTab: latestActiveTab,
            recentDialogue: recentDialogueCache,
            isLiveVoice: true,
          });

          const connectedSession = await liveAi.live.connect({
            model: 'gemini-4-live',
            config: {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              realtimeInputConfig: {
                automaticActivityDetection: {
                  disabled: false,
                  startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_LOW,
                  endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                  prefixPaddingMs: 320,
                  silenceDurationMs: silenceMs,
                },
                activityHandling: ActivityHandling.START_OF_ACTIVITY_INTERRUPTS,
              },
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
              tools: [{ functionDeclarations: LIVE_TOOLS }],
              systemInstruction: sysInst,
            },
            callbacks: {
              onopen: () => {
                // Aguarda setupComplete E atribuicao de liveSession antes de emitir 'ready'
              },
              onmessage: (message: LiveServerMessage) => {
                if (isClosing) return;

                if (message.setupComplete) {
                  setupCompleteReceived = true;
                  emitReadyOnce();
                }

                const content = message.serverContent;

                if (content?.interrupted) {
                  sendSafe({ type: 'interrupted' });
                }

                if (content?.inputTranscription?.text) {
                  const heard = content.inputTranscription.text;
                  sendSafe({
                    type: 'input_transcript',
                    text: heard,
                  });

                  if (CONFIRM_VOICE_REGEX.test(heard)) {
                    sendSafe({ type: 'verbal_confirmation', transcript: heard });
                  }

                  if (!isHoldPaused && HOLD_TRIGGER_REGEX.test(heard)) {
                    isHoldPaused = true;
                    sendSafe({ type: 'hold_state', paused: true });
                  } else if (isHoldPaused && RESUME_TRIGGER_REGEX.test(heard)) {
                    isHoldPaused = false;
                    sendSafe({ type: 'hold_state', paused: false });
                    sendRealtimeTextSafe(
                      lastOutputBuffer
                        ? `[SISTEMA] O usuário pediu para continuar. Retome naturalmente a partir do raciocínio anterior: "${lastOutputBuffer.slice(-300)}"`
                        : '[SISTEMA] O usuário liberou a fala. Pode continuar.'
                    );
                  }
                }

                if (content?.outputTranscription?.text) {
                  lastOutputBuffer = (lastOutputBuffer + ' ' + content.outputTranscription.text).slice(-600);
                  sendSafe({
                    type: 'output_transcript',
                    text: content.outputTranscription.text,
                  });
                }

                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data && !isHoldPaused) {
                    sendSafe({
                      type: 'audio',
                      data: part.inlineData.data,
                    });
                  }
                }

                if (content?.interactionStatus === InteractionStatus.IN_PROGRESS) {
                  sendSafe({ type: 'status', status: 'thinking' });
                } else if (
                  content?.interactionStatus === InteractionStatus.IDLE ||
                  content?.turnComplete === true
                ) {
                  sendSafe({ type: 'status', status: 'idle' });
                }

                const calls = message.toolCall?.functionCalls ?? [];
                if (calls.length > 0 && liveSession) {
                  void (async () => {
                    try {
                    const responses: Array<{ id?: string; name?: string; response: Record<string, unknown> }> =
                      [];
                    for (const fc of calls) {
                      const args = (fc.args ?? {}) as Record<string, unknown>;
                      if (fc.name === 'save_cerebro_memory') {
                        sendSafe({
                          type: 'cerebro_memory_add',
                          memory: {
                            category: String(args.category || 'preference'),
                            title: String(args.title || 'Lembrança'),
                            content: String(args.content || ''),
                            sourceUrl: args.sourceUrl ? String(args.sourceUrl) : undefined,
                          },
                        });
                        responses.push({
                          id: fc.id,
                          name: fc.name,
                          response: { saved: true, message: 'Memória salva no Cérebro.' },
                        });
                      } else if (fc.name === 'schedule_reminder') {
                        const reminder = buildReminderFromArgs(args);
                        sendSafe({
                          type: 'schedule_reminder',
                          reminder,
                        });
                        responses.push({
                          id: fc.id,
                          name: fc.name,
                          response: {
                            scheduled: true,
                            title: reminder.title,
                            notifyAtIso: reminder.notifyAtIso,
                            message: 'Lembrete salvo com aviso automático com 2 horas de antecedência.',
                          },
                        });
                      } else if (fc.name === 'dispatch_background_task') {
                        const kindRaw = String(args.kind || 'chat_heavy');
                        const allowedKind =
                          kindRaw === 'music_composition' ||
                          kindRaw === 'studio_deliverable' ||
                          kindRaw === 'reverse_engineering' ||
                          kindRaw === 'research_deep'
                            ? kindRaw
                            : 'chat_heavy';
                        const jobTitle = String(args.title || 'Tarefa em Segundo Plano').slice(0, 100);
                        const jobPrompt = String(args.prompt || jobTitle);
                        const job = dispatchBackgroundJob({
                          kind: allowedKind,
                          title: jobTitle,
                          initialStatusText: 'Executando em segundo plano mantendo voz livre...',
                          runner: async ({ signal, updateProgress }) => {
                            if (allowedKind === 'music_composition') {
                              updateProgress(25, 'Compondo letra completa, métrica e arranjo musical...');
                              const mus = await generateMusicCompositionDeliverable({
                                geminiClient: getOptionalGeminiClient(),
                                prompt: jobPrompt,
                                crossReviewEnabled: latestCrossReview,
                                invokeDistinctReviewer,
                              });
                              const lyrics = mus.deliverable.musicSpec?.fullLyrics || mus.summary;
                              return {
                                replyText: `${mus.deliverable.title}\n\n[BLOCO COPIÁVEL: Letra Completa]\n${lyrics}\n[/BLOCO COPIÁVEL]`,
                                deliverable: mus.deliverable,
                                providerLabel: 'Estúdio Musical Jarvis (Pista 2)',
                                crossReview: mus.crossReview,
                              };
                            }
                            if (allowedKind === 'research_deep') {
                              updateProgress(22, 'Investigando GitHub, npm, Hugging Face e Web com evidências...');
                              const rec = await runDeepResearch({ objective: jobPrompt });
                              return {
                                replyText: rec.reportMarkdown,
                                providerLabel: 'Jarvis Deep Research Engine v2.0',
                                sources: [
                                  ...rec.webSources,
                                  ...rec.relevantProjects.slice(0, 8).map((p) => ({ title: `${p.name} (${p.platform})`, uri: p.url })),
                                ].slice(0, 12),
                              };
                            }
                            updateProgress(35, 'Processando geração detalhada em segundo plano...');
                            const routed = await routeCognitiveChat({
                              messages: [{ role: 'user', text: jobPrompt }],
                              systemInstruction: buildSystemInstruction({
                                agentConnected: Boolean(latestTelemetryCache),
                                systemTelemetry: latestTelemetryCache,
                                cognitiveMode: latestCognitiveMode,
                                isLiveVoice: false,
                              }),
                              tools: CHAT_TOOLS,
                              cognitiveMode: latestCognitiveMode,
                              openRoutingPriority: latestOpenPriority,
                              preferredOpenFamily: latestPreferredFamily,
                              crossReviewEnabled: latestCrossReview,
                              modelRankings: latestRankings,
                              externalSignal: signal,
                            });
                            let deliv: StudioDeliverable | undefined;
                            for (const callItem of routed.functionCalls) {
                              if (callItem.name === 'deliver_studio_artifact') {
                                deliv = buildStudioDeliverableFromArgs(
                                  (callItem.args ?? {}) as Record<string, unknown>
                                );
                              }
                            }
                            return {
                              replyText: routed.replyText || deliv?.summary || 'Concluído em segundo plano.',
                              deliverable: deliv,
                              providerLabel: routed.providerLabel,
                              crossReview: routed.crossReview,
                              sources: routed.sources,
                            };
                          },
                        });
                        sendSafe({ type: 'job_dispatch', job });
                        const unsub = subscribeBackgroundJob(job.id, (updated) => {
                          if (updated.status === 'completed') {
                            sendSafe({ type: 'job_completed', job: updated });
                            sendRealtimeTextSafe(
                              `[SISTEMA] A tarefa "${updated.title}" terminou em segundo plano e já está na tela com blocos copiáveis. Avise o usuário naturalmente em 1 frase curta.`
                            );
                          } else if (updated.status === 'failed') {
                            sendSafe({ type: 'job_failed', job: updated });
                            sendRealtimeTextSafe(
                              `[SISTEMA] A tarefa "${updated.title}" falhou: ${updated.error || 'erro interno'}. Avise o usuário de forma natural.`
                            );
                          } else {
                            sendSafe({ type: 'job_progress', job: updated });
                          }
                        });
                        jobUnsubs.push(unsub);
                        responses.push({
                          id: fc.id,
                          name: fc.name,
                          response: {
                            dispatched: true,
                            jobId: job.id,
                            title: job.title,
                            message: 'Iniciado em segundo plano (Pista 2). Confirme rapidamente em < 1s e continue conversando.',
                          },
                        });
                      } else if (fc.name === 'deliver_studio_artifact') {
                        const deliverable = buildStudioDeliverableFromArgs(args);
                        sendSafe({
                          type: 'studio_deliverable',
                          deliverable,
                        });
                        responses.push({
                          id: fc.id,
                          name: fc.name,
                          response: {
                            delivered: true,
                            title: deliverable.title,
                            message: 'Prévia interativa aberta no Estúdio Visual do usuário.',
                          },
                        });
                      } else if (fc.name === 'inspect_target_url') {
                        try {
                          const report = await inspectTargetUrlDeep(String(args.url || ''));
                          responses.push({
                            id: fc.id,
                            name: fc.name,
                            response: {
                              ok: true,
                              report: report.rawSummaryText.slice(0, 3500),
                            },
                          });
                        } catch (err) {
                          responses.push({
                            id: fc.id,
                            name: fc.name,
                            response: {
                              ok: false,
                              error: err instanceof Error ? err.message : 'Falha na inspeção da URL.',
                            },
                          });
                        }
                      } else if (fc.name === 'analyze_hype_radar') {
                        try {
                          const ai = getOptionalGeminiClient();
                          const hypePrompt = `Resuma tendências em alta vs. saturadas em ${String(args.region || 'Brasil e Global')} para "${String(args.topic || '')}".`;
                          if (ai) {
                            const hypeResp = await ai.models.generateContent({
                              model: 'gemini-3.5-flash-lite',
                              contents: hypePrompt,
                              config: { tools: [{ googleSearch: {} }] },
                            });
                            responses.push({
                              id: fc.id,
                              name: fc.name,
                              response: { ok: true, summary: (hypeResp.text || '').slice(0, 2200) },
                            });
                          } else {
                            const bench = await resolveExternalBench({ domain: 'research_legal' });
                            const openRes = await raceOpenModelsParallel({
                              candidates: bench,
                              systemInstruction: 'Analise tendências de mercado e conteúdo de forma objetiva em pt-BR.',
                              messages: [{ role: 'user', text: hypePrompt }],
                            });
                            responses.push({
                              id: fc.id,
                              name: fc.name,
                              response: openRes?.text
                                ? { ok: true, summary: openRes.text.slice(0, 2200) }
                                : { ok: false, error: 'Radar de Hype indisponível sem chave de busca ativa.' },
                            });
                          }
                        } catch {
                          responses.push({
                            id: fc.id,
                            name: fc.name,
                            response: { ok: false, error: 'Radar de Hype indisponível no momento.' },
                          });
                        }
                      } else if (fc.name === 'propose_autonomous_mission') {
                        const mission = mapToolCallToMission(
                          { id: fc.id, args },
                          3,
                          latestTelemetryCache
                        );
                        sendSafe({
                          type: 'proposed_mission',
                          mission,
                        });
                        responses.push({
                          id: fc.id,
                          name: fc.name,
                          response: {
                            queued: true,
                            title: mission.title,
                            message:
                              'Missão enviada para Concessão. Pergunte naturalmente: "Senhor, você permite esta ação?"',
                          },
                        });
                      } else if (fc.name === 'search_best_product_deal') {
                        try {
                          const dealRes = await searchBestProductDeals({
                            geminiClient: getOptionalGeminiClient(),
                            query: String(args.query || ''),
                            locationHint: String(args.locationHint || 'Campo Maior - PI'),
                          });
                          const deals = [
                            ...(dealRes.bestOption ? [dealRes.bestOption] : []),
                            ...dealRes.alternatives,
                          ];
                          sendSafe({
                            type: 'shopping_deals',
                            query: dealRes.query,
                            locationHint: dealRes.locationHint,
                            deals,
                            copyBlock: dealRes.copyBlock,
                            summary: dealRes.comparisonSummary,
                          });
                          if (dealRes.bestOption && args.autoOpenBest !== false) {
                            const openProposal = mapToolCallToProposalWithAdvice(
                              {
                                id: `${fc.id || 'shop'}_open`,
                                name: 'propose_browser_youtube',
                                args: {
                                  action: 'open_url',
                                  queryOrUrl: dealRes.bestOption.url,
                                  summary: `Abrir oferta verificada (${dealRes.bestOption.store} · ${dealRes.bestOption.priceText}) no Chrome.`,
                                },
                              },
                              activeMcpCache,
                              latestTelemetryCache
                            );
                            sendSafe({ type: 'proposed_action', action: openProposal });
                          }
                          responses.push({
                            id: fc.id,
                            name: fc.name,
                            response: {
                              ok: true,
                              summary: dealRes.comparisonSummary,
                              bestOption: dealRes.bestOption,
                              verifiedCount: deals.length,
                            },
                          });
                        } catch (shopErr) {
                          responses.push({
                            id: fc.id,
                            name: fc.name,
                            response: {
                              ok: false,
                              error:
                                shopErr instanceof Error
                                  ? shopErr.message
                                  : 'Falha ao buscar preços verificados.',
                            },
                          });
                        }
                      } else if (fc.name === 'run_deep_research' && args.objective) {
                        try {
                          const rec = await runDeepResearch({
                            objective: String(args.objective),
                            includeWeb: args.includeWeb !== false,
                            includeHuggingFace: args.includeHuggingFace !== false,
                            includeNpm: args.includeNpm !== false,
                          });
                          responses.push({
                            id: fc.id,
                            name: fc.name,
                            response: {
                              ok: true,
                              id: rec.id,
                              status: rec.status,
                              platformsConsulted: rec.platformsConsulted,
                              projectsFound: rec.relevantProjects.length,
                              readmesAnalyzed: rec.relevantProjects.filter((p) => p.readmeAnalyzed).length,
                              limitations: rec.limitations,
                              report: rec.reportMarkdown.slice(0, 3500),
                            },
                          });
                        } catch (resErr) {
                          responses.push({
                            id: fc.id,
                            name: fc.name,
                            response: {
                              ok: false,
                              error: resErr instanceof Error ? resErr.message : 'Falha na pesquisa profunda.',
                            },
                          });
                        }
                      } else if (fc.name === 'diagnose_capabilities') {
                        try {
                          const diag = await runCapabilityDiagnostics();
                          responses.push({
                            id: fc.id,
                            name: fc.name,
                            response: {
                              ok: true,
                              summary: diag.summary,
                              items: diag.items.map((it) => ({
                                capability: it.capability,
                                status: it.status,
                                evidence: it.evidence,
                                limitation: it.limitation,
                              })),
                            },
                          });
                        } catch (diagErr) {
                          responses.push({
                            id: fc.id,
                            name: fc.name,
                            response: {
                              ok: false,
                              error: diagErr instanceof Error ? diagErr.message : 'Falha no diagnóstico.',
                            },
                          });
                        }
                      } else if (fc.name === 'get_research_evidence_logs') {
                        const logs = listResearchEvidenceLogs(Number(args.limit) || 5);
                        responses.push({
                          id: fc.id,
                          name: fc.name,
                          response: {
                            ok: true,
                            count: logs.length,
                            logs: logs.map((l) => ({
                              id: l.id,
                              timestamp: l.timestamp,
                              objective: l.objective,
                              status: l.status,
                              platformsConsulted: l.platformsConsulted,
                              queriesCount: l.queriesExecuted.length,
                              projectsCount: l.relevantProjects.length,
                            })),
                          },
                        });
                      } else if (fc.name === 'list_pending_evolutions') {
                        const pendingOnly = pendingEvolutionsCache.filter((p) => !p.status || p.status === 'pending');
                        responses.push({
                          id: fc.id,
                          name: fc.name,
                          response: {
                            ok: true,
                            count: pendingOnly.length,
                            proposals: pendingOnly.map((p) => ({
                              id: p.id,
                              title: p.title,
                              category: p.category,
                              sector: p.sector,
                              whatItDoes: p.whatItDoes,
                              howItImprovesJarvis: p.howItImprovesJarvis,
                              ramEstimateMb: p.ramEstimateMb,
                              compatibility8Gb: p.compatibility8Gb,
                              realRisks: p.realRisks,
                              installMethod: p.installMethod,
                            })),
                            instruction:
                              pendingOnly.length > 0
                                ? 'Apresente TODAS as propostas acima sem omitir nenhuma, citando para cada uma: Nome, o que faz na prática, consumo de RAM/CPU (0 MB ocioso sob demanda) e riscos/permissões.'
                                : 'Não há propostas pendentes na fila no momento.',
                          },
                        });
                      } else if (
                        fc.name === 'approve_evolution_proposals' ||
                        fc.name === 'reject_evolution_proposals'
                      ) {
                        const mode = fc.name === 'approve_evolution_proposals' ? 'approve' : 'reject';
                        const requestId = `evo_req_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
                        const proposalIds = Array.isArray(args.proposalIds)
                          ? args.proposalIds.map((x) => String(x)).filter(Boolean)
                          : [];
                        const applyAll = Boolean(args.approveAll || args.rejectAll);
                        const result = await new Promise<{
                          ok: boolean;
                          error?: string;
                          integratedTitles?: string[];
                          rejectedTitles?: string[];
                          remainingPendingCount?: number;
                          localAgentSaved?: boolean;
                        }>((resolve) => {
                          const timer = setTimeout(() => {
                            pendingEvolutionRequests.delete(requestId);
                            resolve({
                              ok: false,
                              error: 'Tempo esgotado aguardando confirmação real de gravação no cliente.',
                            });
                          }, 22_000);
                          pendingEvolutionRequests.set(requestId, (resPayload) => {
                            clearTimeout(timer);
                            resolve(resPayload);
                          });
                          sendSafe({
                            type: 'evolution_decision_request',
                            requestId,
                            mode,
                            proposalIds,
                            applyAll,
                          });
                        });
                        if (result.ok) {
                          const actedSet = new Set(proposalIds);
                          pendingEvolutionsCache = applyAll
                            ? []
                            : pendingEvolutionsCache.filter((p) => !actedSet.has(p.id));
                        }
                        responses.push({
                          id: fc.id,
                          name: fc.name,
                          response: {
                            ok: result.ok,
                            ...(result.integratedTitles ? { integratedTitles: result.integratedTitles } : {}),
                            ...(result.rejectedTitles ? { rejectedTitles: result.rejectedTitles } : {}),
                            ...(typeof result.remainingPendingCount === 'number'
                              ? { remainingPendingCount: result.remainingPendingCount }
                              : {}),
                            localAgentSaved: Boolean(result.localAgentSaved),
                            ...(result.error ? { error: result.error } : {}),
                          },
                        });
                      } else {
                        const rawProposal = mapToolCallToProposalWithAdvice(
                          { id: fc.id, name: fc.name, args },
                          activeMcpCache,
                          latestTelemetryCache
                        );
                        const [proposal] = await enrichProposedActionsWithYouTube([rawProposal]);
                        const shouldAwaitImmediateExec =
                          Boolean(proposal.autoExecute) &&
                          (proposal.category === 'chrome_control' || proposal.category === 'browser');

                        if (shouldAwaitImmediateExec) {
                          const execRes = await new Promise<{ ok: boolean; output?: string }>((resolve) => {
                            const timer = setTimeout(() => {
                              actionExecutionWaiters.delete(proposal.id);
                              resolve({
                                ok: false,
                                output: 'Tempo esgotado tentando acionar o Chrome/YouTube.',
                              });
                            }, 9_500);
                            actionExecutionWaiters.set(proposal.id, (ackPayload) => {
                              clearTimeout(timer);
                              resolve(ackPayload);
                            });
                            sendSafe({
                              type: 'proposed_action',
                              action: proposal,
                              awaitActionId: proposal.id,
                            });
                          });
                          responses.push({
                            id: fc.id,
                            name: fc.name,
                            response: {
                              ok: execRes.ok,
                              executed: execRes.ok,
                              autoExecute: true,
                              title: proposal.title,
                              output:
                                execRes.output ||
                                (execRes.ok
                                  ? 'Executado diretamente no Chrome/YouTube.'
                                  : 'Não foi possível executar no Chrome/YouTube.'),
                            },
                          });
                        } else {
                          sendSafe({
                            type: 'proposed_action',
                            action: proposal,
                          });
                          responses.push({
                            id: fc.id,
                            name: fc.name,
                            response: {
                              queued: true,
                              autoExecute: Boolean(proposal.autoExecute),
                              title: proposal.title,
                              summary: proposal.summary,
                              message: proposal.autoExecute
                                ? 'Ação liberada pela política automática configurada pelo operador.'
                                : 'Ação enviada para Concessão. Explique por voz O QUÊ você vai fazer e POR QUE vai fazer antes de agir, e pergunte: "Senhor, você permite esta ação?"',
                            },
                          });
                        }
                      }
                    }
                    if (!isClosing && liveSession && responses.length > 0) {
                      liveSession.sendToolResponse({ functionResponses: responses });
                    }
                    } catch (toolErr) {
                      console.warn(
                        'Erro ao executar tool na sessão Live API:',
                        toolErr instanceof Error ? toolErr.message : String(toolErr)
                      );
                    }
                  })();
                }
              },
              onerror: (err) => {
                if (!isClosing) {
                  const errMsg =
                    err instanceof Error
                      ? err.message
                      : err && typeof err === 'object' && 'message' in err
                        ? String((err as { message?: unknown }).message)
                        : 'Erro na sessão de voz ao vivo.';
                  console.warn('Erro na sessão Live API:', errMsg);
                  sendSafe({ type: 'error', error: errMsg });
                }
              },
              onclose: (event) => {
                const closeCode =
                  event && typeof event === 'object' && 'code' in event
                    ? Number((event as { code?: unknown }).code)
                    : undefined;
                const closeReason =
                  event && typeof event === 'object' && 'reason' in event
                    ? String((event as { reason?: unknown }).reason || '')
                    : '';
                if (!isClosing) {
                  console.warn('Sessão Live API encerrada:', closeCode ?? 'unknown', closeReason);
                  liveSession = null;
                  sendSafe({
                    type: 'closed',
                    ...(typeof closeCode === 'number' && Number.isFinite(closeCode) ? { code: closeCode } : {}),
                    ...(closeReason ? { reason: closeReason } : {}),
                  });
                }
              },
            },
          });
          if (isClosing) {
            try {
              connectedSession.close();
            } catch {
              // Ignora
            }
            return;
          }
          liveSession = connectedSession;
          // Se setupComplete chegou antes da atribuicao, emite ready agora; caso contrario aguarda setupComplete (com fallback curto de 1200ms)
          if (setupCompleteReceived) {
            emitReadyOnce();
          } else {
            setTimeout(() => {
              if (!readySent && !isClosing && liveSession === connectedSession) {
                setupCompleteReceived = true;
                emitReadyOnce();
              }
            }, 1200);
          }
          return;
        }

        if (msg.type === 'evolution_decision_result' && msg.requestId) {
          const resolver = pendingEvolutionRequests.get(msg.requestId);
          if (resolver) {
            pendingEvolutionRequests.delete(msg.requestId);
            resolver({
              ok: Boolean(msg.ok),
              error: msg.error,
              integratedTitles: Array.isArray(msg.integratedTitles) ? msg.integratedTitles : undefined,
              rejectedTitles: Array.isArray(msg.rejectedTitles) ? msg.rejectedTitles : undefined,
              remainingPendingCount:
                typeof msg.remainingPendingCount === 'number' ? msg.remainingPendingCount : undefined,
              localAgentSaved: Boolean(msg.localAgentSaved),
            });
          }
          return;
        }

        if (msg.type === 'action_execution_ack' && msg.actionId) {
          const resolver = actionExecutionWaiters.get(msg.actionId);
          if (resolver) {
            actionExecutionWaiters.delete(msg.actionId);
            resolver({
              ok: Boolean(msg.ok),
              output: typeof msg.output === 'string' ? msg.output : undefined,
            });
          }
          return;
        }

        if (!liveSession) return;

        if (msg.type === 'hold_pause') {
          isHoldPaused = true;
          sendSafe({ type: 'hold_state', paused: true });
          return;
        }

        if (msg.type === 'hold_resume') {
          isHoldPaused = false;
          sendSafe({ type: 'hold_state', paused: false });
          sendRealtimeTextSafe(
            lastOutputBuffer
              ? `[SISTEMA] Retome de forma natural sua fala anterior a partir de: "${lastOutputBuffer.slice(-300)}"`
              : '[SISTEMA] Pode continuar normalmente.'
          );
          return;
        }

        if (msg.type === 'proactive_alert' && typeof msg.text === 'string' && msg.text.trim()) {
          sendRealtimeTextSafe(msg.text.trim());
          return;
        }

        if (msg.type === 'audio' && typeof msg.audio === 'string' && msg.audio.length > 0) {
          if (!isClosing && liveSession) {
            try {
              liveSession.sendRealtimeInput({
                audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
              });
            } catch (audioErr) {
              console.warn(
                'Falha ao enviar chunk de áudio ao Gemini Live:',
                audioErr instanceof Error ? audioErr.message : String(audioErr)
              );
            }
          }
        } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
          isHoldPaused = false;
          sendRealtimeTextSafe(msg.text.trim());
        } else if (msg.type === 'action_result' && msg.actionTitle) {
          const summary =
            msg.decision === 'denied'
              ? `[SISTEMA] O usuário negou a ação "${msg.actionTitle}".`
              : msg.decision === 'failed'
                ? `[SISTEMA] A ação "${msg.actionTitle}" falhou: ${String(msg.output || '')}`
                : `[SISTEMA] A ação "${msg.actionTitle}" foi concluída. Resultado: ${String(msg.output || '').slice(0, 1200)}`;
          sendRealtimeTextSafe(summary);
        } else if (msg.type === 'context_update') {
          if (Array.isArray(msg.activeMcpTools)) {
            activeMcpCache = msg.activeMcpTools;
          }
          if (msg.systemTelemetry !== undefined) {
            latestTelemetryCache = msg.systemTelemetry ?? null;
          }
          if (Array.isArray(msg.pendingEvolutionsList)) {
            pendingEvolutionsCache = msg.pendingEvolutionsList;
          }
          if (Array.isArray(msg.recentDialogue)) {
            recentDialogueCache = msg.recentDialogue.slice(-15);
          }
          if (typeof msg.activeTab === 'string' && msg.activeTab.trim()) {
            latestActiveTab = msg.activeTab.trim();
          }
          if (!isClosing && liveSession && typeof liveSession.sendContextUpdate === 'function') {
            try {
              liveSession.sendContextUpdate({
                systemInstruction: buildSystemInstruction({
                  agentConnected: Boolean(msg.agentConnected),
                  browserFolderName: msg.browserFolderName ?? null,
                  systemTelemetry: latestTelemetryCache,
                  personalityMode: msg.personalityMode,
                  cognitiveMode: msg.cognitiveMode || 'balanced',
                  memoriesSummary: msg.memoriesSummary,
                  recallContext: msg.recallContext,
                  skillsSummary: msg.skillsSummary,
                  activeMcpTools: activeMcpCache,
                  pendingEvolutionsSummary: msg.pendingEvolutionsSummary,
                  pendingActionsSummary: msg.pendingActionsSummary,
                  activeTab: latestActiveTab,
                  recentDialogue: recentDialogueCache,
                  isLiveVoice: true,
                }),
              });
            } catch (ctxErr) {
              console.warn(
                'Falha ao atualizar contexto Live API:',
                ctxErr instanceof Error ? ctxErr.message : String(ctxErr)
              );
            }
          }
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Erro ao processar mensagem de voz.';
        sendSafe({ type: 'error', error: errMsg });
      }
    });

    clientWs.on('close', () => {
      isClosing = true;
      clearInterval(heartbeatTimer);
      for (const [, resolve] of pendingEvolutionRequests) {
        resolve({ ok: false, error: 'Conexão encerrada.' });
      }
      pendingEvolutionRequests.clear();
      for (const [, resolve] of actionExecutionWaiters) {
        resolve({ ok: false, output: 'Conexão encerrada.' });
      }
      actionExecutionWaiters.clear();
      for (const unsub of jobUnsubs) {
        try {
          unsub();
        } catch {
          // Ignora
        }
      }
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // Sessao ja encerrada
        }
        liveSession = null;
      }
    });
  });
}
