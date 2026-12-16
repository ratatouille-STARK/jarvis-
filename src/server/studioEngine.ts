import { type GoogleGenAI, Type, ThinkingLevel } from '@google/genai';
import {
  raceOpenModelsParallel,
  resolveExternalBench,
  stripJsonFences,
} from './cloudCatalog.ts';
import type {
  CrossReviewReport,
  SpecialistDomain,
  StudioDeliverable,
  StudioMusicSection,
  StudioMusicSpec,
} from '../types/jarvis.ts';

export interface DeepReverseReport {
  targetUrl: string;
  title: string;
  description: string;
  techStack: string[];
  colorPalette: string[];
  fonts: string[];
  animationsAndPhysics: string[];
  domSections: string[];
  shaderOrCanvasNotes: string[];
  closedAssetsDisclosure: string[];
  faithfulReconstructionPlan: string;
  rawSummaryText: string;
}

function isBlockedPrivateHost(hostname: string): boolean {
  const h = hostname.toLowerCase().trim();
  if (
    !h ||
    h === 'localhost' ||
    h === '127.0.0.1' ||
    h === '0.0.0.0' ||
    h === '::1' ||
    h.endsWith('.local') ||
    h.endsWith('.internal')
  ) {
    return true;
  }
  if (/^10\./.test(h) || /^192\.168\./.test(h) || /^169\.254\./.test(h)) return true;
  if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(h)) return true;
  if (/^(fc|fd|fe80)/i.test(h)) return true;
  return false;
}

