interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives?: number;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort?: () => void;
}

export interface LocalWakeHandle {
  stop: () => void;
}

export interface StartLocalWakeOptions {
  onWakeDetected: (phrase: string, trailingText?: string) => void;
  onLevel?: (rms: number) => void;
  onPermissionNeeded?: () => void;
  onError?: (msg: string) => void;
  onStatusChange?: (status: 'listening' | 'unsupported') => void;
}

const WAKE_REGEX = /\b(?:jarvis|jarves|javis|jàvis|já\s*vis|oi\s+jarvis|ei\s+jarvis|ok\s+jarvis)\b/i;

export function extractWakeCommand(transcript: string): { matched: boolean; phrase: string; trailing: string } {
  const clean = transcript.trim();
  const match = WAKE_REGEX.exec(clean);
  if (!match) {
    return { matched: false, phrase: '', trailing: '' };
  }
  const idx = match.index;
  const phrase = match[0];
  const trailing = clean.slice(idx + phrase.length).replace(/^[,.:;\s]+/, '').trim();
  return { matched: true, phrase, trailing };
}

export function isBrowserSpeechWakeSupported(): boolean {
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return Boolean(win.SpeechRecognition || win.webkitSpeechRecognition);
}

export async function startLocalWakeListener(
  options: StartLocalWakeOptions
): Promise<LocalWakeHandle> {
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  const RecCtor = win.SpeechRecognition || win.webkitSpeechRecognition;

  let stopped = false;
  let triggered = false;
  let isRecognizing = false;
  let consecutiveFailures = 0;
  let restartTimer: ReturnType<typeof setTimeout> | null = null;
  let recognition: SpeechRecognitionLike | null = null;
  let audioStream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let rafId = 0;

  const cleanupAudioMeter = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    if (audioStream) {
      audioStream.getTracks().forEach((t) => t.stop());
      audioStream = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
    }
    options.onLevel?.(0);
  };

  let handleVisibility: (() => void) | null = null;

  const stop = () => {
    stopped = true;
    isRecognizing = false;
    if (handleVisibility && typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility);
      handleVisibility = null;
    }
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    if (recognition) {
      recognition.onresult = null;
      recognition.onerror = null;
      recognition.onend = null;
      try {
        recognition.stop();
      } catch {
        // Ignora
      }
      recognition = null;
    }
    cleanupAudioMeter();
  };

  if (!RecCtor) {
    options.onStatusChange?.('unsupported');
    return { stop };
  }

  // Verifica permissao/nivel leve sem enviar nada para nuvem
  try {
    if (navigator.mediaDevices?.getUserMedia) {
      audioStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (stopped) {
        cleanupAudioMeter();
        return { stop };
      }

      if (options.onLevel) {
        audioCtx = new AudioContext();
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume().catch(() => {});
        }
        const source = audioCtx.createMediaStreamSource(audioStream);
        const analyser = audioCtx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const data = new Uint8Array(analyser.fftSize);
        const tick = () => {
          if (stopped || !audioCtx) return;
          analyser.getByteTimeDomainData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i++) {
            const v = (data[i] - 128) / 128;
            sum += v * v;
          }
          options.onLevel?.(Math.min(1, Math.sqrt(sum / data.length) * 3));
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      }
    }
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      options.onPermissionNeeded?.();
      return { stop };
    }
    // Outros erros de getUserMedia nao impedem tentar SpeechRecognition se disponivel
  }

  const scheduleRestart = (delayMs: number) => {
    if (stopped || triggered) return;
    if (restartTimer) clearTimeout(restartTimer);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      if (!stopped && !triggered && !isRecognizing) {
        try {
          bootRecognition();
        } catch {
          // Silencioso
        }
      }
    }, delayMs);
  };

  const bootRecognition = () => {
    if (stopped || triggered || isRecognizing) return;
    const rec = new RecCtor();
    recognition = rec;
    rec.continuous = true;
    rec.interimResults = true;
    rec.lang = 'pt-BR';
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      if (stopped || triggered) return;
      consecutiveFailures = 0;
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const res = event.results[i];
        const transcript = res?.[0]?.transcript || '';
        const parsed = extractWakeCommand(transcript);
        if (parsed.matched) {
          triggered = true;
          stop();
          options.onWakeDetected(parsed.phrase, parsed.trailing);
          return;
        }
      }
    };

    rec.onerror = (ev) => {
      const code = ev?.error || '';
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        stop();
        options.onPermissionNeeded?.();
        return;
      }
      if (code === 'audio-capture') {
        isRecognizing = false;
        consecutiveFailures++;
        if (consecutiveFailures >= 4) {
          stop();
          options.onError?.('Microfone indisponível no momento para escuta local.');
        }
        return;
      }
      if (code === 'network' || code === 'aborted') {
        consecutiveFailures = Math.min(consecutiveFailures + 1, 6);
      }
    };

    rec.onend = () => {
      isRecognizing = false;
      if (stopped || triggered) return;
      const delay = consecutiveFailures > 0 ? Math.min(4000, 450 * consecutiveFailures) : 350;
      scheduleRestart(delay);
    };

    try {
      isRecognizing = true;
      rec.start();
      options.onStatusChange?.('listening');
    } catch {
      isRecognizing = false;
      consecutiveFailures = Math.min(consecutiveFailures + 1, 6);
      scheduleRestart(900);
    }
  };

  if (typeof document !== 'undefined') {
    handleVisibility = () => {
      if (document.visibilityState === 'visible' && !stopped && !triggered && !isRecognizing) {
        consecutiveFailures = 0;
        scheduleRestart(250);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
  }

  bootRecognition();
  return { stop };
}
