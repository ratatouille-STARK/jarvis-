import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
} from 'react';
import { computeShouldAutoExecute, STORAGE_KEYS } from '../lib/appHelpers';
import { retrieveRelevantRecall } from '../lib/cerebroStore';
import {
  computeRmsLevel,
  createMicCapture,
  float32ToPcm16Base64,
  pcm16Base64ToFloat32,
  type MicCaptureHandle,
} from '../lib/liveAudioClient';
import { isBrowserSpeechWakeSupported, startLocalWakeListener, type LocalWakeHandle } from '../lib/localWakeListener';
import type {
  AutonomousMission,
  BackgroundJob,
  CerebroMemory,
  ChatMessage,
  ConversationEpisode,
  CopyableBlock,
  EvolutionProposal,
  LiveVoiceState,
  PermissionPolicy,
  ProposedAction,
  ShoppingDealOption,
  StudioDeliverable,
  ValidatedSkill,
  VoiceListenPolicy,
} from '../types/jarvis';

interface UseLiveVoiceSessionParams {
  agentConnected: boolean;
  wakeListenerActive?: boolean;
  defaultMissionCycles: number;
  messages: ChatMessage[];
  memories: CerebroMemory[];
  episodes: ConversationEpisode[];
  skills: ValidatedSkill[];
  evolutionProposals: EvolutionProposal[];
  wsRef: MutableRefObject<WebSocket | null>;
  pendingHashWakeRef: MutableRefObject<boolean>;
  latestContextRef: MutableRefObject<Record<string, unknown> & {
    memoriesSummary: string;
    skillsSummary: string;
    pendingEvolutionsSummary: string;
  }>;
  policyRef: MutableRefObject<PermissionPolicy>;
  lastActivityAtRef: MutableRefObject<number>;
  handleApproveActionRef: MutableRefObject<
    (action: ProposedAction) => Promise<{ ok: boolean; output: string }>
  >;
  executeEvolutionDecisionRef: MutableRefObject<
    (decision: { mode: 'approve' | 'reject'; proposalIds: string[]; applyAll: boolean }) => Promise<{
      ok: boolean;
      error?: string;
      integratedTitles?: string[];
      rejectedTitles?: string[];
      remainingPendingCount?: number;
      localAgentSaved?: boolean;
    }>
  >;
  handleVoiceOrTextConfirmationRef: MutableRefObject<() => Promise<boolean>>;
  handleAddMemoryRef: MutableRefObject<(inputMem: {
    category: CerebroMemory['category'];
    title: string;
    content: string;
    aliases?: string;
    sourceUrl?: string;
    workspaceId?: string;
  }) => Promise<CerebroMemory | void>>;
  persistReminderRecord: (inputRem: {
    title: string;
    details?: string;
    targetTimeIso: string;
    notifyAtIso?: string;
  }) => Promise<unknown>;
  setUiNotice: Dispatch<SetStateAction<string | null>>;
  setMessages: Dispatch<SetStateAction<ChatMessage[]>>;
  setBackgroundJobs: Dispatch<SetStateAction<BackgroundJob[]>>;
  setActiveStudioDeliverable: Dispatch<SetStateAction<StudioDeliverable | null>>;
  setLeftDrawerOpen: Dispatch<SetStateAction<boolean>>;
  setRightDrawerOpen: Dispatch<SetStateAction<boolean>>;
  setProposedActions: Dispatch<SetStateAction<ProposedAction[]>>;
  setMissions: Dispatch<SetStateAction<AutonomousMission[]>>;
  setLiveScreenMonitor: Dispatch<SetStateAction<boolean>>;
}