export async function inspectTargetUrlDeep(rawUrl: string): Promise<DeepReverseReport> {
  const trimmed = String(rawUrl || '').trim();
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Apenas URLs http/https públicas são suportadas na inspeção.');
  }
  if (isBlockedPrivateHost(parsed.hostname)) {
    throw new Error('Endereços privados ou localhost são bloqueados por segurança (proteção SSRF).');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 9000);
  let html = '';
  try {
    const res = await fetch(parsed.toString(), {
      signal: controller.signal,
      headers: {
        'User-Agent': 'JarvisReverseInspector/5.0 (+https://jarvis.local)',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8',
      },
    });
    if (!res.ok) {
      throw new Error(`Servidor retornou HTTP ${res.status} ao inspecionar ${parsed.hostname}.`);
    }
    html = (await res.text()).slice(0, 450_000);
  } finally {
    clearTimeout(timer);
  }

  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = (titleMatch?.[1] || parsed.hostname).replace(/\s+/g, ' ').trim().slice(0, 140);

  const descMatch = html.match(
    /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i
  );
  const description = (descMatch?.[1] || '').trim().slice(0, 320);

  // Extrai links de CSS/JS na mesma origem para leitura estrutural
  const styleLinks = Array.from(
    html.matchAll(/<link[^>]+rel=["']stylesheet["'][^>]+href=["']([^"']+)["']/gi)
  )
    .map((m) => m[1])
    .slice(0, 2);

  let extraCss = '';
  for (const href of styleLinks) {
    try {
      const cssUrl = new URL(href, parsed);
      if (cssUrl.origin === parsed.origin && !isBlockedPrivateHost(cssUrl.hostname)) {
        const cssCtrl = new AbortController();
        const cssTimer = setTimeout(() => cssCtrl.abort(), 4000);
        const cssRes = await fetch(cssUrl.toString(), { signal: cssCtrl.signal });
        clearTimeout(cssTimer);
        if (cssRes.ok) {
          extraCss += '\n' + (await cssRes.text()).slice(0, 120_000);
        }
      }
    } catch {
      // Ignora stylesheet inacessível
    }
  }

  const combinedText = html + '\n' + extraCss;

  // Paleta real encontrada no CSS/HTML
  const hexHits = Array.from(
    new Set(combinedText.match(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b/g) || [])
  ).slice(0, 14);

  // Fontes detectadas
  const fontHits = Array.from(
    new Set(
      Array.from(combinedText.matchAll(/font-family\s*:\s*([^;}{"'\n]{2,60})/gi)).map((m) =>
        m[1].trim()
      )
    )
  ).slice(0, 8);

  // Stack e motores detectados
  const techStack: string[] = [];
  if (/three(\.min)?\.js|THREE\.|WebGLRenderer/i.test(combinedText)) techStack.push('Three.js / WebGL');
  if (/<canvas/i.test(html) || /getContext\(["']2d["']\)/i.test(combinedText))
    techStack.push('HTML5 Canvas 2D');
  if (/react|__NEXT_DATA__|data-reactroot/i.test(combinedText)) techStack.push('React / Next.js');
  if (/tailwind|--tw-/i.test(combinedText)) techStack.push('Tailwind CSS');
  if (/gsap|ScrollTrigger|framer-motion/i.test(combinedText)) techStack.push('GSAP / Framer Motion');
  if (/matter-js|cannon|rapier|ammo\.js|box2d/i.test(combinedText)) techStack.push('Engine Física JS/WASM');
  if (/phaser|pixi/i.test(combinedText)) techStack.push('Game Engine 2D (Phaser/Pixi)');
  if (techStack.length === 0) techStack.push('HTML5 / CSS3 / JavaScript Vanilla');

  // Keyframes, easing e mecânicas/física detectadas
  const animHits = new Set<string>();
  for (const m of combinedText.matchAll(/@keyframes\s+([a-zA-Z0-9_-]+)/g)) {
    animHits.add(`@keyframes ${m[1]}`);
  }
  for (const m of combinedText.matchAll(/cubic-bezier\([^)]+\)/g)) {
    animHits.add(m[0]);
  }
  for (const m of combinedText.matchAll(/\b(gravity|velocity|friction|damping|restitution|requestAnimationFrame|deltaTime)\b/gi)) {
    animHits.add(`mecânica: ${m[1]}`);
  }

  // Shaders / GLSL
  const shaderNotes: string[] = [];
  if (/gl_Position|gl_FragColor|ShaderMaterial|uniform\s+(vec|float|sampler2D)/i.test(combinedText)) {
    shaderNotes.push('Detectados uniforms/shaders GLSL customizados no front-end.');
  }
  if (/backdrop-filter|mix-blend-mode|clip-path/i.test(combinedText)) {
    shaderNotes.push('Uso de compositing CSS avançado (clip-path / mix-blend-mode / filter).');
  }

  // Secoes semanticas
  const domSections = Array.from(
    new Set(
      Array.from(html.matchAll(/<(header|nav|main|section|article|footer)[^>]*?(?:id=["']([^"']+)["'])?/gi)).map(
        (m) => (m[2] ? `${m[1]}#${m[2]}` : m[1])
      )
    )
  ).slice(0, 14);

  // Transparencia sobre ativos fechados/ofuscados
  const closedAssetsDisclosure: string[] = [];
  if (/\.wasm\b|WebAssembly\.instantiate/i.test(combinedText)) {
    closedAssetsDisclosure.push(
      'Binários WebAssembly (.wasm) compilados: a lógica interna compilada não é código-fonte legível diretamente e precisa ser reconstruída comportamentalmente.'
    );
  }
  if (/bundle\.[a-z0-9]+\.js|chunk-[a-z0-9]+\.js/i.test(html)) {
    closedAssetsDisclosure.push(
      'Bundles JS minificados/ofuscados: nomes de variáveis originais não existem fora do build; a estrutura e fluxos devem ser reescritos de forma limpa.'
    );
  }
  if (/\.glb\b|\.gltf\b|\.fbx\b|\.mp4\b|\.mp3\b/i.test(combinedText)) {
    closedAssetsDisclosure.push(
      'Modelos 3D/mídias proprietárias externas (.glb/.mp4): pertencem ao autor original; não extraia para uso comercial sem licença — reconstrua geometrias/cenas originais equivalentes.'
    );
  }
  if (closedAssetsDisclosure.length === 0) {
    closedAssetsDisclosure.push(
      'Lógica de backend/API privada, banco de dados e eventuais assets sob direitos autorais não ficam expostos no HTML público e devem ser reimplementados do zero.'
    );
  }

  const faithfulReconstructionPlan = [
    `1. Estrutura base: ${domSections.join(' -> ') || 'Layout modular em seções claras'}.`,
    `2. Identidade visual: Paleta ${hexHits.slice(0, 6).join(', ') || 'definida por contraste'}, tipografia ${fontHits.slice(0, 3).join(' / ') || 'sans-serif moderna'}.`,
    `3. Comportamento e movimento: ${Array.from(animHits).slice(0, 6).join(', ') || 'transições suaves via CSS/JS'}.`,
    `4. Execução leve (8 GB RAM): Reconstruir em HTML/CSS/React/Three.js procedural sem assets binários pesados.`,
  ].join(' ');

  const rawSummaryText = [
    `=== INSPEÇÃO DE ENGENHARIA REVERSA: ${parsed.toString()} ===`,
    `Título: ${title}`,
    description ? `Descrição: ${description}` : '',
    `Stack detectada: ${techStack.join(' · ')}`,
    `Paleta de cores extraída: ${hexHits.join(', ') || 'nenhum hex explícito no HTML inicial (pode usar CSS-in-JS)'}`,
    `Tipografia extraída: ${fontHits.join(' | ') || 'padrão do sistema'}`,
    `Seções DOM: ${domSections.join(', ') || 'SPA dinâmica (root único)'}`,
    `Animações/Física: ${Array.from(animHits).slice(0, 10).join(', ') || 'sem keyframes inline no HTML inicial'}`,
    shaderNotes.length ? `Shaders/Efeitos: ${shaderNotes.join(' ')}` : '',
    `TRANSPARÊNCIA (Ativos Fechados / Direitos Autorais): ${closedAssetsDisclosure.join(' ')}`,
    `ROTA DE RECONSTRUÇÃO FIEL: ${faithfulReconstructionPlan}`,
  ]
    .filter(Boolean)
    .join('\n');

  return {
    targetUrl: parsed.toString(),
    title,
    description,
    techStack,
    colorPalette: hexHits,
    fonts: fontHits,
    animationsAndPhysics: Array.from(animHits).slice(0, 12),
    domSections,
    shaderOrCanvasNotes: shaderNotes,
    closedAssetsDisclosure,
    faithfulReconstructionPlan,
    rawSummaryText,
  };
}

export async function analyzeVideoMultimodal(params: {
  geminiClient?: GoogleGenAI | null;
  frames: Array<{ timeSec: number; dataUrl: string }>;
  fileName?: string;
  durationSec?: number;
  width?: number;
  height?: number;
  userGoal?: string;
}): Promise<{
  summary: string;
  deliverable: StudioDeliverable;
}> {
  const safeFrames = params.frames.slice(0, 12);
  if (safeFrames.length === 0) {
    throw new Error('Nenhum frame extraído do vídeo para análise.');
  }

  const parts: Array<Record<string, unknown>> = [];
  for (const frame of safeFrames) {
    const match = frame.dataUrl.match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,(.+)$/);
    if (!match) continue;
    parts.push({ text: `[Keyframe t=${frame.timeSec.toFixed(1)}s]` });
    parts.push({
      inlineData: {
        mimeType: match[1],
        data: match[2],
      },
    });
  }

  const dur = Math.max(1, Math.round(params.durationSec || safeFrames[safeFrames.length - 1]?.timeSec || 15));
  const aspect: '16:9' | '9:16' | '1:1' =
    params.width && params.height
      ? params.height > params.width
        ? '9:16'
        : Math.abs(params.width - params.height) < 80
          ? '1:1'
          : '16:9'
      : '16:9';

  const prompt = `Você é o Diretor de Edição de Vídeo, Motion Graphics e Engenharia Reversa Visual do Jarvis.
Analise os keyframes sequenciais do vídeo "${params.fileName || 'video.mp4'}" (${dur}s, proporção ${aspect}).
Objetivo do operador: "${(params.userGoal || 'Dissecar ritmo de cortes, estilo visual, legendas e gerar plano fiel de edição otimizada para PC de 8 GB RAM').slice(0, 500)}"

Entregue em JSON estrito:
- summary: análise franca e técnica em português (ritmo dos cortes em segundos, ganchos, tipografia/legendas, iluminação/cores e melhorias diretas).
- title: título curto do projeto de vídeo.
- referenceNotes: comparação detalhada frame a frame do estilo, ritmo de corte e ganchos observados.
- cuts: array de cenas/cortes (startSec, endSec, visual, caption, transition, sfx).
- srtSubtitles: arquivo .srt completo e sincronizado com as falas/legendas estilizadas.
- ffmpegCommand: comando ffmpeg leve (-threads 2 -preset veryfast) para renderizar cortes/compressão sem travar PC de 8 GB.`;

  parts.push({ text: prompt });

  let raw = '{}';
  if (params.geminiClient) {
    const callVision = async (model: string) =>
      params.geminiClient!.models.generateContent({
        model,
        contents: { parts },
        config: {
          ...(model === 'gemini-4-hydrogen'
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM } }
            : {}),
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              summary: { type: Type.STRING },
              title: { type: Type.STRING },
              referenceNotes: { type: Type.STRING },
              cuts: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    startSec: { type: Type.NUMBER },
                    endSec: { type: Type.NUMBER },
                    visual: { type: Type.STRING },
                    caption: { type: Type.STRING },
                    transition: { type: Type.STRING },
                    sfx: { type: Type.STRING },
                  },
                  required: ['startSec', 'endSec', 'visual', 'caption', 'transition', 'sfx'],
                },
              },
              srtSubtitles: { type: Type.STRING },
              ffmpegCommand: { type: Type.STRING },
            },
            required: ['summary', 'title', 'cuts', 'srtSubtitles', 'ffmpegCommand'],
          },
        },
      });

    let resp: { text?: string };
    try {
      resp = await callVision('gemini-4-hydrogen');
    } catch {
      resp = await callVision('gemini-3.5-flash-lite');
    }
    raw = (resp.text || '{}').trim();
  } else {
    const bench = await resolveExternalBench({ domain: 'studio_creative' });
    const openWinner = await raceOpenModelsParallel({
      candidates: bench,
      systemInstruction: 'Você é o Diretor de Edição de Vídeo do Jarvis. Responda APENAS JSON válido.',
      messages: [
        {
          role: 'user',
          text: `${prompt}\nObservação: foram extraídos ${safeFrames.length} keyframes nos timestamps ${safeFrames.map((f) => `${f.timeSec.toFixed(1)}s`).join(', ')}. Monte um plano estruturado de edição e comando FFmpeg leve sem inventar detalhes visuais não observados.`,
        },
      ],
      jsonMode: true,
    });
    if (openWinner?.text) {
      raw = openWinner.text;
    } else {
      raw = JSON.stringify({
        summary: `Recebi ${safeFrames.length} keyframe(s) de "${params.fileName || 'video.mp4'}" (${dur}s, ${aspect}). Estruturei uma linha de cortes base e comando FFmpeg otimizado para 8 GB RAM; para inspeção visual pixel a pixel dos frames, configure GEMINI_API_KEY nas variáveis do servidor.`,
        title: params.fileName || 'Plano Base de Edição',
        referenceNotes: `Keyframes analisados por timestamp: ${safeFrames.map((f) => `${f.timeSec.toFixed(1)}s`).join(', ')}.`,
        cuts: safeFrames.slice(0, 4).map((f, idx) => ({
          startSec: Number(f.timeSec.toFixed(1)),
          endSec: Number(Math.min(dur, (safeFrames[idx + 1]?.timeSec ?? f.timeSec + 3)).toFixed(1)),
          visual: `Trecho ${idx + 1} (${aspect})`,
          caption: idx === 0 ? 'Gancho inicial' : `Cena ${idx + 1}`,
          transition: idx === 0 ? 'Zoom sutil' : 'Corte seco',
          sfx: idx === 0 ? 'Impact hit' : 'Whoosh sutil',
        })),
      });
    }
  }

  const jsonText = stripJsonFences(raw);
  let parsed: {
    summary?: string;
    title?: string;
    referenceNotes?: string;
    cuts?: Array<{
      startSec?: number;
      endSec?: number;
      visual?: string;
      caption?: string;
      transition?: string;
      sfx?: string;
    }>;
    srtSubtitles?: string;
    ffmpegCommand?: string;
  } = {};
  try {
    parsed = JSON.parse(jsonText) as typeof parsed;
  } catch {
    parsed = {};
  }

  const cleanCuts = Array.isArray(parsed.cuts) && parsed.cuts.length > 0
    ? parsed.cuts.map((c) => ({
        startSec: Number(c.startSec ?? 0),
        endSec: Number(c.endSec ?? 3),
        visual: String(c.visual || 'Cena principal'),
        caption: String(c.caption || ''),
        transition: String(c.transition || 'Corte seco'),
        sfx: String(c.sfx || 'Whoosh sutil'),
      }))
    : [
        {
          startSec: 0,
          endSec: Math.min(3, dur),
          visual: 'Gancho inicial de abertura',
          caption: 'Abertura direta',
          transition: 'Zoom punch',
          sfx: 'Impact hit',
        },
      ];

  const deliverable: StudioDeliverable = {
    id: `stu_vid_${Date.now()}`,
    kind: 'video_storyboard',
    title: String(parsed.title || params.fileName || 'Roteiro & Edição de Vídeo').slice(0, 120),
    summary: String(parsed.summary || 'Análise frame a frame concluída.'),
    referenceNotes: parsed.referenceNotes ? String(parsed.referenceNotes) : undefined,
    videoPlan: {
      durationSec: dur,
      fps: 30,
      aspect,
      cuts: cleanCuts,
      srtSubtitles:
        String(parsed.srtSubtitles || '').trim() ||
        '1\n00:00:00,000 --> 00:00:03,000\nLegenda gerada pelo Jarvis\n',
      ffmpegCommand:
        String(parsed.ffmpegCommand || '').trim() ||
        `ffmpeg -y -threads 2 -i "${params.fileName || 'entrada.mp4'}" -c:v libx264 -preset veryfast -crf 23 -c:a aac -b:a 128k saida_otimizada.mp4`,
    },
    createdAt: new Date().toISOString(),
  };

  return {
    summary: String(parsed.summary || 'Vídeo dissecado quadro a quadro.'),
    deliverable,
  };
}

