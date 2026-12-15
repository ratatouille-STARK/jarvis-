export function float32ToPcm16Base64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function pcm16Base64ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const float32 = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export function computeRmsLevel(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  const rms = Math.sqrt(sum / samples.length);
  return Math.min(1, rms * 3.8);
}

const WORKLET_CODE = `
class JarvisMicProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Float32Array(1024);
    this._offset = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (input && input[0]) {
      const channel = input[0];
      for (let i = 0; i < channel.length; i++) {
        this._buffer[this._offset++] = channel[i];
        if (this._offset >= this._buffer.length) {
          this.port.postMessage(this._buffer.slice(0));
          this._offset = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('jarvis-mic-processor', JarvisMicProcessor);
`;

export interface MicCaptureHandle {
  stop: () => void;
}

export async function createMicCapture(
  audioCtx: AudioContext,
  stream: MediaStream,
  onChunk: (samples: Float32Array) => void
): Promise<MicCaptureHandle> {
  const source = audioCtx.createMediaStreamSource(stream);

  if (audioCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
    const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
    const moduleUrl = URL.createObjectURL(blob);
    try {
      await audioCtx.audioWorklet.addModule(moduleUrl);
      const workletNode = new AudioWorkletNode(audioCtx, 'jarvis-mic-processor');
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        if (ev.data) onChunk(ev.data);
      };
      source.connect(workletNode);
      workletNode.connect(silentGain);
      silentGain.connect(audioCtx.destination);

      return {
        stop: () => {
          try {
            workletNode.port.onmessage = null;
            workletNode.disconnect();
            silentGain.disconnect();
            source.disconnect();
          } catch {
            // Ignora falha ao desconectar
          }
          URL.revokeObjectURL(moduleUrl);
        },
      };
    } catch {
      URL.revokeObjectURL(moduleUrl);
    }
  }

  // Fallback seguro caso AudioWorklet nao esteja disponivel
  const processor = audioCtx.createScriptProcessor(1024, 1, 1);
  const silentGain = audioCtx.createGain();
  silentGain.gain.value = 0;
  processor.onaudioprocess = (e) => {
    onChunk(e.inputBuffer.getChannelData(0));
  };
  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(audioCtx.destination);

  return {
    stop: () => {
      try {
        processor.onaudioprocess = null;
        processor.disconnect();
        silentGain.disconnect();
        source.disconnect();
      } catch {
        // Ignora
      }
    },
  };
}
