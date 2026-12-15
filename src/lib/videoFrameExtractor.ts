export interface ExtractedVideoBundle {
  fileName: string;
  durationSec: number;
  width: number;
  height: number;
  frames: Array<{ timeSec: number; dataUrl: string }>;
}

export async function extractVideoKeyframes(
  file: File,
  targetFrames = 8
): Promise<ExtractedVideoBundle> {
  if (!file.type.startsWith('video/')) {
    throw new Error('Selecione um arquivo de vídeo válido (MP4, WebM ou MOV).');
  }
  if (file.size > 220 * 1024 * 1024) {
    throw new Error('Vídeo acima de 220 MB: envie um recorte menor para manter seu PC de 8 GB leve.');
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.playsInline = true;
  video.src = objectUrl;

  try {
    await new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(
        () => reject(new Error('Tempo limite ao ler metadados do vídeo.')),
        12_000
      );
      video.onloadedmetadata = () => {
        window.clearTimeout(timer);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Codec ou formato de vídeo não suportado diretamente pelo navegador.'));
      };
    });

    const durationSec = Math.max(0.5, Number.isFinite(video.duration) ? video.duration : 10);
    const width = video.videoWidth || 1280;
    const height = video.videoHeight || 720;

    const maxW = 720;
    const scale = width > maxW ? maxW / width : 1;
    const drawW = Math.max(160, Math.round(width * scale));
    const drawH = Math.max(90, Math.round(height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = drawW;
    canvas.height = drawH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Contexto Canvas 2D indisponível para amostragem de vídeo.');
    }

    const count = Math.min(12, Math.max(4, targetFrames));
    const frames: Array<{ timeSec: number; dataUrl: string }> = [];

    for (let i = 0; i < count; i++) {
      const ratio = count === 1 ? 0 : i / (count - 1);
      const t = Math.min(Math.max(0.05, ratio * (durationSec - 0.1)), durationSec);

      await new Promise<void>((resolve) => {
        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          resolve();
        };
        const tId = window.setTimeout(finish, 2500);
        video.onseeked = () => {
          window.clearTimeout(tId);
          finish();
        };
        video.currentTime = t;
      });

      ctx.drawImage(video, 0, 0, drawW, drawH);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
      frames.push({ timeSec: Number(t.toFixed(2)), dataUrl });
    }

    return {
      fileName: file.name,
      durationSec: Number(durationSec.toFixed(2)),
      width,
      height,
      frames,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
    video.removeAttribute('src');
    video.load();
  }
}