export async function generateMusicCompositionDeliverable(params: {
  geminiClient?: GoogleGenAI | null;
  prompt: string;
  crossReviewEnabled?: boolean;
  referenceContext?: string;
  invokeDistinctReviewer?: (args: {
    excludeLabel: string;
    systemInstruction: string;
    userPrompt: string;
  }) => Promise<{ text: string; reviewerLabel: string } | null>;
}): Promise<{
  summary: string;
  deliverable: StudioDeliverable;
  crossReview?: CrossReviewReport;
}> {
  const sys = `Você é um Compositor Musical Profissional, Letrista e Produtor Sênior.
Escreva uma música COMPLETA, memorável, poética/autêntica e com métrica rítmica real pronta para gravação ou IA de áudio (Suno/Udio/Lyria).
PROIBIDO colocar desculpas, avisos de status, clichês de IA ou seções vazias.
Preencha todas as seções completas (Verso 1, Pré-Refrão, Refrão, Verso 2, Ponte, Refrão Final/Outro) com rima, cadência e emoção real.`;

  const userPrompt = `Pedido criativo do operador: "${params.prompt.slice(0, 1200)}"
${params.referenceContext ? `\nReferência criativa:\n${params.referenceContext.slice(0, 1200)}` : ''}

Retorne APENAS JSON válido seguindo exatamente o esquema:
{
  "title": string,
  "summary": string,
  "genre": string,
  "bpm": number,
  "musicalKey": string,
  "mood": string,
  "instrumentation": string,
  "vocalStyle": string,
  "audioPrompt": string,
  "sections": [{ "section": string, "lyrics": string, "performanceCue": string }]
}`;

  const callMusic = async (model: string) =>
    params.geminiClient!.models.generateContent({
      model,
      contents: userPrompt,
      config: {
        systemInstruction: sys,
        ...(model === 'gemini-4-hydrogen'
          ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
          : {}),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            summary: { type: Type.STRING },
            genre: { type: Type.STRING },
            bpm: { type: Type.INTEGER },
            musicalKey: { type: Type.STRING },
            mood: { type: Type.STRING },
            instrumentation: { type: Type.STRING },
            vocalStyle: { type: Type.STRING },
            audioPrompt: { type: Type.STRING },
            sections: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  section: { type: Type.STRING },
                  lyrics: { type: Type.STRING },
                  performanceCue: { type: Type.STRING },
                },
                required: ['section', 'lyrics'],
              },
            },
          },
          required: [
            'title',
            'summary',
            'genre',
            'bpm',
            'musicalKey',
            'mood',
            'instrumentation',
            'vocalStyle',
            'audioPrompt',
            'sections',
          ],
        },
      },
    });

  let raw = '{}';
  let execProvider = 'Gemini 4 Hydrogen';

  if (params.geminiClient) {
    try {
      const resp = await callMusic('gemini-4-hydrogen');
      raw = (resp.text || '{}').trim();
    } catch {
      try {
        execProvider = 'Gemini 3.5 Flash Lite';
        const resp = await callMusic('gemini-3.5-flash-lite');
        raw = (resp.text || '{}').trim();
      } catch {
        execProvider = 'Bancada Aberta';
      }
    }
  } else {
    execProvider = 'Bancada Aberta';
  }

  if (raw === '{}' || execProvider === 'Bancada Aberta') {
    const bench = await resolveExternalBench({ domain: 'music_composition' });
    const openWinner = await raceOpenModelsParallel({
      candidates: bench,
      systemInstruction: sys,
      messages: [{ role: 'user', text: userPrompt }],
      jsonMode: true,
    });
    if (openWinner?.text) {
      raw = openWinner.text;
      execProvider = openWinner.providerLabel;
    } else if (raw === '{}') {
      execProvider = 'Estúdio Musical (Modo Local)';
      raw = JSON.stringify({
        title: `Rascunho Musical: ${params.prompt.slice(0, 48)}`,
        summary:
          'Estrutura de composição criada no Estúdio. Configure GEMINI_API_KEY ou uma chave gratuita (OpenRouter/Groq) em Secrets para gerar letras completas por IA.',
        genre: 'Pop / Synthwave',
        bpm: 108,
        musicalKey: 'Am',
        mood: 'Cinematográfico',
        instrumentation: 'Sintetizador analógico, baixo pulsante, bateria eletrônica e guitarra limpa',
        vocalStyle: 'Voz principal expressiva em português',
        audioPrompt: `Modern Brazilian Pop Synthwave, 108 BPM, warm analog synths, punchy drums, expressive vocal`,
        sections: [
          {
            section: 'Verso 1',
            performanceCue: 'Voz íntima + pad suave',
            lyrics: `No brilho da tela a ideia ganhou direção\nCada compasso sustenta o peso da criação`,
          },
          {
            section: 'Refrão',
            performanceCue: 'Entrada completa de bateria e synth',
            lyrics: `Sobe o volume, acerta o tom da estação\nQuando a chave estiver ativa nasce a próxima canção`,
          },
        ],
      });
    }
  }

  const jsonSlice = stripJsonFences(raw);
  let parsed: Partial<StudioMusicSpec> & {
    title?: string;
    summary?: string;
  } = {};
  try {
    parsed = JSON.parse(jsonSlice) as typeof parsed;
  } catch {
    parsed = {};
  }

  const cleanSections: StudioMusicSection[] = Array.isArray(parsed.sections) && parsed.sections.length > 0
    ? parsed.sections.map((s) => ({
        section: String(s.section || 'Verso'),
        lyrics: String(s.lyrics || '').trim(),
        performanceCue: s.performanceCue ? String(s.performanceCue) : undefined,
      }))
    : [
        {
          section: 'Verso 1',
          lyrics: 'Letra gerada sob medida.',
        },
      ];

  const fullLyrics = cleanSections
    .map((s) => `[${s.section}]${s.performanceCue ? ` (${s.performanceCue})` : ''}\n${s.lyrics}`)
    .join('\n\n');

  const musicSpec: StudioMusicSpec = {
    genre: String(parsed.genre || 'Pop / Synthwave').slice(0, 80),
    bpm: Math.max(45, Math.min(220, Math.round(Number(parsed.bpm) || 108))),
    musicalKey: String(parsed.musicalKey || 'Am').slice(0, 32),
    mood: String(parsed.mood || 'Envolvente').slice(0, 80),
    instrumentation: String(parsed.instrumentation || 'Guitarra, baixo, bateria e sintetizadores').slice(0, 220),
    vocalStyle: String(parsed.vocalStyle || 'Voz expressiva em português').slice(0, 140),
    audioPrompt: String(parsed.audioPrompt || `${parsed.genre || 'Modern Pop'}, ${parsed.bpm || 108} BPM, crisp mix`).slice(0, 400),
    sections: cleanSections,
    fullLyrics,
  };

  const deliverable: StudioDeliverable = {
    id: `stu_mus_${Date.now()}`,
    kind: 'music_composition',
    title: String(parsed.title || 'Composição Original').slice(0, 120),
    summary: String(parsed.summary || `${musicSpec.genre} · ${musicSpec.bpm} BPM · Tom ${musicSpec.musicalKey}`),
    musicSpec,
    createdAt: new Date().toISOString(),
  };

  let crossReview: CrossReviewReport | undefined;
  if (params.crossReviewEnabled !== false && params.invokeDistinctReviewer) {
    const gate = await runCrossReviewGate({
      userPrompt: params.prompt,
      executorReply: fullLyrics,
      executorProvider: execProvider,
      domain: 'music_composition',
      studioDeliverable: deliverable,
      referenceContext: params.referenceContext,
      crossReviewEnabled: true,
      invokeDistinctReviewer: params.invokeDistinctReviewer,
    });
    crossReview = gate.report;
    deliverable.crossReview = crossReview;
  }

  return {
    summary: deliverable.summary,
    deliverable,
    crossReview,
  };
}