export function useLiveVoiceSession({
  agentConnected,
  wakeListenerActive,
  defaultMissionCycles,
  messages,
  memories,
  episodes,
  skills,
  evolutionProposals,
  wsRef,
  pendingHashWakeRef,
  latestContextRef,
  policyRef,
  lastActivityAtRef,
  handleApproveActionRef,
  executeEvolutionDecisionRef,
  handleVoiceOrTextConfirmationRef,
  handleAddMemoryRef,
  persistReminderRecord,
  setUiNotice,
  setMessages,
  setBackgroundJobs,
  setActiveStudioDeliverable,
  setLeftDrawerOpen,
  setRightDrawerOpen,
  setProposedActions,
  setMissions,
  setLiveScreenMonitor,
}: UseLiveVoiceSessionParams) {
  const [voiceListenPolicy, setVoiceListenPolicy] = useState<VoiceListenPolicy>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEYS.voicePolicy);
      if (saved === 'wake_standby' || saved === 'always_connected' || saved === 'manual') {
        return saved;
      }
    } catch {
      // Ignora
    }
    return 'wake_standby';
  });

  const [voiceState, setVoiceState] = useState<LiveVoiceState>('disconnected');
  const [isHoldPaused, setIsHoldPaused] = useState(false);
  const [needsMicGesture, setNeedsMicGesture] = useState(false);
  const [liveInputSubtitle, setLiveInputSubtitle] = useState('');
  const [liveOutputSubtitle, setLiveOutputSubtitle] = useState('');

  const inputLevelRef = useRef(0);
  const outputLevelRef = useRef(0);
  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const micCaptureRef = useRef<MicCaptureHandle | null>(null);
  const wakeListenerRef = useRef<LocalWakeHandle | null>(null);
  const voiceGestureArmCleanupRef = useRef<(() => void) | null>(null);
  const nextStartTimeRef = useRef(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const isHoldPausedRef = useRef(false);
  const manualVoiceStopRef = useRef(false);
  const lastLiveActivityRef = useRef(Date.now());
  const voiceStateRef = useRef<LiveVoiceState>('disconnected');
  const voiceListenPolicyRef = useRef<VoiceListenPolicy>(voiceListenPolicy);
  const announcedEvolutionIdsRef = useRef<Set<string>>(new Set());
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const nextReconnectAllowedAtRef = useRef(0);
  const startInFlightRef = useRef(false);
  const intentionalStopReasonRef = useRef<'manual' | 'idle_standby' | 'config_error' | null>(null);
  const webLockReleaseRef = useRef<(() => void) | null>(null);
  const webLockAcquireActiveRef = useRef(false);
  const bargeInFramesRef = useRef(0);
  const bargeInIgnoreAudioUntilRef = useRef(0);

  useEffect(() => {
    voiceStateRef.current = voiceState;
  }, [voiceState]);

  useEffect(() => {
    voiceListenPolicyRef.current = voiceListenPolicy;
    try {
      localStorage.setItem(STORAGE_KEYS.voicePolicy, voiceListenPolicy);
    } catch {
      // Ignora
    }
  }, [voiceListenPolicy]);

  // Mantém um Web Lock exclusivo ativo durante Voz ao Vivo ou escuta contínua para impedir o navegador de suspender/congelar a aba em segundo plano
  useEffect(() => {
    const shouldHoldLock = voiceState !== 'disconnected' || voiceListenPolicy !== 'manual';
    if (shouldHoldLock) {
      if (
        !webLockReleaseRef.current &&
        !webLockAcquireActiveRef.current &&
        typeof navigator !== 'undefined' &&
        navigator.locks?.request
      ) {
        webLockAcquireActiveRef.current = true;
        void navigator.locks
          .request('jarvis-live-keepalive', { mode: 'exclusive' }, () => {
            return new Promise<void>((resolve) => {
              webLockReleaseRef.current = resolve;
              webLockAcquireActiveRef.current = false;
            });
          })
          .catch(() => {
            webLockAcquireActiveRef.current = false;
          });
      }
    } else if (webLockReleaseRef.current) {
      webLockReleaseRef.current();
      webLockReleaseRef.current = null;
    }
  }, [voiceState, voiceListenPolicy]);

  // Keep-alive leve para garantir que AudioContexts não fiquem suspensos quando o Jarvis abre outras abas (ex: YouTube)
  useEffect(() => {
    if (voiceState === 'disconnected' || voiceState === 'standby_wake') return;
    const keepAliveTimer = setInterval(() => {
      if (inputAudioCtxRef.current && inputAudioCtxRef.current.state === 'suspended') {
        void inputAudioCtxRef.current.resume().catch(() => {});
      }
      if (outputAudioCtxRef.current && outputAudioCtxRef.current.state === 'suspended') {
        void outputAudioCtxRef.current.resume().catch(() => {});
      }
    }, 3500);
    return () => clearInterval(keepAliveTimer);
  }, [voiceState]);

  const stopPlaybackQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // Fonte ja encerrada
      }
    }
    activeSourcesRef.current.clear();
    const outCtx = outputAudioCtxRef.current;
    nextStartTimeRef.current = outCtx ? outCtx.currentTime : 0;
    outputLevelRef.current = 0;
  }, []);

  const triggerLocalBargeIn = useCallback(() => {
    bargeInFramesRef.current = 0;
    bargeInIgnoreAudioUntilRef.current = Date.now() + 450;
    stopPlaybackQueue();
    const nextVisual = isHoldPausedRef.current ? 'paused' : 'listening';
    voiceStateRef.current = nextVisual;
    setVoiceState(nextVisual);
  }, [stopPlaybackQueue]);

  const stopLocalWakeStandby = useCallback(() => {
    if (wakeListenerRef.current) {
      wakeListenerRef.current.stop();
      wakeListenerRef.current = null;
    }
    if (voiceGestureArmCleanupRef.current) {
      voiceGestureArmCleanupRef.current();
      voiceGestureArmCleanupRef.current = null;
    }
  }, []);

  const stopLiveAudioResourcesOnly = useCallback(() => {
    stopPlaybackQueue();
    bargeInFramesRef.current = 0;
    bargeInIgnoreAudioUntilRef.current = 0;
    if (micCaptureRef.current) {
      micCaptureRef.current.stop();
      micCaptureRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (inputAudioCtxRef.current) {
      inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }
    if (outputAudioCtxRef.current) {
      outputAudioCtxRef.current.close().catch(() => {});
      outputAudioCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // WS ja fechado
      }
      wsRef.current = null;
    }
    inputLevelRef.current = 0;
    outputLevelRef.current = 0;
    isHoldPausedRef.current = false;
    setIsHoldPaused(false);
  }, [stopPlaybackQueue, wsRef]);

  const stopLiveVoice = useCallback(
    (manual = false, reason?: 'manual' | 'idle_standby' | 'config_error') => {
      manualVoiceStopRef.current = manual;
      intentionalStopReasonRef.current = manual ? 'manual' : reason || 'idle_standby';
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (manual) {
        reconnectAttemptsRef.current = 0;
        nextReconnectAllowedAtRef.current = 0;
      }
      stopLocalWakeStandby();
      stopLiveAudioResourcesOnly();
      voiceStateRef.current = 'disconnected';
      setVoiceState('disconnected');
    },
    [stopLiveAudioResourcesOnly, stopLocalWakeStandby]
  );

  useEffect(() => {
    return () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (webLockReleaseRef.current) {
        webLockReleaseRef.current();
        webLockReleaseRef.current = null;
      }
      stopLocalWakeStandby();
      stopLiveAudioResourcesOnly();
    };
  }, [stopLocalWakeStandby, stopLiveAudioResourcesOnly]);

  const schedulePcmPlayback = useCallback((base64Pcm: string) => {
    if (isHoldPausedRef.current) return;
    if (Date.now() < bargeInIgnoreAudioUntilRef.current) return;
    const ctx = outputAudioCtxRef.current;
    if (!ctx) return;

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const floatSamples = pcm16Base64ToFloat32(base64Pcm);
    if (floatSamples.length === 0) return;

    outputLevelRef.current = Math.max(outputLevelRef.current * 0.4, computeRmsLevel(floatSamples));
    voiceStateRef.current = 'speaking';
    setVoiceState('speaking');

    const buffer = ctx.createBuffer(1, floatSamples.length, 24000);
    buffer.getChannelData(0).set(floatSamples);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const now = ctx.currentTime;
    const startAt = Math.max(now + 0.015, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + buffer.duration;

    activeSourcesRef.current.add(source);
    source.onended = () => {
      activeSourcesRef.current.delete(source);
      if (activeSourcesRef.current.size === 0) {
        outputLevelRef.current = 0;
        if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
          const nextState = isHoldPausedRef.current ? 'paused' : 'listening';
          voiceStateRef.current = nextState;
          setVoiceState(nextState);
        }
      }
    };
  }, [wsRef]);

  const toggleHoldPause = useCallback(() => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    if (isHoldPausedRef.current) {
      isHoldPausedRef.current = false;
      setIsHoldPaused(false);
      voiceStateRef.current = 'listening';
      setVoiceState('listening');
      wsRef.current.send(JSON.stringify({ type: 'hold_resume' }));
    } else {
      isHoldPausedRef.current = true;
      setIsHoldPaused(true);
      stopPlaybackQueue();
      voiceStateRef.current = 'paused';
      setVoiceState('paused');
      wsRef.current.send(JSON.stringify({ type: 'hold_pause' }));
    }
  }, [stopPlaybackQueue, wsRef]);

  const startLiveVoice = useCallback(
    async (initialWakeTrailingText?: string, isAutoReconnect = false) => {
      if (wsRef.current || startInFlightRef.current) {
        return;
      }

      startInFlightRef.current = true;
      manualVoiceStopRef.current = false;
      intentionalStopReasonRef.current = null;
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      stopLocalWakeStandby();
      setNeedsMicGesture(false);
      if (!isAutoReconnect) {
        setUiNotice(null);
        setLiveInputSubtitle('');
        setLiveOutputSubtitle('');
      }
      voiceStateRef.current = 'connecting';
      setVoiceState('connecting');
      lastLiveActivityRef.current = Date.now();

      const scheduleBackgroundReconnect = () => {
        if (manualVoiceStopRef.current || intentionalStopReasonRef.current !== null) {
          stopLiveAudioResourcesOnly();
          voiceStateRef.current = 'disconnected';
          setVoiceState('disconnected');
          return;
        }
        const attempt = Math.min(reconnectAttemptsRef.current, 4);
        const backoffMs = Math.min(2000, Math.round(500 * Math.pow(1.45, attempt)));
        reconnectAttemptsRef.current += 1;
        nextReconnectAllowedAtRef.current = Date.now() + backoffMs;

        stopLiveAudioResourcesOnly();
        voiceStateRef.current = 'connecting';
        setVoiceState('connecting');

        if (!navigator.onLine) {
          return;
        }
        if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = setTimeout(() => {
          reconnectTimerRef.current = null;
          if (!manualVoiceStopRef.current && intentionalStopReasonRef.current === null && !wsRef.current) {
            void startLiveVoice(undefined, true);
          }
        }, backoffMs);
      };

      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        mediaStreamRef.current = stream;

        const inputCtx = new AudioContext({ sampleRate: 16000 });
        const outputCtx = new AudioContext({ sampleRate: 24000 });
        await inputCtx.resume();
        await outputCtx.resume();
        inputAudioCtxRef.current = inputCtx;
        outputAudioCtxRef.current = outputCtx;

        const lastTopic =
          messages
            .filter((m) => m.id !== 'msg_welcome')
            .slice(-3)
            .map((m) => m.text)
            .join(' ') || 'contexto geral';
        const recall = await retrieveRelevantRecall(lastTopic, memories, episodes, skills);

        const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const ws = new WebSocket(`${proto}//${window.location.host}/live`);
        wsRef.current = ws;

        let pendingUserTranscript = '';
        let pendingModelTranscript = '';

        const flushTranscripts = () => {
          if (pendingUserTranscript.trim()) {
            const txt = pendingUserTranscript.trim();
            pendingUserTranscript = '';
            setMessages((prev) => [
              ...prev,
              {
                id: `msg_${Date.now()}_lu`,
                role: 'user',
                text: txt,
                timestamp: new Date().toISOString(),
                isLiveTranscript: true,
              },
            ]);
          }
          if (pendingModelTranscript.trim()) {
            const txt = pendingModelTranscript.trim();
            pendingModelTranscript = '';
            setMessages((prev) => [
              ...prev,
              {
                id: `msg_${Date.now()}_lm`,
                role: 'model',
                text: txt,
                timestamp: new Date().toISOString(),
                isLiveTranscript: true,
              },
            ]);
          }
        };

        ws.onopen = () => {
          const ctx = latestContextRef.current as Record<string, unknown>;
          const ctxDialogue = Array.isArray(ctx.recentDialogue)
            ? (ctx.recentDialogue as Array<{ role: 'user' | 'model'; text: string }>)
            : null;
          const recentDialogue =
            ctxDialogue && ctxDialogue.length > 0
              ? ctxDialogue.slice(-15)
              : messages
                  .filter((m) => m.id !== 'msg_welcome' && typeof m.text === 'string' && m.text.trim().length > 0)
                  .slice(-15)
                  .map((m) => ({ role: m.role, text: m.text }));
          const ctxPendingEvos = Array.isArray(ctx.pendingEvolutionsList)
            ? (ctx.pendingEvolutionsList as Array<Record<string, unknown>>)
            : null;
          const pendingEvolutionsList =
            ctxPendingEvos !== null
              ? ctxPendingEvos
              : evolutionProposals
                  .filter((e) => e.status === 'pending')
                  .map((e) => ({
                    id: e.id,
                    title: e.title,
                    sector: e.sector,
                    category: e.category,
                    repoFullName: e.repoFullName,
                    whatItDoes: e.whatItDoes,
                    howItImprovesJarvis: e.howItImprovesJarvis,
                    ramEstimateMb: e.ramEstimateMb,
                    compatibility8Gb: e.compatibility8Gb,
                    realRisks: e.realRisks,
                    installMethod: e.installMethod,
                    status: e.status,
                  }));
          ws.send(
            JSON.stringify({
              type: 'init',
              ...latestContextRef.current,
              memoriesSummary: recall.memoriesSummary || latestContextRef.current.memoriesSummary,
              recallContext: recall.recallContext,
              skillsSummary: recall.skillsSummary || latestContextRef.current.skillsSummary,
              recentDialogue,
              pendingEvolutionsList,
            })
          );
        };

        ws.onmessage = async (event) => {
          const msg = JSON.parse(event.data as string) as {
            type?: string;
            data?: string;
            text?: string;
            status?: string;
            paused?: boolean;
            error?: string;
            transcript?: string;
            action?: ProposedAction;
            awaitActionId?: string;
            requestId?: string;
            mode?: 'approve' | 'reject';
            proposalIds?: string[];
            applyAll?: boolean;
            mission?: AutonomousMission;
            deliverable?: StudioDeliverable;
            job?: BackgroundJob;
            deals?: ShoppingDealOption[];
            copyBlocks?: CopyableBlock[];
            sources?: Array<{ title: string; uri: string }>;
            bestDealUrl?: string;
            reminder?: {
              title: string;
              details?: string;
              targetTimeIso: string;
              notifyAtIso?: string;
            };
            memory?: {
              category: CerebroMemory['category'];
              title: string;
              content: string;
              sourceUrl?: string;
            };
          };

          if (msg.type === 'ready') {
            reconnectAttemptsRef.current = 0;
            nextReconnectAllowedAtRef.current = 0;
            bargeInFramesRef.current = 0;
            bargeInIgnoreAudioUntilRef.current = 0;
            lastLiveActivityRef.current = Date.now();
            lastActivityAtRef.current = Date.now();
            voiceStateRef.current = 'listening';
            setVoiceState('listening');
            micCaptureRef.current = await createMicCapture(inputCtx, stream, (channel) => {
              if (ws.readyState !== WebSocket.OPEN) return;
              const rms = computeRmsLevel(channel);
              inputLevelRef.current = rms;
              if (rms > 0.025) {
                lastLiveActivityRef.current = Date.now();
                lastActivityAtRef.current = Date.now();
              }

              // Barge-In em tempo real (<100ms): se o operador começar a falar enquanto o Jarvis fala,
              // interrompe a fila de áudio local imediatamente antes mesmo da resposta de interrupção do servidor.
              if (
                !isHoldPausedRef.current &&
                (voiceStateRef.current === 'speaking' || activeSourcesRef.current.size > 0)
              ) {
                if (rms >= 0.30) {
                  triggerLocalBargeIn();
                } else if (rms >= 0.20) {
                  bargeInFramesRef.current += 1;
                  if (bargeInFramesRef.current >= 2) {
                    triggerLocalBargeIn();
                  }
                } else if (rms < 0.14) {
                  bargeInFramesRef.current = 0;
                }
              } else {
                bargeInFramesRef.current = 0;
              }

              const base64 = float32ToPcm16Base64(channel);
              ws.send(JSON.stringify({ type: 'audio', audio: base64 }));
            });
            if (initialWakeTrailingText && initialWakeTrailingText.trim().length > 1) {
              ws.send(JSON.stringify({ type: 'text', text: initialWakeTrailingText.trim() }));
            } else if (!isAutoReconnect) {
              const pendingEvos = evolutionProposals.filter((e) => e.status === 'pending');
              const unannounced = pendingEvos.filter((e) => !announcedEvolutionIdsRef.current.has(e.id));
              if (unannounced.length > 0) {
                unannounced.forEach((e) => announcedEvolutionIdsRef.current.add(e.id));
                const sectors = Array.from(new Set(unannounced.map((e) => e.sector || e.category))).slice(0, 3);
                ws.send(
                  JSON.stringify({
                    type: 'proactive_alert',
                    text: `[SISTEMA EVOLUTION] Há ${unannounced.length} nova(s) proposta(s) de melhoria pendente(s) (${sectors.join(', ')}). Pergunte educadamente em 1 frase curta se o senhor deseja que você apresente agora.`,
                  })
                );
              }
            }
            return;
          }

          if (msg.type === 'hold_state') {
            const paused = Boolean(msg.paused);
            isHoldPausedRef.current = paused;
            setIsHoldPaused(paused);
            lastLiveActivityRef.current = Date.now();
            if (paused) {
              stopPlaybackQueue();
              voiceStateRef.current = 'paused';
              setVoiceState('paused');
            } else {
              voiceStateRef.current = 'listening';
              setVoiceState('listening');
            }
            return;
          }

          if (msg.type === 'audio' && msg.data) {
            lastLiveActivityRef.current = Date.now();
            schedulePcmPlayback(msg.data);
            return;
          }

          if (msg.type === 'interrupted') {
            lastLiveActivityRef.current = Date.now();
            bargeInIgnoreAudioUntilRef.current = 0;
            bargeInFramesRef.current = 0;
            stopPlaybackQueue();
            const nextState = isHoldPausedRef.current ? 'paused' : 'listening';
            voiceStateRef.current = nextState;
            setVoiceState(nextState);
            return;
          }

          if (msg.type === 'verbal_confirmation') {
            void handleVoiceOrTextConfirmationRef.current();
            return;
          }

          if (msg.type === 'input_transcript' && msg.text) {
            lastLiveActivityRef.current = Date.now();
            lastActivityAtRef.current = Date.now();
            bargeInIgnoreAudioUntilRef.current = 0;
            pendingUserTranscript += msg.text;
            setLiveInputSubtitle(pendingUserTranscript);
            if (/(fecha\s+os\s+olhos|fechar\s+os\s+olhos|parar\s+monitor)/i.test(pendingUserTranscript)) {
              setLiveScreenMonitor(false);
            }
            if (/\bmodo\s+espera\b|\bpode\s+descansar\b/i.test(pendingUserTranscript)) {
              setTimeout(() => {
                if (voiceListenPolicyRef.current === 'wake_standby') {
                  stopLiveVoice(false, 'idle_standby');
                }
              }, 1200);
            }
            return;
          }

          if (msg.type === 'output_transcript' && msg.text) {
            lastLiveActivityRef.current = Date.now();
            pendingModelTranscript += msg.text;
            setLiveOutputSubtitle(pendingModelTranscript);
            return;
          }

          if (msg.type === 'status') {
            lastLiveActivityRef.current = Date.now();
            if (msg.status === 'thinking') {
              bargeInIgnoreAudioUntilRef.current = 0;
              if (!isHoldPausedRef.current) {
                voiceStateRef.current = 'thinking';
                setVoiceState('thinking');
              }
            } else if (msg.status === 'idle') {
              flushTranscripts();
              if (activeSourcesRef.current.size === 0) {
                const nextState = isHoldPausedRef.current ? 'paused' : 'listening';
                voiceStateRef.current = nextState;
                setVoiceState(nextState);
              }
            }
            return;
          }

          if (msg.type === 'job_dispatch' && msg.job) {
            const dispatched = msg.job;
            setBackgroundJobs((prev) => [dispatched, ...prev.filter((j) => j.id !== dispatched.id)].slice(0, 12));
            return;
          }

          if (msg.type === 'job_progress' && msg.job) {
            const updated = msg.job;
            setBackgroundJobs((prev) =>
              prev.some((j) => j.id === updated.id)
                ? prev.map((j) => (j.id === updated.id ? updated : j))
                : [updated, ...prev]
            );
            return;
          }

          if (msg.type === 'job_completed' && msg.job) {
            const done = msg.job;
            setBackgroundJobs((prev) => prev.map((j) => (j.id === done.id ? done : j)));
            if (done.deliverable) {
              setActiveStudioDeliverable(done.deliverable);
            }
            setMessages((prev) => [
              ...prev,
              {
                id: `msg_${Date.now()}_job`,
                role: 'model',
                text: done.resultReply || `Tarefa "${done.title}" concluída.`,
                timestamp: new Date().toISOString(),
                providerLabel: done.providerLabel || 'Pista 2 · Jarvis',
                studioDeliverable: done.deliverable,
                crossReview: done.crossReview,
                sources: done.sources,
                copyBlocks: done.copyBlocks,
                jobId: done.id,
              },
            ]);
            setLeftDrawerOpen(true);
            setUiNotice(`Pronto: "${done.title}" foi entregue em segundo plano.`);
            return;
          }

          if (msg.type === 'job_failed' && msg.job) {
            const failed = msg.job;
            setBackgroundJobs((prev) => prev.map((j) => (j.id === failed.id ? failed : j)));
            setUiNotice(`Falha em "${failed.title}": ${failed.error || 'erro inesperado'}`);
            return;
          }

          if (msg.type === 'studio_deliverable' && msg.deliverable) {
            const deliv = msg.deliverable;
            setActiveStudioDeliverable(deliv);
            setMessages((prev) => [
              ...prev,
              {
                id: `msg_${Date.now()}_stu`,
                role: 'model',
                text: `Prévia pronta no Estúdio Visual: "${deliv.title}". ${deliv.summary}`,
                timestamp: new Date().toISOString(),
                studioDeliverable: deliv,
              },
            ]);
            return;
          }

          if (msg.type === 'schedule_reminder' && msg.reminder) {
            await persistReminderRecord(msg.reminder);
            return;
          }

          if (msg.type === 'shopping_deals' && Array.isArray(msg.deals)) {
            setMessages((prev) => [
              ...prev,
              {
                id: `msg_${Date.now()}_shop`,
                role: 'model',
                text: `Encontrei ${msg.deals!.length} oferta(s) verificada(s) em tempo real para Campo Maior - PI.`,
                timestamp: new Date().toISOString(),
                providerLabel: 'Motor de Compras Verificado',
                shoppingDeals: msg.deals,
                copyBlocks: msg.copyBlocks,
                sources: msg.sources,
              },
            ]);
            return;
          }

          if (msg.type === 'evolution_decision_request' && msg.requestId) {
            void executeEvolutionDecisionRef
              .current({
                mode: msg.mode === 'reject' ? 'reject' : 'approve',
                proposalIds: Array.isArray(msg.proposalIds) ? msg.proposalIds : [],
                applyAll: Boolean(msg.applyAll),
              })
              .then((res) => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(
                    JSON.stringify({
                      type: 'evolution_decision_result',
                      requestId: msg.requestId,
                      ...res,
                    })
                  );
                }
              })
              .catch((err) => {
                if (ws.readyState === WebSocket.OPEN) {
                  ws.send(
                    JSON.stringify({
                      type: 'evolution_decision_result',
                      requestId: msg.requestId,
                      ok: false,
                      error: err instanceof Error ? err.message : 'Falha ao persistir decisão de evolução.',
                    })
                  );
                }
              });
            return;
          }

          if (msg.type === 'proposed_action' && msg.action) {
            const action: ProposedAction = {
              ...msg.action,
              autoExecute: computeShouldAutoExecute(msg.action, policyRef.current),
            };
            setProposedActions((prev) => [action, ...prev]);
            if (action.autoExecute) {
              void handleApproveActionRef.current(action).then((res) => {
                if (msg.awaitActionId && ws.readyState === WebSocket.OPEN) {
                  ws.send(
                    JSON.stringify({
                      type: 'action_execution_ack',
                      actionId: msg.awaitActionId,
                      ok: res.ok,
                      output: res.output,
                    })
                  );
                }
              });
            } else {
              setRightDrawerOpen(true);
              if (msg.awaitActionId && ws.readyState === WebSocket.OPEN) {
                ws.send(
                  JSON.stringify({
                    type: 'action_execution_ack',
                    actionId: msg.awaitActionId,
                    ok: false,
                    output: 'Ação aguardando autorização do operador na Fila de Concessão.',
                  })
                );
              }
            }
            return;
          }

          if (msg.type === 'proposed_mission' && msg.mission) {
            const mission = {
              ...msg.mission,
              maxCycles: defaultMissionCycles,
            };
            setMissions((prev) => [mission, ...prev]);
            setRightDrawerOpen(true);
            return;
          }

          if (msg.type === 'cerebro_memory_add' && msg.memory) {
            try {
              await handleAddMemoryRef.current(msg.memory);
            } catch {
              // Silencioso
            }
            return;
          }

          if (msg.type === 'error') {
            const errText = msg.error || 'Erro na chamada de voz ao vivo.';
            const isConfigError = /não configurada|indisponível: defina GEMINI_API_KEY|API_KEY/i.test(errText);
            if (isConfigError) {
              setUiNotice(errText);
              stopLiveVoice(true, 'config_error');
            } else {
              scheduleBackgroundReconnect();
            }
            return;
          }

          if (msg.type === 'closed') {
            flushTranscripts();
            if (!manualVoiceStopRef.current && intentionalStopReasonRef.current === null) {
              scheduleBackgroundReconnect();
            } else {
              stopLiveVoice(false, intentionalStopReasonRef.current || 'idle_standby');
            }
          }
        };

        ws.onerror = () => {
          // Deixa o evento onclose gerenciar a reconexão automática em segundo plano sem cortar para o estado parado
        };

        ws.onclose = () => {
          flushTranscripts();
          if (wsRef.current === ws) {
            if (!manualVoiceStopRef.current && intentionalStopReasonRef.current === null) {
              scheduleBackgroundReconnect();
            } else {
              stopLiveAudioResourcesOnly();
              voiceStateRef.current = 'disconnected';
              setVoiceState('disconnected');
            }
          }
        };
      } catch (err: unknown) {
        const name = err instanceof Error ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setNeedsMicGesture(true);
          stopLiveVoice(false, 'config_error');
        } else {
          const msg =
            err instanceof Error
              ? err.message
              : 'Permita o uso do microfone no navegador para iniciar a conversa ao vivo.';
          if (isAutoReconnect && !manualVoiceStopRef.current && intentionalStopReasonRef.current === null) {
            scheduleBackgroundReconnect();
          } else {
            setUiNotice(msg);
            stopLiveVoice(false, 'config_error');
          }
        }
      } finally {
        startInFlightRef.current = false;
      }
    },
    [
      defaultMissionCycles,
      episodes,
      evolutionProposals,
      executeEvolutionDecisionRef,
      handleAddMemoryRef,
      handleApproveActionRef,
      handleVoiceOrTextConfirmationRef,
      lastActivityAtRef,
      latestContextRef,
      memories,
      messages,
      persistReminderRecord,
      policyRef,
      schedulePcmPlayback,
      setActiveStudioDeliverable,
      setBackgroundJobs,
      setLeftDrawerOpen,
      setLiveScreenMonitor,
      setMessages,
      setMissions,
      setProposedActions,
      setRightDrawerOpen,
      setUiNotice,
      skills,
      stopLiveAudioResourcesOnly,
      stopLiveVoice,
      stopLocalWakeStandby,
      stopPlaybackQueue,
      triggerLocalBargeIn,
      wsRef,
    ]
  );

  const armLocalWakeStandby = useCallback(async () => {
    if (voiceStateRef.current !== 'disconnected' || wsRef.current || wakeListenerRef.current) {
      return;
    }

    const bindOneShotGestureUnlock = () => {
      setNeedsMicGesture(true);
      if (voiceGestureArmCleanupRef.current) return;
      const unlockHandler = () => {
        voiceGestureArmCleanupRef.current?.();
        voiceGestureArmCleanupRef.current = null;
        setNeedsMicGesture(false);
        if (pendingHashWakeRef.current) {
          pendingHashWakeRef.current = false;
          void startLiveVoice();
        } else if (voiceListenPolicyRef.current === 'always_connected') {
          void startLiveVoice();
        } else if (voiceListenPolicyRef.current === 'wake_standby') {
          void armLocalWakeStandby();
        }
      };
      window.addEventListener('pointerdown', unlockHandler, { once: true });
      window.addEventListener('keydown', unlockHandler, { once: true });
      voiceGestureArmCleanupRef.current = () => {
        window.removeEventListener('pointerdown', unlockHandler);
        window.removeEventListener('keydown', unlockHandler);
      };
    };

    if (agentConnected && wakeListenerActive) {
      stopLocalWakeStandby();
      setVoiceState('standby_wake');
      setNeedsMicGesture(false);
      return;
    }

    if (!isBrowserSpeechWakeSupported()) {
      setVoiceState('standby_wake');
      setNeedsMicGesture(false);
      return;
    }

    setVoiceState('standby_wake');
    const handle = await startLocalWakeListener({
      onWakeDetected: (_phrase, trailing) => {
        wakeListenerRef.current = null;
        setNeedsMicGesture(false);
        void startLiveVoice(trailing);
      },
      onLevel: (rms) => {
        inputLevelRef.current = rms;
      },
      onPermissionNeeded: () => {
        wakeListenerRef.current = null;
        bindOneShotGestureUnlock();
      },
      onError: (msg) => {
        wakeListenerRef.current = null;
        if (agentConnected && wakeListenerActive) {
          setNeedsMicGesture(false);
          setVoiceState('standby_wake');
        } else {
          setUiNotice(msg);
        }
      },
    });
    wakeListenerRef.current = handle;
  }, [agentConnected, setUiNotice, startLiveVoice, stopLocalWakeStandby, wakeListenerActive]);

  // Transiciona automaticamente entre Windows SAPI nativo e fallback Web Speech conforme disponibilidade do Agente PC
  useEffect(() => {
    if (voiceListenPolicy !== 'wake_standby' || voiceState !== 'standby_wake') return;
    if (agentConnected && wakeListenerActive) {
      if (wakeListenerRef.current) {
        stopLocalWakeStandby();
      }
      setNeedsMicGesture(false);
    } else if (!wakeListenerRef.current && isBrowserSpeechWakeSupported() && !needsMicGesture) {
      void startLocalWakeListener({
        onWakeDetected: (_phrase, trailing) => {
          wakeListenerRef.current = null;
          setNeedsMicGesture(false);
          void startLiveVoice(trailing);
        },
        onLevel: (rms) => {
          inputLevelRef.current = rms;
        },
        onPermissionNeeded: () => {
          wakeListenerRef.current = null;
          setNeedsMicGesture(true);
        },
        onError: () => {
          wakeListenerRef.current = null;
        },
      }).then((h) => {
        if (
          voiceStateRef.current === 'standby_wake' &&
          voiceListenPolicyRef.current === 'wake_standby' &&
          !(agentConnected && wakeListenerActive)
        ) {
          wakeListenerRef.current = h;
        } else {
          h.stop();
        }
      });
    }
  }, [
    agentConnected,
    wakeListenerActive,
    needsMicGesture,
    startLiveVoice,
    stopLocalWakeStandby,
    voiceListenPolicy,
    voiceState,
  ]);

  // Auto-armagem ao abrir ou recarregar o aplicativo de acordo com a politica escolhida
  useEffect(() => {
    if (pendingHashWakeRef.current) {
      pendingHashWakeRef.current = false;
      void startLiveVoice();
      return;
    }
    if (voiceListenPolicy === 'manual') {
      stopLocalWakeStandby();
      if (voiceState === 'standby_wake') {
        setVoiceState('disconnected');
      }
      return;
    }
    if (manualVoiceStopRef.current) return;
    if (voiceState === 'disconnected') {
      if (voiceListenPolicy === 'always_connected') {
        const waitMs = nextReconnectAllowedAtRef.current - Date.now();
        if (waitMs > 50) {
          if (!reconnectTimerRef.current) {
            reconnectTimerRef.current = setTimeout(() => {
              reconnectTimerRef.current = null;
              if (
                !manualVoiceStopRef.current &&
                voiceListenPolicyRef.current === 'always_connected' &&
                voiceStateRef.current === 'disconnected'
              ) {
                void startLiveVoice();
              }
            }, waitMs);
          }
          return;
        }
        void startLiveVoice();
      } else {
        void armLocalWakeStandby();
      }
    }
  }, [voiceListenPolicy, voiceState, armLocalWakeStandby, startLiveVoice, stopLocalWakeStandby]);

  // Re-arma escuta continua ou recupera sessao ao voltar para a aba ou recuperar internet (nunca encerra em segundo plano)
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const tryRearmVoice = () => {
      if (inputAudioCtxRef.current && inputAudioCtxRef.current.state === 'suspended') {
        void inputAudioCtxRef.current.resume().catch(() => {});
      }
      if (outputAudioCtxRef.current && outputAudioCtxRef.current.state === 'suspended') {
        void outputAudioCtxRef.current.resume().catch(() => {});
      }
      if (manualVoiceStopRef.current || voiceListenPolicyRef.current === 'manual') return;
      if (
        voiceStateRef.current === 'connecting' &&
        intentionalStopReasonRef.current === null &&
        !wsRef.current &&
        !startInFlightRef.current &&
        navigator.onLine
      ) {
        void startLiveVoice(undefined, true);
        return;
      }
      if (document.visibilityState !== 'visible') return;
      if (voiceStateRef.current === 'disconnected') {
        if (voiceListenPolicyRef.current === 'always_connected') {
          if (Date.now() >= nextReconnectAllowedAtRef.current) {
            void startLiveVoice();
          }
        } else if (voiceListenPolicyRef.current === 'wake_standby') {
          void armLocalWakeStandby();
        }
      }
    };
    document.addEventListener('visibilitychange', tryRearmVoice);
    window.addEventListener('online', tryRearmVoice);
    return () => {
      document.removeEventListener('visibilitychange', tryRearmVoice);
      window.removeEventListener('online', tryRearmVoice);
    };
  }, [armLocalWakeStandby, startLiveVoice, wsRef]);

  // Retorna suavemente para escuta local "Jarvis" apos 75s de silencio na chamada ao vivo
  useEffect(() => {
    if (voiceListenPolicy !== 'wake_standby') return;
    if (voiceState !== 'listening') return;
    const timer = setInterval(() => {
      if (
        voiceListenPolicyRef.current === 'wake_standby' &&
        voiceStateRef.current === 'listening' &&
        Date.now() - lastLiveActivityRef.current > 75_000
      ) {
        stopLiveVoice(false, 'idle_standby');
      }
    }, 5000);
    return () => clearInterval(timer);
  }, [voiceListenPolicy, voiceState, stopLiveVoice]);

  // Notifica Voz ao Vivo quando novas propostas surgem durante chamada aberta
  useEffect(() => {
    const pendingEvos = evolutionProposals.filter((e) => e.status === 'pending');
    const unannounced = pendingEvos.filter((e) => !announcedEvolutionIdsRef.current.has(e.id));
    if (unannounced.length === 0) return;
    if (
      wsRef.current &&
      wsRef.current.readyState === WebSocket.OPEN &&
      voiceState !== 'disconnected' &&
      voiceState !== 'standby_wake'
    ) {
      unannounced.forEach((e) => announcedEvolutionIdsRef.current.add(e.id));
      const sectors = Array.from(new Set(unannounced.map((e) => e.sector || e.category))).slice(0, 3);
      wsRef.current.send(
        JSON.stringify({
          type: 'proactive_alert',
          text: `[SISTEMA EVOLUTION] Encontrei ${unannounced.length} proposta(s) de melhoria para ${sectors.join(', ')}. Pergunte ao senhor: "Senhor, encontrei ${unannounced.length} proposta(s) de melhoria para ${sectors.join(', ')}. Posso apresentar agora?"`,
        })
      );
    }
  }, [evolutionProposals, voiceState]);

  const handleVoiceButtonAction = useCallback(() => {
    if (voiceState === 'disconnected' || voiceState === 'standby_wake') {
      void startLiveVoice();
    } else {
      stopLiveVoice(true);
    }
  }, [startLiveVoice, stopLiveVoice, voiceState]);

  return {
    voiceListenPolicy,
    setVoiceListenPolicy,
    voiceState,
    setVoiceState,
    voiceStateRef,
    isHoldPaused,
    needsMicGesture,
    liveInputSubtitle,
    setLiveInputSubtitle,
    liveOutputSubtitle,
    setLiveOutputSubtitle,
    inputLevelRef,
    outputLevelRef,
    wsRef,
    manualVoiceStopRef,
    pendingHashWakeRef,
    startLiveVoice,
    stopLiveVoice,
    toggleHoldPause,
    handleVoiceButtonAction,
  };
}