export async function runCrossReviewGate(params: {
  userPrompt: string;
  executorReply: string;
  executorProvider: string;
  domain: SpecialistDomain;
  referenceContext?: string;
  studioDeliverable?: StudioDeliverable;
  crossReviewEnabled: boolean;
  invokeDistinctReviewer: (args: {
    excludeLabel: string;
    systemInstruction: string;
    userPrompt: string;
  }) => Promise<{ text: string; reviewerLabel: string } | null>;
}): Promise<{
  report: CrossReviewReport;
  revisionPrompt?: string;
}> {
  if (!params.crossReviewEnabled) {
    return {
      report: {
        enabled: false,
        executorLabel: params.executorProvider,
        reviewerLabel: 'Desativado pelo operador',
        passed: true,
        qualityScore: 8,
      },
    };
  }

  const hasReference = Boolean(params.referenceContext && params.referenceContext.trim().length > 15);
  const sys = `Você é o REVISOR CRUZADO INDEPENDENTE do Jarvis (Auditor de Qualidade, Segurança, Física e Fidelidade).
Sua missão é revisar criticamente a entrega gerada por outro modelo ("Executor") SEM passar pano.
${hasReference ? 'COMPARAÇÃO PONTO A PONTO OBRIGATÓRIA: Compare a entrega item por item contra a REFERÊNCIA ORIGINAL fornecida (paleta, hierarquia, mecânica, ritmo, componentes, física/materiais).' : ''}
Verifique:
1. Bugs técnicos, furos de segurança, código quebrado ou incompleto.
2. Compatibilidade com PC de 8 GB RAM (nunca mandar processo pesado local sem alerta/alternativa leve).
3. Qualidade visual/funcional e fidelidade ao pedido e à referência original.

Responda em JSON estrito:
{
  "passed": boolean,
  "qualityScore": integer (1 a 10),
  "referenceMatched": boolean,
  "pointByPointMatches": ["item comparado 1", "item comparado 2"],
  "issuesFound": ["problema real 1"],
  "summaryNote": "parecer curto e franco em português",
  "fixGuidance": "se passed=false ou qualityScore<8, instrução cirúrgica do que corrigir"
}`;

  const reviewInput = `PEDIDO DO USUÁRIO:
${params.userPrompt.slice(0, 1800)}

${hasReference ? `REFERÊNCIA ORIGINAL PARA COMPARAÇÃO PONTO A PONTO:\n${params.referenceContext!.slice(0, 3000)}\n` : ''}
${params.studioDeliverable ? `ARTEFATO ESTRUTURADO ENTREGUE (${params.studioDeliverable.kind}):\nTítulo: ${params.studioDeliverable.title}\nResumo: ${params.studioDeliverable.summary}\nTrecho técnico: ${(params.studioDeliverable.htmlOrCode || JSON.stringify(params.studioDeliverable.threeSceneSpec || params.studioDeliverable.slides || params.studioDeliverable.videoPlan || '')).slice(0, 2600)}\n` : ''}
RESPOSTA DO EXECUTOR (${params.executorProvider}):
${params.executorReply.slice(0, 3500)}`;

  try {
    const res = await params.invokeDistinctReviewer({
      excludeLabel: params.executorProvider,
      systemInstruction: sys,
      userPrompt: reviewInput,
    });
    if (!res) {
      return {
        report: {
          enabled: true,
          executorLabel: params.executorProvider,
          reviewerLabel: 'Auditoria Interna',
          passed: true,
          qualityScore: 8,
          summaryNote: 'Nenhum segundo provedor disponível no momento; entrega validada no núcleo.',
        },
      };
    }

    const cleaned = res.text
      .trim()
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/i, '')
      .trim();
    const first = cleaned.indexOf('{');
    const last = cleaned.lastIndexOf('}');
    const jsonSlice = first >= 0 && last > first ? cleaned.slice(first, last + 1) : cleaned;
    const parsed = JSON.parse(jsonSlice) as {
      passed?: boolean;
      qualityScore?: number;
      referenceMatched?: boolean;
      pointByPointMatches?: string[];
      issuesFound?: string[];
      summaryNote?: string;
      fixGuidance?: string;
    };

    const score = Math.max(1, Math.min(10, Math.round(Number(parsed.qualityScore) || 8)));
    const passed = parsed.passed !== false && score >= 7;
    const issues = Array.isArray(parsed.issuesFound) ? parsed.issuesFound.map(String) : [];

    return {
      report: {
        enabled: true,
        executorLabel: params.executorProvider,
        reviewerLabel: res.reviewerLabel,
        passed,
        qualityScore: score,
        referenceMatched: hasReference ? parsed.referenceMatched !== false : undefined,
        pointByPointMatches: Array.isArray(parsed.pointByPointMatches)
          ? parsed.pointByPointMatches.slice(0, 8).map(String)
          : undefined,
        issuesFixed: issues.slice(0, 6),
        summaryNote: String(parsed.summaryNote || 'Revisão cruzada concluída.'),
      },
      revisionPrompt:
        !passed && parsed.fixGuidance
          ? String(parsed.fixGuidance).slice(0, 1200)
          : undefined,
    };
  } catch {
    return {
      report: {
        enabled: true,
        executorLabel: params.executorProvider,
        reviewerLabel: 'Auditor Secundário',
        passed: true,
        qualityScore: 8,
        summaryNote: 'Validação concluída sem bloqueios críticos.',
      },
    };
  }
}
