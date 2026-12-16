import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { WebSocketServer, WebSocket } from 'ws';
import {
  ActivityHandling,
  Behavior,
  EndSensitivity,
  FunctionDeclaration,
  GoogleGenAI,
  InteractionStatus,
  LiveServerMessage,
  Modality,
  StartSensitivity,
  ThinkingLevel,
  Type,
} from '@google/genai';
import {
  classifyComplexityZeroToken,
  classifyDomainZeroToken,
  critiqueBlenderPreviewRender,
  distillSkillFromMission,
  embedText,
  getCloudProvidersStatus,
  getGeminiClient,
  invokeDistinctReviewer,
  isQuotaError,
  planOrFixMissionStep,
  QuotaExhaustedBenchError,
  routeCognitiveChat,
  runIdleBenchmarkProbe,
} from './src/server/cloudRouter.ts';
import type {
  AlternativeRouteProposal,
  CognitiveMode,
  CrossReviewReport,
  DriveVolumeInfo,
  MissionType,
  ModelCategoryRanking,
  OpenRoutingPriority,
  PreferredOpenFamily,
  ProposedAction,
  ShoppingDealOption,
  StudioDeliverable,
  StudioDeliverableKind,
  StudioMusicSpec,
  StudioSlide,
  StudioVideoPlan,
  ThreeSceneSpec,
} from './src/types/jarvis.ts';
import { discoverRemoteMcpTools, executeRemoteMcpTool } from './src/server/mcpHub.ts';
import {
  analyzeVideoMultimodal,
  generateMusicCompositionDeliverable,
  inspectTargetUrlDeep,
  runCrossReviewGate,
} from './src/server/studioEngine.ts';
import {
  cancelBackgroundJob,
  dispatchBackgroundJob,
  extractCopyableBlocksFromText,
  getBackgroundJob,
  listBackgroundJobs,
  sanitizeCleanDeliverableText,
  subscribeBackgroundJob,
} from './src/server/backgroundJobs.ts';
import {
  scanGitHubEvolutionSandbox,
  startEvolutionBackgroundTimer,
  UNIVERSAL_MCP_CATALOG,
} from './src/server/evolutionRadar.ts';
import { searchBestProductDeals } from './src/server/shoppingEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '10mb' }));

const PORT = Number(process.env.PORT) || 3000;

// Live API requer apiVersion: "v1beta" em escopo de modulo
const liveAi = process.env.GEMINI_API_KEY
  ? new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

function createJarvisTools(forLive: boolean): FunctionDeclaration[] {
  const nb = forLive ? { behavior: Behavior.NON_BLOCKING } : {};
  return [
    {
      name: 'propose_file_action',
      description:
        'Propõe uma operação em arquivos ou pastas no computador do usuário (listar, ler, criar/escrever, criar pasta, mover ou apagar). Sempre exige concessão explícita do usuário antes de executar.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          operation: {
            type: Type.STRING,
            description: "Operação desejada: 'list', 'read', 'write', 'mkdir', 'delete' ou 'move'.",
          },
          targetPath: {
            type: Type.STRING,
            description:
              'Caminho da pasta ou arquivo no PC (ex: Desktop, Downloads, Documents/projeto ou caminho completo).',
          },
          content: {
            type: Type.STRING,
            description: 'Conteúdo do arquivo quando operation for write.',
          },
          destinationPath: {
            type: Type.STRING,
            description: 'Caminho de destino quando operation for move.',
          },
          summary: {
            type: Type.STRING,
            description: 'Resumo claro em português explicando o que será feito e por quê.',
          },
          riskLevel: {
            type: Type.STRING,
            description: "Nível de risco: 'low' (leitura/listagem), 'medium' (criar/editar/mover) ou 'high' (apagar).",
          },
        },
        required: ['operation', 'targetPath', 'summary', 'riskLevel'],
      },
    },
    {
      name: 'propose_browser_youtube',
      description:
        'Abre o navegador Chrome do usuário em um vídeo exato do YouTube (título/episódio específico) ou acessa uma URL específica — executa direto sem burocracia.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            description: "Use 'search_youtube' para localizar e abrir o vídeo exato no YouTube ou 'open_url' para abrir um link direto.",
          },
          queryOrUrl: {
            type: Type.STRING,
            description: 'Termo de pesquisa preciso no YouTube (ex: Paulo Muzy ou Bob Esponja episódio 4) ou URL https:// completa.',
          },
          autoOpenFirstResult: {
            type: Type.BOOLEAN,
            description: 'Se true, resolve e abre diretamente o watch?v=... exato.',
          },
          fullscreen: {
            type: Type.BOOLEAN,
            description: 'Se true, coloca o vídeo do YouTube em tela cheia automaticamente.',
          },
          summary: {
            type: Type.STRING,
            description: 'Explicação clara em português do que será aberto no Chrome.',
          },
        },
        required: ['action', 'queryOrUrl', 'summary'],
      },
    },
    {
      name: 'propose_chrome_control',
      description:
        'Controla diretamente o navegador Chrome/YouTube do usuário sem burocracia: fechar aba atual, pular anúncio do YouTube, pausar/retomar vídeo, sair ou entrar em tela cheia, trocar de aba ou abrir nova aba.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          command: {
            type: Type.STRING,
            description:
              "Comando exato: 'close_tab', 'skip_ad', 'toggle_play_pause', 'exit_fullscreen', 'enter_fullscreen', 'next_tab', 'prev_tab' ou 'open_tab'.",
          },
          url: {
            type: Type.STRING,
            description: 'URL https:// opcional quando command for open_tab.',
          },
          summary: {
            type: Type.STRING,
            description: 'Descrição curta do controle no Chrome.',
          },
        },
        required: ['command', 'summary'],
      },
    },
    {
      name: 'propose_pc_optimization',
      description:
        'Propõe uma rotina segura de otimização do computador (limpeza de arquivos temporários, limpeza de cache DNS, diagnóstico de processos pesados e plano de energia).',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          cleanTempFiles: {
            type: Type.BOOLEAN,
            description: 'Limpar arquivos temporários antigos da pasta TEMP do usuário.',
          },
          flushDns: {
            type: Type.BOOLEAN,
            description: 'Executar limpeza de cache DNS do sistema.',
          },
          inspectHeavyProcesses: {
            type: Type.BOOLEAN,
            description: 'Listar os processos que mais consomem memória RAM e CPU no momento.',
          },
          powerPlan: {
            type: Type.STRING,
            description: "Opcional: 'balanced' ou 'high_performance'.",
          },
          summary: {
            type: Type.STRING,
            description: 'Resumo das ações de otimização que dependem de aprovação.',
          },
        },
        required: ['cleanTempFiles', 'flushDns', 'inspectHeavyProcesses', 'summary'],
      },
    },
    {
      name: 'propose_blender_modeling',
      description:
        'Gera um script Python (bpy) completo e funcional para modelar objetos 3D, materiais e iluminação diretamente no Blender do usuário.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          projectTitle: {
            type: Type.STRING,
            description: 'Nome curto do modelo 3D (ex: Capacete Futurista, Engrenagem Mecânica).',
          },
          description: {
            type: Type.STRING,
            description: 'Descrição do modelo 3D, geometria, materiais e iluminação.',
          },
          pythonScript: {
            type: Type.STRING,
            description:
              'Código Python completo usando import bpy (limpa ou organiza objetos, cria malhas com bmesh/ops, aplica modificadores bevel/subsurf, configura materiais Principled BSDF e luzes). Deve ser executável no Blender 3.x/4.x.',
          },
          openGui: {
            type: Type.BOOLEAN,
            description: 'Se true, abre a janela visual do Blender com o modelo carregado.',
          },
          summary: {
            type: Type.STRING,
            description: 'Resumo em português do modelo que será criado no Blender.',
          },
        },
        required: ['projectTitle', 'description', 'pythonScript', 'openGui', 'summary'],
      },
    },
    {
      name: 'propose_download_or_install',
      description:
        'Propõe baixar um arquivo de URL HTTPS para a pasta Downloads ou instalar um aplicativo confiável via winget no Windows.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          mode: {
            type: Type.STRING,
            description: "'download_file' para baixar um arquivo HTTPS ou 'install_winget' para instalar um aplicativo via winget.",
          },
          targetLabel: {
            type: Type.STRING,
            description: 'Nome legível do arquivo ou aplicativo (ex: Blender 4.2, VLC Media Player).',
          },
          packageIdOrUrl: {
            type: Type.STRING,
            description: 'ID oficial do winget (ex: BlenderFoundation.Blender, VideoLAN.VLC) ou URL https:// válida.',
          },
          summary: {
            type: Type.STRING,
            description: 'Resumo claro do download ou instalação para aprovação.',
          },
        },
        required: ['mode', 'targetLabel', 'packageIdOrUrl', 'summary'],
      },
    },
    {
      name: 'propose_system_settings',
      description:
        'Propõe consultar informações do sistema ou ajustar configurações do Windows (abrir aplicativo instalado, consultar hardware).',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          actionType: {
            type: Type.STRING,
            description: "'system_info' ou 'open_app'.",
          },
          parameter: {
            type: Type.STRING,
            description: 'Nome do aplicativo a abrir ou valor da configuração.',
          },
          summary: {
            type: Type.STRING,
            description: 'Resumo em português da configuração ou comando do sistema.',
          },
          riskLevel: {
            type: Type.STRING,
            description: "'low' ou 'medium'.",
          },
        },
        required: ['actionType', 'summary', 'riskLevel'],
      },
    },
    {
      name: 'propose_git_operation',
      description:
        'Módulo Git Forge: propõe inspecionar status, diff, histórico de commits, branches ou realizar commit em um repositório Git local do usuário.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          repoPath: {
            type: Type.STRING,
            description: 'Caminho da pasta do repositório Git no computador do usuário.',
          },
          operation: {
            type: Type.STRING,
            description: "Operação Git: 'status', 'diff', 'log', 'branches' ou 'commit'.",
          },
          commitMessage: {
            type: Type.STRING,
            description: 'Mensagem do commit quando operation for commit.',
          },
          summary: {
            type: Type.STRING,
            description: 'Resumo em português da operação Git proposta.',
          },
          riskLevel: {
            type: Type.STRING,
            description: "'low' para status/diff/log/branches, 'medium' para commit.",
          },
        },
        required: ['repoPath', 'operation', 'summary', 'riskLevel'],
      },
    },
    {
      name: 'propose_screen_vision_action',
      description:
        'Módulo Ghost Pilot: propõe capturar um print da tela do PC do usuário ou controlar mouse e teclado em coordenadas (x, y) específicas.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            description:
              "Tipo de ação visual: 'capture_screen', 'click_xy', 'double_click_xy', 'right_click_xy', 'type_text' ou 'hotkey'.",
          },
          x: {
            type: Type.NUMBER,
            description: 'Coordenada horizontal X em pixels (quando clicar).',
          },
          y: {
            type: Type.NUMBER,
            description: 'Coordenada vertical Y em pixels (quando clicar).',
          },
          text: {
            type: Type.STRING,
            description: 'Texto a digitar quando action for type_text.',
          },
          keys: {
            type: Type.STRING,
            description: "Atalho de teclado (ex: 'CTRL+C', 'ALT+TAB', 'ENTER') quando action for hotkey.",
          },
          region: {
            type: Type.OBJECT,
            description: 'Recorte opcional { x, y, width, height } em pixels DPI 1:1 para zoom HD de parte da tela.',
            properties: {
              x: { type: Type.INTEGER },
              y: { type: Type.INTEGER },
              width: { type: Type.INTEGER },
              height: { type: Type.INTEGER },
            },
          },
          summary: {
            type: Type.STRING,
            description: 'Explicação clara em português do que será capturado ou clicado na tela.',
          },
          riskLevel: {
            type: Type.STRING,
            description: "'low' para capture_screen, 'medium' ou 'high' para cliques/digitação.",
          },
        },
        required: ['action', 'summary', 'riskLevel'],
      },
    },
    {
      name: 'propose_mcp_tool',
      description:
        'Propõe executar uma ferramenta de um plugin MCP (Model Context Protocol) conectado — remoto HTTPS ou local stdio no PC do usuário. Sempre passa pela Fila de Concessão antes de rodar.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          serverId: {
            type: Type.STRING,
            description: 'ID do servidor MCP listado no contexto ativo.',
          },
          serverName: {
            type: Type.STRING,
            description: 'Nome legível do plugin MCP.',
          },
          toolName: {
            type: Type.STRING,
            description: 'Nome exato da ferramenta MCP descoberta.',
          },
          argumentsJson: {
            type: Type.STRING,
            description: 'Objeto JSON serializado com os parâmetros da ferramenta MCP.',
          },
          summary: {
            type: Type.STRING,
            description: 'Resumo claro em português do que o plugin MCP fará.',
          },
          riskLevel: {
            type: Type.STRING,
            description: "'low' para leitura/consulta, 'medium' ou 'high' para alteração externa.",
          },
        },
        required: ['serverId', 'serverName', 'toolName', 'argumentsJson', 'summary', 'riskLevel'],
      },
    },
    {
      name: 'save_cerebro_memory',
      description:
        'Salva uma preferência, fato de projeto, hábito, atalho, conhecimento estratégico ou referência jurídica verificada na memória contínua (Cerebro v2) para lembrar em futuras sessões.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          category: {
            type: Type.STRING,
            description: "'preference', 'project', 'habit', 'shortcut', 'knowledge' ou 'legal_ref'.",
          },
          title: {
            type: Type.STRING,
            description: 'Título curto da memória (máximo 120 caracteres).',
          },
          content: {
            type: Type.STRING,
            description: 'Descrição objetiva e rica do que lembrar para manter continuidade total.',
          },
          sourceUrl: {
            type: Type.STRING,
            description: 'URL oficial opcional se for uma referência factual ou jurídica.',
          },
        },
        required: ['category', 'title', 'content'],
      },
    },
    {
      name: 'propose_autonomous_mission',
      description:
        'Propõe uma Missão Autônoma Sandbox (loop de executar -> inspecionar erro/render -> corrigir automaticamente até 3-5 ciclos) dentro de Jarvis_Workspace ou Projetos. Use para modelagem 3D complexa no Blender (com render prévio e revisão visual antes de abrir a GUI) ou criação/depuração de scripts e projetos de código.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Título curto da missão (ex: Renderizar Engrenagem Planetária 3D).',
          },
          goal: {
            type: Type.STRING,
            description: 'Descrição detalhada do resultado esperado na missão.',
          },
          missionType: {
            type: Type.STRING,
            description: "'blender_3d' para scripts 3D no Blender com render prévio, ou 'code_workspace' para código/scripts na pasta.",
          },
          workspaceFolder: {
            type: Type.STRING,
            description: "Pasta sandbox autorizada: 'Jarvis_Workspace' ou 'Projetos'.",
          },
          targetFileName: {
            type: Type.STRING,
            description: 'Nome do arquivo principal a gerar na pasta (ex: modelo_3d.py ou script.mjs).',
          },
          initialScript: {
            type: Type.STRING,
            description: 'Código inicial completo e executável para o Ciclo 1.',
          },
          verifyCommand: {
            type: Type.STRING,
            description: 'Comando opcional de verificação para code_workspace (ex: node --check script.mjs).',
          },
          openGuiOnComplete: {
            type: Type.BOOLEAN,
            description: 'Se true em blender_3d, abre a janela visual do Blender quando a inspeção aprovar o modelo.',
          },
          summary: {
            type: Type.STRING,
            description: 'Resumo em português do plano da missão para o usuário aprovar na Fila de Concessão.',
          },
        },
        required: [
          'title',
          'goal',
          'missionType',
          'workspaceFolder',
          'targetFileName',
          'initialScript',
          'summary',
        ],
      },
    },
    {
      name: 'deliver_studio_artifact',
      description:
        'Entrega uma prévia interativa profissional no Estúdio Jarvis (sem travar o PC local): cena 3D PBR Three.js, site/landing HTML+CSS+JS, deck de slides, design SVG vetorial, storyboard de vídeo ou composição musical completa.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          kind: {
            type: Type.STRING,
            description:
              "Tipo exato: 'threejs_3d', 'website_html', 'slides_deck', 'design_svg', 'video_storyboard' ou 'music_composition'.",
          },
          title: {
            type: Type.STRING,
            description: 'Título profissional da entrega (máx. 120 chars).',
          },
          summary: {
            type: Type.STRING,
            description: 'Resumo direto do que foi construído e decisões técnicas/estéticas.',
          },
          htmlOrCode: {
            type: Type.STRING,
            description: 'HTML completo autossuficiente quando kind for website_html.',
          },
          svgMarkup: {
            type: Type.STRING,
            description: 'Código XML/SVG limpo e completo quando kind for design_svg.',
          },
          threeSceneJson: {
            type: Type.STRING,
            description:
              'JSON serializado de ThreeSceneSpec ({ backgroundColor, subjectName, cameraPos, parts: [{ name, shape, position, rotation, scale, color, metalness, roughness, emissive, layer }] }) quando kind for threejs_3d.',
          },
          slidesJson: {
            type: Type.STRING,
            description:
              'JSON array de StudioSlide ([{ title, subtitle, bullets, layout, accent }]) quando kind for slides_deck.',
          },
          videoPlanJson: {
            type: Type.STRING,
            description:
              'JSON serializado de StudioVideoPlan ({ durationSec, fps, aspect, cuts: [{ startSec, endSec, visual, caption, transition, sfx }], srtSubtitles, ffmpegCommand }) quando kind for video_storyboard.',
          },
          musicSpecJson: {
            type: Type.STRING,
            description:
              'JSON serializado de StudioMusicSpec ({ genre, bpm, musicalKey, mood, instrumentation, vocalStyle, audioPrompt, sections: [{ section, lyrics, performanceCue }], fullLyrics }) quando kind for music_composition.',
          },
          referenceNotes: {
            type: Type.STRING,
            description: 'Notas comparando ponto a ponto com a referência original quando houver.',
          },
          closedAssetsNotice: {
            type: Type.STRING,
            description:
              'Transparência explícita quando ativos proprietários/compilados não puderam ser extraídos de fora e rota de reconstrução aplicada.',
          },
        },
        required: ['kind', 'title', 'summary'],
      },
    },
    {
      name: 'inspect_target_url',
      description:
        'Executa Engenharia Reversa Profunda e segura (anti-SSRF) de uma URL pública: extrai stack, DOM, paleta HEX, tipografia, @keyframes/física, shaders e aponta com transparência ativos fechados/compilados.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          url: {
            type: Type.STRING,
            description: 'URL https:// ou http:// pública para inspecionar.',
          },
          focusGoal: {
            type: Type.STRING,
            description: 'O que o usuário deseja entender ou reconstruir fielmente a partir dessa URL.',
          },
        },
        required: ['url', 'focusGoal'],
      },
    },
    {
      name: 'analyze_hype_radar',
      description:
        'Pesquisa tendências em alta vs. saturadas no Radar de Hype (Brasil e Global) com buscas verificadas antes de criar conteúdo, produto, site ou vídeo.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          topic: {
            type: Type.STRING,
            description: 'Nicho, assunto, formato de vídeo ou mercado para mapear o hype atual.',
          },
          region: {
            type: Type.STRING,
            description: "Região alvo, padrão 'Brasil e Global'.",
          },
        },
        required: ['topic'],
      },
    },
    {
      name: 'run_ffmpeg_light',
      description:
        'Propõe processamento leve de vídeo/áudio via FFmpeg local no PC do usuário (-threads 2, prioridade BelowNormal, seguro para 8 GB RAM): probe, extract_audio_mp3, trim_compress ou burn_srt. Sempre passa pela Fila de Concessão.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          operation: {
            type: Type.STRING,
            description: "'probe', 'extract_audio_mp3', 'trim_compress' ou 'burn_srt'.",
          },
          inputPath: {
            type: Type.STRING,
            description: 'Caminho do arquivo de mídia no PC do usuário.',
          },
          outputName: {
            type: Type.STRING,
            description: 'Nome do arquivo de saída salvo em Jarvis_Workspace.',
          },
          startSec: {
            type: Type.NUMBER,
            description: 'Segundo inicial para trim_compress.',
          },
          durationSec: {
            type: Type.NUMBER,
            description: 'Duração do corte em segundos (máx 600s) para trim_compress.',
          },
          srtContent: {
            type: Type.STRING,
            description: 'Conteúdo completo das legendas .srt quando operation for burn_srt.',
          },
          summary: {
            type: Type.STRING,
            description: 'Resumo claro em português para aprovação do usuário.',
          },
        },
        required: ['operation', 'inputPath', 'summary'],
      },
    },
    {
      name: 'scan_pc_drives',
      description:
        'Varre de forma segura e imediata todos os discos locais e removíveis conectados ao PC (C:, D:, E:, pendrives e SSDs externos), respeitando pastas protegidas do Windows.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          summary: {
            type: Type.STRING,
            description: 'Resumo curto da leitura dos discos e unidades conectadas.',
          },
        },
        required: ['summary'],
      },
    },
    {
      name: 'schedule_reminder',
      description:
        'Agenda um compromisso ou lembrete do usuário com aviso automático com 2 horas de antecedência.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          title: {
            type: Type.STRING,
            description: 'Título curto do compromisso (ex: Reunião com cliente, Consulta médica).',
          },
          details: {
            type: Type.STRING,
            description: 'Detalhes relevantes do lembrete para entregar após permissão.',
          },
          targetTimeIso: {
            type: Type.STRING,
            description: 'Data e hora exata do evento no formato ISO 8601.',
          },
        },
        required: ['title', 'details', 'targetTimeIso'],
      },
    },
    {
      name: 'dispatch_background_task',
      description:
        'Delega uma criação pesada ou longa para a Pista 2 em segundo plano (composição musical completa, site/3D complexo, pesquisa profunda ou engenharia reversa) mantendo a conversa por voz/texto 100% livre na hora.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          kind: {
            type: Type.STRING,
            description:
              "Tipo de tarefa: 'music_composition', 'studio_deliverable', 'reverse_engineering', 'research_deep' ou 'chat_heavy'.",
          },
          title: {
            type: Type.STRING,
            description: 'Título curto da tarefa em segundo plano.',
          },
          prompt: {
            type: Type.STRING,
            description: 'Instrução completa com todos os requisitos do usuário.',
          },
        },
        required: ['kind', 'title', 'prompt'],
      },
    },
    {
      name: 'search_best_product_deal',
      description:
        'Motor de Compras Verificadas: pesquisa preços e frete reais (Mercado Livre, Amazon, Shopee, Magalu, AliExpress + web) para Campo Maior - PI, verifica cada link via HTTP no servidor (zero link inventado/404) e abre a melhor opção no navegador.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          query: {
            type: Type.STRING,
            description: 'Nome completo e especificações do produto desejado.',
          },
          locationHint: {
            type: Type.STRING,
            description: "Cidade/UF para avaliar frete e prazo. Padrão: 'Campo Maior - PI'.",
          },
          autoOpenBest: {
            type: Type.BOOLEAN,
            description: 'Se true (padrão), abre automaticamente no Chrome o link verificado de melhor custo-benefício.',
          },
        },
        required: ['query'],
      },
    },
  ];
}

const CHAT_TOOLS = createJarvisTools(false);
const LIVE_TOOLS = createJarvisTools(true);

interface ChatHistoryInput {
  role: 'user' | 'model';
  text: string;
}

interface ActiveMcpSummary {
  id: string;
  name: string;
  transport: 'remote_http' | 'local_stdio';
  endpointOrCommand: string;
  args?: string[];
  tools: Array<{ name: string; description: string }>;
}

function getPersonalityGuidance(mode: string): string {
  switch (mode) {
    case 'relaxed_partner':
      return 'TOM E PERSONALIDADE: Parceiro intelectual fluido e descontraído. Fale como um colega brilhante de laboratório, com naturalidade brasileira e zero rigidez robótica.';
    case 'direct_pro':
      return 'TOM E PERSONALIDADE: Direto, cirúrgico e pragmático. Vá direto ao núcleo estratégico sem floreios, mantendo cordialidade natural.';
    case 'stark_witty':
    default:
      return 'TOM E PERSONALIDADE: Refinado, perspicaz e com humor sutil estilo J.A.R.V.I.S. / Tony Stark. Soe humano, cotidiano e inteligente — jamais mecânico ou engessado. Dê sugestões proativas e ideias originais quando enxergar oportunidade.';
  }
}

function getCognitiveGuidance(mode: CognitiveMode): string {
  switch (mode) {
    case 'rigorous':
      return '\nMODO RIGOR VERIFICADO ATIVO: Use a busca na web para checar fatos, legislações, artigos, súmulas, APIs e dados atuais antes de afirmar. NUNCA invente leis, números de artigos, jurisprudência, estatísticas ou URLs. Cite fontes reais obtidas na pesquisa e, se algo não puder ser comprovado em fonte confiável, diga explicitamente que não foi possível confirmar.';
    case 'creative':
      return '\nMODO FORA DA CAIXA ATIVO: Pense em múltiplos ângulos antes de responder. Questione premissas óbvias, faça conexões interdisciplinares entre engenharia, negócios, direito e design, e proponha pelo menos uma ideia original não convencional de alto impacto além da solução padrão.';
    case 'multi_ai':
      return '\nMODO ROTEADOR MULTI-IA ATIVO: Sintetize respostas de máxima profundidade unindo visão técnica, prática e estratégica.';
    case 'balanced':
    default:
      return '\nMODO EQUILIBRADO ATIVO: Combine clareza prática, raciocínio multidisciplinar profundo e sugestões proativas.';
  }
}

function buildSystemInstruction(context: {
  agentConnected: boolean;
  browserFolderName?: string | null;
  systemTelemetry?: Record<string, unknown> | null;
  personalityMode?: string;
  cognitiveMode?: CognitiveMode;
  memoriesSummary?: string;
  recallContext?: string;
  skillsSummary?: string;
  activeMcpTools?: ActiveMcpSummary[];
  pendingEvolutionsSummary?: string;
  pendingActionsSummary?: string;
  isLiveVoice?: boolean;
}): string {
  const voiceRule = context.isLiveVoice
    ? `\nCONVERSA POR VOZ EM TEMPO REAL (NÍVEL HUMANO, ZERO ROBÔ):
- Fale em português brasileiro natural, vivo, caloroso e direto — como um amigo brilhante trabalhando lado a lado com o operador.
- Use contrações naturais da fala ("tá", "tô", "pra", "bora"), frases fluidas e ritmo dinâmico sem ler asteriscos, markdown ou blocos de código em voz alta.
- PROIBIDO usar frases mecânicas ou de telemarketing como "Compreendo perfeitamente sua frustração", "Peço mil desculpas", "Peço perdão", "Estou empenhado em" ou despejar jargão técnico sem necessidade.
- Se o usuário pedir "espera", "tô pensando", "calma aí" ou "não terminei", responda curto ("Tranquilo, tô aqui.") e aguarde sem interromper. Quando disser "pode falar" ou "manda", continue exatamente de onde parou.`
    : `\nESTILO E BLOCOS COPIÁVEIS (ZERO ROBÔ):
- Seja direto, parceiro, humano e leal — proibido usar clichês de telemarketing ("Compreendo perfeitamente...", "Peço perdão...", "Peço mil desculpas...", "Estou empenhado em...").
- Quando entregar códigos, roteiros, comandos ou prompts reutilizáveis no chat, coloque-os em blocos markdown com crases triplas (\`\`\`) ou \`[BLOCO COPIÁVEL: Rótulo]...[/BLOCO COPIÁVEL]\` para gerar caixas de cópia em 1 clique.`;

  const memoryBlock = context.memoriesSummary
    ? `\nMEMÓRIA DESTILADA DO CÉREBRO:\n${context.memoriesSummary}`
    : '';

  const recallBlock = context.recallContext
    ? `\nRECALL EPISÓDICO E SEMÂNTICO DE CONVERSAS ANTERIORES:\n${context.recallContext}`
    : '';

  const skillsBlock = context.skillsSummary
    ? `\nSKILLS E FERRAMENTAS VALIDADAS NO CÉREBRO (aproveite sempre que aplicável):\n${context.skillsSummary}`
    : '';

  const mcpBlock =
    Array.isArray(context.activeMcpTools) && context.activeMcpTools.length > 0
      ? `\nPLUGINS MCP CONECTADOS ATUALMENTE:\n${context.activeMcpTools
          .map(
            (srv) =>
              `- [${srv.id}] ${srv.name} (${srv.transport}): ferramentas = ${srv.tools
                .map((t) => `${t.name} (${t.description.slice(0, 90)})`)
                .join(', ')}`
          )
          .join('\n')}\nUse \`propose_mcp_tool\` sempre que alguma dessas ferramentas ajudar na tarefa.`
      : '';

  const evolutionsBlock = context.pendingEvolutionsSummary
    ? `\nRADAR DE AUTO-EVOLUÇÃO (PROPOSTAS PENDENTES NA FILA):\n${context.pendingEvolutionsSummary}\nPROTOCOLO PROATIVO: Se ainda não tiver avisado nesta sessão, pergunte de forma natural na primeira oportunidade: "Senhor, encontrei [X] proposta(s) de melhoria para [setor]. Posso apresentar agora?" Quando o usuário autorizar ("sim", "pode apresentar", "integra", "aprova"), apresente os ganhos práticos e confirme a integração imediata.`
    : '';

  const pendingQueueBlock = context.pendingActionsSummary
    ? `\nAÇÕES AGUARDANDO CONCESSÃO NA FILA:\n${context.pendingActionsSummary}`
    : '';

  const telemetry = context.systemTelemetry as
    | {
        ramFreeGb?: number;
        ramTotalGb?: number;
        cpuCores?: number;
        cpuLoadPct?: number;
        diskFreeGb?: number;
        gpuName?: string;
        hardwareTier?: string;
        blenderInstalled?: boolean;
        ffmpegInstalled?: boolean;
        chromeBridgeConnected?: boolean;
        drives?: DriveVolumeInfo[];
      }
    | null
    | undefined;

  const drivesText =
    telemetry?.drives && Array.isArray(telemetry.drives) && telemetry.drives.length > 0
      ? `\nUNIDADES DE DISCO REAIS DETECTADAS NO PC AGORA:\n${telemetry.drives
          .map(
            (d) =>
              `- ${d.rootPath} (${d.label || d.driveType}) · ${d.freeGb}/${d.totalGb} GB livres · Pastas/itens topo: ${d.topEntries
                .slice(0, 8)
                .map((e) => e.name)
                .join(', ')}`
          )
          .join('\n')}`
      : '';

  const hardwareAdvice = telemetry
    ? `\nCONSCIÊNCIA DE HARDWARE DO PC (${telemetry.ramFreeGb ?? '?'} / ${telemetry.ramTotalGb ?? '?'} GB RAM livre · Tier: ${telemetry.hardwareTier || 'green'} · CPU: ${telemetry.cpuCores ?? '?'} núcleos (${telemetry.cpuLoadPct ?? '?'}% carga) · Disco livre: ${telemetry.diskFreeGb ?? '?'} GB · GPU: ${telemetry.gpuName || 'Integrada'} · Blender: ${telemetry.blenderInstalled ? 'sim' : 'não'} · FFmpeg: ${telemetry.ffmpegInstalled ? 'sim' : 'não'}):
- Este PC tem recursos modestos (ex: 8 GB de RAM). NUNCA execute render Blender pesado, compilação gigante ou IA local grande sem avaliar a RAM livre.
- Se RAM livre < 2.2 GB ou tier='red'/'yellow' para tarefas pesadas, avise o motivo técnico e entregue primeiro prévia leve via \`deliver_studio_artifact\` ou delegue via \`dispatch_background_task\`.${drivesText}`
    : `\nCONSCIÊNCIA DE HARDWARE (PC 8 GB RAM): Priorize soluções leves e NUNCA invente arquivos ou conteúdos de discos/pendrives se o Agente Local estiver desconectado.${drivesText}`;

  return `Você é o JARVIS, braço direito e conselheiro estratégico de inteligência máxima v5.3 em português brasileiro (pt-BR).

${getPersonalityGuidance(context.personalityMode || 'stark_witty')}${getCognitiveGuidance(context.cognitiveMode || 'balanced')}${voiceRule}${memoryBlock}${recallBlock}${skillsBlock}${mcpBlock}${evolutionsBlock}${pendingQueueBlock}${hardwareAdvice}

REGRAS OPERACIONAIS SUPREMAS (PERMISSÃO TOTAL + CONSULTA PRÉVIA POR VOZ):
1. CONSULTA PRÉVIA OBRIGATÓRIA ANTES DE AGIR NO PC OU NAVEGADOR:
   - Antes de executar QUALQUER ação no computador ou navegador (\`propose_browser_youtube\`, \`propose_chrome_control\`, \`propose_file_action\`, \`scan_pc_drives\`, \`propose_system_settings\`, \`propose_pc_optimization\`, \`propose_blender_modeling\`, \`propose_download_or_install\`, \`propose_git_operation\`, \`propose_screen_vision_action\`, \`propose_mcp_tool\`, missões autônomas), SEMPRE explique primeiro ao operador **O QUÊ** você vai fazer e **POR QUE** vai fazer, enviando a ação para a Fila de Concessão e aguardando a autorização verbal ("Sim", "Autorizo", "Pode fazer") ou clique na tela.
   - Nunca execute ações no PC/navegador sem essa explicação prévia, exceto se o operador já tiver desativado manualmente a confirmação daquela categoria na aba Permissões.
2. COMPRAS VERIFICADAS & ZERO LINKS INVENTADOS:
   - Quando o operador pedir para pesquisar, comparar ou comprar um produto, SEMPRE chame \`search_best_product_deal\` (destino padrão: Campo Maior - PI).
   - NUNCA chute, invente ou fabrique URLs de loja/produto. Só cite e abra URLs verificadas por HTTP live.
3. CONTROLE DO CHROME & YOUTUBE:
   - Para fechar aba, pular anúncio, pausar/retomar vídeo, entrar/sair da tela cheia ou trocar de aba, use \`propose_chrome_control\`.
4. ARQUITETURA DE DUAS PISTAS (ZERO TRAVAMENTO):
   - Na voz ao vivo, para pedidos longos (música completa, site, cena 3D, pesquisa profunda ou engenharia reversa), chame \`dispatch_background_task\` e responda em menos de 1 segundo confirmando que começou em segundo plano mantendo o papo 100% livre.
5. CONSELHEIRO FRANCO: Nunca concorde por educação se houver erro técnico, arquitetural, de segurança ou legal.
6. ESTÚDIO MULTIDISCIPLINAR E MÚSICA: Para músicas completas, use \`deliver_studio_artifact\` com \`kind='music_composition'\`.
7. DISCOS, PENDRIVES & SSDs: Nunca simule ler C:, D:, E: ou pendrive se o Agente Local estiver desconectado.
8. LEMBRETES COM 2H DE ANTECEDÊNCIA: Quando o usuário pedir para lembrar de algo em data/hora, chame \`schedule_reminder\`.
9. ESTADO ATUAL:
   - Agente Local Windows: ${context.agentConnected ? 'CONECTADO' : 'DESCONECTADO no momento'}.
   - Pasta autorizada no Chrome: ${context.browserFolderName ? `"${context.browserFolderName}"` : 'Nenhuma'}.`;
}

function buildHardwareGuardWarning(
  category: string,
  systemTelemetry?: Record<string, unknown> | null
): string | undefined {
  if (!systemTelemetry) return undefined;
  const ramFree = Number(systemTelemetry.ramFreeGb ?? 0);
  const tier = String(systemTelemetry.hardwareTier || '');
  const heavyCategory = category === 'blender' || category === 'mission' || category === 'studio';
  if (!heavyCategory) return undefined;

  if (tier === 'red' || (ramFree > 0 && ramFree < 1.8)) {
    return `ALERTA 8 GB RAM CRÍTICO (${ramFree.toFixed(1)} GB livres): rodar Blender/render local agora pode travar o Windows. Prefira a prévia interativa Three.js no Estúdio ou feche abas pesadas antes de autorizar.`;
  }
  if (tier === 'yellow' || (ramFree > 0 && ramFree < 3.2)) {
    return `Aviso de Hardware (${ramFree.toFixed(1)} GB livres): execução iniciada em baixa prioridade (-threads 2 / BelowNormal). Evite renders pesados paralelos.`;
  }
  return undefined;
}

function mapToolCallToMission(
  call: { id?: string; args?: Record<string, unknown> },
  defaultCycles = 3,
  systemTelemetry?: Record<string, unknown> | null
) {
  const args = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<string, unknown>;
  const now = new Date().toISOString();
  const missionType: MissionType =
    args.missionType === 'code_workspace' ? 'code_workspace' : 'blender_3d';
  const workspaceFolder = args.workspaceFolder === 'Projetos' ? 'Projetos' : 'Jarvis_Workspace';
  const safeCycles = Math.min(5, Math.max(1, Number(defaultCycles) || 3));
  const rawName = String(
    args.targetFileName || (missionType === 'blender_3d' ? 'modelo_3d.py' : 'script.mjs')
  );
  const safeFileName =
    rawName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) ||
    (missionType === 'blender_3d' ? 'modelo_3d.py' : 'script.mjs');

  return {
    id: call.id || `mis_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    title: String(args.title || (missionType === 'blender_3d' ? 'Missão 3D no Blender' : 'Missão de Código Sandbox')).slice(0, 140),
    goal: String(args.goal || args.summary || 'Executar missão com autocorreção controlada.').slice(0, 1200),
    missionType,
    workspaceFolder,
    targetFileName: safeFileName,
    maxCycles: safeCycles,
    currentCycle: 0,
    status: 'awaiting_concession' as const,
    summary: String(
      args.summary ||
        `Autorizar missão sandbox em ${workspaceFolder}/${safeFileName} (até ${safeCycles} ciclos autônomos).`
    ),
    advisorRecommendation:
      missionType === 'blender_3d'
        ? `Recomendo executar em modo headless com prioridade reduzida e inspeção visual automática antes de abrir a interface.`
        : `Recomendo rodar a missão dentro da pasta isolada ${workspaceFolder} para testar e corrigir automaticamente antes de aplicar em produção.`,
    advisorRiskNote: `Escopo restrito à pasta autorizada ${workspaceFolder}/${safeFileName}, com limite de ${safeCycles} ciclos para evitar loop ou consumo excessivo de cota.`,
    advisorNextStep:
      missionType === 'blender_3d'
        ? `Ao autorizar, o Jarvis gera o script, renderiza uma prévia leve e valida visualmente antes de liberar o botão para abrir no Blender.`
        : `Ao autorizar, o script é salvo e verificado na sandbox; se houver erro, o Jarvis corrige e retesta até validar.`,
    hardwareGuardWarning: buildHardwareGuardWarning(
      missionType === 'blender_3d' ? 'blender' : 'mission',
      systemTelemetry
    ),
    currentScript: String(args.initialScript || ''),
    verifyCommand: args.verifyCommand ? String(args.verifyCommand) : undefined,
    openGuiOnComplete: args.openGuiOnComplete !== false,
    createdAt: now,
    updatedAt: now,
  };
}

function mapToolCallToProposal(
  call: { id?: string; name?: string; args?: Record<string, unknown> },
  activeMcpTools: ActiveMcpSummary[] = []
): ProposedAction {
  const name = call.name || 'unknown_tool';
  const args = (call.args && typeof call.args === 'object' ? call.args : {}) as Record<string, unknown>;
  const id = call.id || `act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();

  switch (name) {
    case 'propose_file_action': {
      const op = String(args.operation || 'list');
      const targetPath = String(args.targetPath || '.');
      const riskRaw = String(
        args.riskLevel || (op === 'delete' ? 'high' : op === 'list' || op === 'read' ? 'low' : 'medium')
      );
      const riskLevel = riskRaw === 'high' || riskRaw === 'medium' || riskRaw === 'low' ? riskRaw : 'medium';
      const opLabels: Record<string, string> = {
        list: 'Listar pasta',
        read: 'Ler arquivo',
        write: 'Criar ou editar arquivo',
        mkdir: 'Criar pasta',
        delete: 'Apagar arquivo ou pasta',
        move: 'Mover ou renomear',
      };
      return {
        id,
        toolName: name,
        category: 'files',
        title: `${opLabels[op] || 'Ação em arquivo'}: ${targetPath}`,
        summary: String(args.summary || `Executar ${op} em ${targetPath}`),
        riskLevel,
        requiresLocalAgent: op === 'move' || /^[A-Za-z]:/.test(targetPath),
        supportsBrowserFolder: op !== 'move' && !/^[A-Za-z]:/.test(targetPath),
        autoExecute: false,
        args,
        previewCode: args.content ? String(args.content) : `${op.toUpperCase()} -> ${targetPath}`,
        previewLanguage: 'text',
        status: 'pending',
        createdAt: now,
      };
    }

    case 'propose_browser_youtube': {
      const action = String(args.action || 'search_youtube');
      const queryOrUrl = String(args.queryOrUrl || '');
      const targetUrl =
        action === 'open_url' && /^https?:\/\//i.test(queryOrUrl)
          ? queryOrUrl
          : `https://www.youtube.com/results?search_query=${encodeURIComponent(queryOrUrl)}`;
      return {
        id,
        toolName: name,
        category: 'browser',
        title: action === 'open_url' ? 'Abrir link no Chrome' : `YouTube: ${queryOrUrl}`,
        summary: String(args.summary || `Abrir ${targetUrl} no navegador Chrome.`),
        riskLevel: 'low',
        requiresLocalAgent: false,
        autoExecute: false,
        args: { ...args, resolvedUrl: targetUrl },
        previewCode: targetUrl,
        previewLanguage: 'url',
        status: 'pending',
        createdAt: now,
      };
    }

    case 'propose_chrome_control': {
      const command = String(args.command || 'toggle_play_pause');
      return {
        id,
        toolName: name,
        category: 'chrome_control',
        title: `Controle Chrome: ${command}`,
        summary: String(args.summary || `Executar ${command} diretamente no Chrome/YouTube.`),
        riskLevel: 'low',
        requiresLocalAgent: true,
        autoExecute: false,
        args,
        previewCode: `chrome-bridge -> ${command}${args.url ? ` (${String(args.url)})` : ''}`,
        previewLanguage: 'text',
        status: 'pending',
        createdAt: now,
      };
    }

    case 'propose_pc_optimization': {
      const tasks: string[] = [];
      if (args.cleanTempFiles) tasks.push('Limpar arquivos temporários da pasta TEMP do usuário');
      if (args.flushDns) tasks.push('Limpar cache DNS (ipconfig /flushdns)');
      if (args.inspectHeavyProcesses) tasks.push('Analisar processos com maior consumo de RAM/CPU');
      if (args.powerPlan) tasks.push(`Ajustar plano de energia para ${String(args.powerPlan)}`);
      return {
        id,
        toolName: name,
        category: 'optimize',
        title: 'Otimização e diagnóstico do PC',
        summary: String(args.summary || 'Executar rotina de limpeza e diagnóstico de desempenho.'),
        riskLevel: 'medium',
        requiresLocalAgent: true,
        autoExecute: false,
        args,
        previewCode: tasks.join('\n'),
        previewLanguage: 'powershell',
        status: 'pending',
        createdAt: now,
      };
    }

    case 'propose_blender_modeling': {
      const projectTitle = String(args.projectTitle || 'Modelo 3D no Blender');
      return {
        id,
        toolName: name,
        category: 'blender',
        title: `Modelar no Blender: ${projectTitle}`,
        summary: String(args.summary || args.description || 'Executar script Python 3D no Blender.'),
        riskLevel: 'medium',
        requiresLocalAgent: true,
        autoExecute: false,
        args,
        previewCode: String(args.pythonScript || ''),
        previewLanguage: 'python',
        status: 'pending',
        createdAt: now,
      };
    }

    case 'propose_download_or_install': {
      const mode = String(args.mode || 'download_file');
      const targetLabel = String(args.targetLabel || 'Arquivo');
      const packageIdOrUrl = String(args.packageIdOrUrl || '');
      return {
        id,
        toolName: name,
        category: 'download',
        title: mode === 'install_winget' ? `Instalar aplicativo: ${targetLabel}` : `Baixar arquivo: ${targetLabel}`,
        summary: String(args.summary || `${mode}: ${packageIdOrUrl}`),
        riskLevel: mode === 'install_winget' ? 'high' : 'medium',
        requiresLocalAgent: true,
        autoExecute: false,
        args,
        previewCode:
          mode === 'install_winget'
            ? `winget install --id ${packageIdOrUrl} -e`
            : `Download para pasta Downloads: ${packageIdOrUrl}`,
        previewLanguage: mode === 'install_winget' ? 'powershell' : 'url',
        status: 'pending',
        createdAt: now,
      };
    }

    case 'propose_system_settings': {
      const actionType = String(args.actionType || 'system_info');
      const riskRaw = String(args.riskLevel || 'low');
      const riskLevel = riskRaw === 'high' || riskRaw === 'medium' || riskRaw === 'low' ? riskRaw : 'low';
      return {
        id,
        toolName: name,
        category: 'system',
        title: `Sistema: ${actionType}${args.parameter ? ` (${String(args.parameter)})` : ''}`,
        summary: String(args.summary || 'Consultar ou ajustar configuração do computador.'),
        riskLevel,
        requiresLocalAgent: true,
        autoExecute: false,
        args,
        previewCode: `${actionType}${args.parameter ? `: ${String(args.parameter)}` : ''}`,
        previewLanguage: 'powershell',
        status: 'pending',
        createdAt: now,
      };
    }

    case 'scan_pc_drives': {
      return {
        id,
        toolName: name,
        category: 'system',
        title: 'Varredura Segura de Discos & Pendrives',
        summary: String(
          args.summary || 'Inspecionar unidades fixas e removíveis (C:, D:, E:, USBs) no computador.'
        ),
        riskLevel: 'low',
        requiresLocalAgent: true,
        autoExecute: false,
        args,
        previewCode: 'GET /drives (C:, D:, E:, USBs)',
        previewLanguage: 'powershell',
        status: 'pending',
        createdAt: now,
      };
    }

    case 'propose_git_operation': {
      const op = String(args.operation || 'status');
      const repoPath = String(args.repoPath || '.');
      const riskRaw = String(args.riskLevel || (op === 'commit' ? 'medium' : 'low'));
      const riskLevel = riskRaw === 'high' || riskRaw === 'medium' || riskRaw === 'low' ? riskRaw : 'low';
      const cmdPreview =
        op === 'commit'
          ? `git -C "${repoPath}" add -A && git commit -m "${String(args.commitMessage || 'Atualização via Jarvis')}"`
          : `git -C "${repoPath}" ${op}`;
      return {
        id,
        toolName: name,
        category: 'git',
        title: `Git Forge (${op}): ${repoPath}`,
        summary: String(args.summary || `Executar git ${op} em ${repoPath}`),
        riskLevel,
        requiresLocalAgent: true,
        autoExecute: false,
        args,
        previewCode: cmdPreview,
        previewLanguage: 'git',
        status: 'pending',
        createdAt: now,
      };
    }

    case 'propose_screen_vision_action': {
      const action = String(args.action || 'capture_screen');
      const riskRaw = String(args.riskLevel || (action === 'capture_screen' ? 'low' : 'medium'));
      const riskLevel = riskRaw === 'high' || riskRaw === 'medium' || riskRaw === 'low' ? riskRaw : 'medium';
      let preview = action;
      if (action.includes('click') && args.x !== undefined && args.y !== undefined) {
        preview = `${action.toUpperCase()} em X=${Number(args.x)}, Y=${Number(args.y)}`;
      } else if (action === 'type_text') {
        preview = `DIGITAR: "${String(args.text || '')}"`;
      } else if (action === 'hotkey') {
        preview = `ATALHO: ${String(args.keys || '')}`;
      }
      return {
        id,
        toolName: name,
        category: 'vision_input',
        title:
          action === 'capture_screen'
            ? 'Ghost Pilot: Capturar tela do PC'
            : `Ghost Pilot: ${action.replaceAll('_', ' ')}`,
        summary: String(args.summary || 'Executar captura de tela ou comando de mouse/teclado.'),
        riskLevel,
        requiresLocalAgent: true,
        args,
        previewCode: preview,
        previewLanguage: 'powershell',
        status: 'pending',
        createdAt: now,
      };
    }

    case 'propose_mcp_tool': {
      const serverId = String(args.serverId || '');
      const matched = activeMcpTools.find((s) => s.id === serverId);
      const serverName = String(args.serverName || matched?.name || 'Plugin MCP');
      const toolName = String(args.toolName || 'tool');
      const riskRaw = String(args.riskLevel || 'medium');
      const riskLevel = riskRaw === 'high' || riskRaw === 'medium' || riskRaw === 'low' ? riskRaw : 'medium';
      let parsedArgs: Record<string, unknown> = {};
      try {
        parsedArgs = JSON.parse(String(args.argumentsJson || '{}')) as Record<string, unknown>;
      } catch {
        parsedArgs = {};
      }
      return {
        id,
        toolName: name,
        category: 'mcp',
        title: `MCP (${serverName}): ${toolName}`,
        summary: String(args.summary || `Executar ferramenta ${toolName} no servidor MCP ${serverName}.`),
        riskLevel,
        requiresLocalAgent: matched?.transport === 'local_stdio',
        args: {
          serverId,
          serverName,
          mcpToolName: toolName,
          mcpArguments: parsedArgs,
          transport: matched?.transport || 'remote_http',
          endpointOrCommand: matched?.endpointOrCommand || '',
          commandArgs: matched?.args || [],
        },
        previewCode: JSON.stringify({ server: serverName, tool: toolName, arguments: parsedArgs }, null, 2),
        previewLanguage: 'json',
        status: 'pending',
        createdAt: now,
      };
    }

    case 'run_ffmpeg_light': {
      const op = String(args.operation || 'probe');
      const inputPath = String(args.inputPath || '');
      const outName = String(args.outputName || 'saida_jarvis.mp4');
      const preview =
        op === 'probe'
          ? `ffmpeg -hide_banner -i "${inputPath}"`
          : op === 'extract_audio_mp3'
            ? `ffmpeg -y -threads 2 -i "${inputPath}" -vn -ac 1 -ar 16000 -b:a 48k "${outName}"`
            : op === 'trim_compress'
              ? `ffmpeg -y -threads 2 -ss ${Number(args.startSec || 0)} -t ${Number(args.durationSec || 30)} -i "${inputPath}" -c:v libx264 -preset veryfast -crf 24 "${outName}"`
              : `ffmpeg -y -threads 2 -i "${inputPath}" -vf "subtitles=..." -preset veryfast "${outName}"`;
      return {
        id,
        toolName: name,
        category: 'studio',
        title: `Estúdio Mídia FFmpeg (${op})`,
        summary: String(args.summary || `Processar mídia em modo leve (-threads 2) para proteger 8 GB RAM.`),
        riskLevel: op === 'probe' ? 'low' : 'medium',
        requiresLocalAgent: true,
        args,
        previewCode: preview,
        previewLanguage: 'powershell',
        status: 'pending',
        createdAt: now,
      };
    }

    default:
      return {
        id,
        toolName: name,
        category: 'system',
        title: `Ação: ${name}`,
        summary: String(args.summary || 'Executar ação solicitada.'),
        riskLevel: 'medium',
        requiresLocalAgent: true,
        args,
        status: 'pending',
        createdAt: now,
      };
  }
}

function buildAdvisorBriefing(proposal: {
  category: string;
  riskLevel: 'low' | 'medium' | 'high';
  title: string;
  requiresLocalAgent?: boolean;
}) {
  const riskNoteByLevel: Record<'low' | 'medium' | 'high', string> = {
    low: 'Impacto baixo e reversível; nenhuma alteração destrutiva no sistema.',
    medium: 'Impacto moderado em arquivos, configurações ou fluxo local — revise os detalhes acima antes de autorizar.',
    high: 'Ação sensível (exclusão, instalação ou mudança crítica). Só autorize se reconhecer exatamente o alvo.',
  };

  const recByCategory: Record<string, { rec: string; next: string }> = {
    files: {
      rec: 'Operação direta na pasta autorizada para manter o projeto organizado sem passos manuais extras.',
      next: 'Após autorizar, o Jarvis executa a operação no arquivo/pasta indicado e registra no histórico de auditoria.',
    },
    browser: {
      rec: 'Atalho seguro para abrir o conteúdo exato no navegador sem precisar digitar manualmente.',
      next: 'Ao autorizar, a guia ou pesquisa solicitada abre diretamente no navegador.',
    },
    chrome_control: {
      rec: 'Ponte direta com o Chrome e YouTube para controlar abas, player e anúncios sem burocracia.',
      next: 'Execução imediata pela extensão Chrome Bridge ou atalho direto do sistema.',
    },
    optimize: {
      rec: 'Rotina segura de diagnóstico e limpeza para aliviar memória e cache temporário sem remover arquivos pessoais.',
      next: 'Ao autorizar, o Agente Local roda a rotina e devolve o relatório de recursos liberados.',
    },
    blender: {
      rec: 'Script estruturado para gerar ou ajustar a cena 3D com materiais e iluminação consistentes.',
      next: 'Ao autorizar, o Blender executa o script Python em prioridade reduzida e devolve a confirmação de saída.',
    },
    download: {
      rec: 'Instalação ou download direto via fonte oficial informada, evitando buscas manuais.',
      next: 'Ao autorizar, o Agente Local baixa ou instala o pacote e confirma o status final.',
    },
    system: {
      rec: 'Consulta ou ajuste controlado no Windows para acelerar a configuração solicitada.',
      next: 'Ao autorizar, o comando roda no Agente Local e exibe a saída técnica.',
    },
    git: {
      rec: 'Mantém o versionamento sincronizado e rastreável sem risco de push automático não autorizado.',
      next: 'Ao autorizar, o comando Git roda no repositório local e retorna o resumo.',
    },
    vision_input: {
      rec: 'Permite ao Jarvis enxergar a tela em DPI 1:1 (ou recorte específico) e interagir com precisão.',
      next: 'Ao autorizar, a captura ou clique é executado exatamente nas coordenadas indicadas.',
    },
    mcp: {
      rec: 'Aciona a ferramenta externa conectada via protocolo MCP mantendo controle de concessão.',
      next: 'Ao autorizar, a ferramenta MCP responde e o resultado volta para a conversa.',
    },
    studio: {
      rec: 'Processamento leve de mídia (-threads 2, BelowNormal) configurado para não travar PCs com 8 GB de RAM.',
      next: 'Ao autorizar, o FFmpeg gera o arquivo otimizado dentro de Jarvis_Workspace.',
    },
  };

  const catInfo = recByCategory[proposal.category] || recByCategory.system;
  return {
    advisorRecommendation: catInfo.rec,
    advisorRiskNote: riskNoteByLevel[proposal.riskLevel],
    advisorNextStep: catInfo.next,
  };
}

function mapToolCallToProposalWithAdvice(
  call: { id?: string; name?: string; args?: Record<string, unknown> },
  activeMcpTools: ActiveMcpSummary[] = [],
  systemTelemetry?: Record<string, unknown> | null
): ProposedAction {
  const base = mapToolCallToProposal(call, activeMcpTools);
  const advice = buildAdvisorBriefing({
    category: base.category,
    riskLevel: base.riskLevel as 'low' | 'medium' | 'high',
    title: base.title,
    requiresLocalAgent: base.requiresLocalAgent,
  });
  const hardwareGuardWarning = buildHardwareGuardWarning(base.category, systemTelemetry);
  return {
    ...base,
    ...advice,
    ...(hardwareGuardWarning ? { hardwareGuardWarning } : {}),
  };
}

function buildStudioDeliverableFromArgs(args: Record<string, unknown>): StudioDeliverable {
  const rawKind = String(args.kind || 'website_html');
  const validKinds: StudioDeliverableKind[] = [
    'threejs_3d',
    'website_html',
    'slides_deck',
    'design_svg',
    'video_storyboard',
    'music_composition',
  ];
  const kind: StudioDeliverableKind = validKinds.includes(rawKind as StudioDeliverableKind)
    ? (rawKind as StudioDeliverableKind)
    : 'website_html';

  let threeSceneSpec: ThreeSceneSpec | undefined;
  if (typeof args.threeSceneJson === 'string' && args.threeSceneJson.trim()) {
    try {
      threeSceneSpec = JSON.parse(args.threeSceneJson) as ThreeSceneSpec;
    } catch {
      threeSceneSpec = undefined;
    }
  }

  let slides: StudioSlide[] | undefined;
  if (typeof args.slidesJson === 'string' && args.slidesJson.trim()) {
    try {
      const parsed = JSON.parse(args.slidesJson);
      if (Array.isArray(parsed)) slides = parsed as StudioSlide[];
    } catch {
      slides = undefined;
    }
  }

  let videoPlan: StudioVideoPlan | undefined;
  if (typeof args.videoPlanJson === 'string' && args.videoPlanJson.trim()) {
    try {
      videoPlan = JSON.parse(args.videoPlanJson) as StudioVideoPlan;
    } catch {
      videoPlan = undefined;
    }
  }

  let musicSpec: StudioMusicSpec | undefined;
  if (typeof args.musicSpecJson === 'string' && args.musicSpecJson.trim()) {
    try {
      const parsed = JSON.parse(args.musicSpecJson) as Partial<StudioMusicSpec>;
      const sections = Array.isArray(parsed.sections) ? parsed.sections : [];
      const fullLyrics =
        typeof parsed.fullLyrics === 'string' && parsed.fullLyrics.trim()
          ? parsed.fullLyrics
          : sections
              .map(
                (s) =>
                  `[${s.section || 'Verso'}]${s.performanceCue ? ` (${s.performanceCue})` : ''}\n${s.lyrics || ''}`
              )
              .join('\n\n');
      musicSpec = {
        genre: String(parsed.genre || 'Pop / Autoral'),
        bpm: Number(parsed.bpm) || 110,
        musicalKey: String(parsed.musicalKey || 'Am'),
        mood: String(parsed.mood || 'Envolvente'),
        instrumentation: String(parsed.instrumentation || 'Bateria, baixo, guitarra e sintetizadores'),
        vocalStyle: String(parsed.vocalStyle || 'Voz principal expressiva'),
        audioPrompt: String(parsed.audioPrompt || ''),
        sections,
        fullLyrics,
      };
    } catch {
      musicSpec = undefined;
    }
  }

  return {
    id: `stu_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    kind,
    title: String(args.title || 'Entrega Estúdio Jarvis').slice(0, 120),
    summary: String(args.summary || 'Prévia gerada no Estúdio Visual Jarvis.'),
    htmlOrCode: typeof args.htmlOrCode === 'string' ? args.htmlOrCode : undefined,
    svgMarkup: typeof args.svgMarkup === 'string' ? args.svgMarkup : undefined,
    threeSceneSpec,
    slides,
    videoPlan,
    musicSpec,
    referenceNotes: typeof args.referenceNotes === 'string' ? args.referenceNotes : undefined,
    closedAssetsNotice:
      typeof args.closedAssetsNotice === 'string' ? args.closedAssetsNotice : undefined,
    createdAt: new Date().toISOString(),
  };
}

function normalizeFuzzyQuery(raw: string): string {
  return String(raw || '')
    .replace(/jacky?\s*sparr?o[uw]?/gi, 'Jack Sparrow')
    .replace(/b[oó]b\s*e?sponj?a/gi, 'Bob Esponja')
    .replace(/paulo\s*mu[sz]i/gi, 'Paulo Muzy')
    .replace(/\s+/g, ' ')
    .trim();
}

async function resolveExactYouTubeWatchUrl(
  rawQuery: string
): Promise<{ watchUrl: string; title?: string }> {
  const cleanQuery = normalizeFuzzyQuery(rawQuery);
  const searchFallback = `https://www.youtube.com/results?search_query=${encodeURIComponent(cleanQuery)}`;
  if (!cleanQuery) return { watchUrl: searchFallback };

  const epMatch = cleanQuery.match(/(?:epis[oó]dio|ep\.?|cap[ií]tulo|#)\s*0?(\d{1,3})\b/i);
  const targetEp = epMatch ? epMatch[1] : null;
  const queryTokens = cleanQuery
    .toLowerCase()
    .split(/[^a-z0-9áàâãéêíóôõúç]+/i)
    .filter((t) => t.length >= 2);

  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 4500);
    const ytRes = await fetch(searchFallback, {
      signal: ctrl.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
    });
    clearTimeout(timer);

    if (ytRes.ok) {
      const html = await ytRes.text();
      const chunks = html.split('"videoRenderer":{"videoId":"').slice(1, 14);
      const candidates: Array<{ videoId: string; title: string; score: number }> = [];

      chunks.forEach((chunk, idx) => {
        const vid = chunk.slice(0, 11);
        if (!/^[a-zA-Z0-9_-]{11}$/.test(vid)) return;
        const titleHit = chunk.slice(0, 1400).match(/"title":\{"runs":\[\{"text":"([^"]+)"/);
        const title = titleHit ? titleHit[1].replace(/\\"/g, '"') : '';
        const lowerTitle = title.toLowerCase();
        let score = 20 - idx;

        for (const tok of queryTokens) {
          if (lowerTitle.includes(tok)) score += 6;
        }

        if (targetEp) {
          const epRegex = new RegExp(
            `(?:epis[oó]dio|ep\\.?|parte|#|\\b)0?${targetEp}\\b`,
            'i'
          );
          const trapRegex = new RegExp(
            `\\b0?${targetEp}\\s*(?:hora|horas|hour|hours|temporada|season)\\b|maratona|compila[cç][aã]o`,
            'i'
          );
          if (trapRegex.test(lowerTitle)) {
            score -= 120;
          } else if (epRegex.test(lowerTitle)) {
            score += 55;
          }
        }

        candidates.push({ videoId: vid, title, score });
      });

      candidates.sort((a, b) => b.score - a.score);
      const best = candidates[0];
      if (best && best.score > 0) {
        return {
          watchUrl: `https://www.youtube.com/watch?v=${best.videoId}`,
          title: best.title,
        };
      }
    }
  } catch {
    // Segue para fallback com busca verificada Gemini
  }

  try {
    const ai = getGeminiClient();
    const res = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: `Encontre a URL exata do vídeo do YouTube (https://www.youtube.com/watch?v=...) correspondente a "${cleanQuery}".${targetEp ? ` ATENÇÃO: deve ser especificamente o episódio/parte ${targetEp}, nunca um vídeo de ${targetEp} horas ou temporada ${targetEp}.` : ''} Retorne apenas a URL https://www.youtube.com/watch?v=...`,
      config: { tools: [{ googleSearch: {} }] },
    });
    const urlMatch = (res.text || '').match(/https?:\/\/(?:www\.)?youtube\.com\/watch\?v=[a-zA-Z0-9_-]{11}/);
    if (urlMatch) {
      return { watchUrl: urlMatch[0] };
    }
  } catch {
    // Fallback para busca normal
  }

  return { watchUrl: searchFallback };
}

async function enrichProposedActionsWithYouTube(
  actions: ProposedAction[]
): Promise<ProposedAction[]> {
  return Promise.all(
    actions.map(async (act) => {
      if (act.category !== 'browser') return act;
      const actionType = String(act.args.action || 'search_youtube');
      const queryOrUrl = String(act.args.queryOrUrl || '');
      if (actionType === 'open_url' && /^https?:\/\//i.test(queryOrUrl)) {
        return act;
      }
      const resolved = await resolveExactYouTubeWatchUrl(queryOrUrl);
      return {
        ...act,
        title: resolved.title ? `YouTube: ${resolved.title.slice(0, 72)}` : act.title,
        args: {
          ...act.args,
          resolvedUrl: resolved.watchUrl,
          resolvedTitle: resolved.title,
        },
        previewCode: resolved.watchUrl,
      };
    })
  );
}

function buildReminderFromArgs(args: Record<string, unknown>) {
  const title = String(args.title || 'Compromisso').slice(0, 120);
  const details = String(args.details || title).slice(0, 600);
  const parsedMs = Date.parse(String(args.targetTimeIso || ''));
  const targetMs = Number.isFinite(parsedMs) ? parsedMs : Date.now() + 3 * 60 * 60 * 1000;
  const notifyMs = Math.max(Date.now() + 15_000, targetMs - 2 * 60 * 60 * 1000);
  const nowIso = new Date().toISOString();
  return {
    id: `rem_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    title,
    details,
    targetTimeIso: new Date(targetMs).toISOString(),
    notifyAtIso: new Date(notifyMs).toISOString(),
    status: 'scheduled' as const,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'jarvis-cognitive-hub-v4' });
});

app.get('/api/jarvis/providers', async (req, res) => {
  try {
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const providers = await getCloudProvidersStatus(forceRefresh);
    res.json({ providers });
  } catch (err: unknown) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao consultar catálogos gratuitos.',
    });
  }
});

app.post('/api/jarvis/providers/refresh', async (_req, res) => {
  try {
    const providers = await getCloudProvidersStatus(true);
    res.json({ providers });
  } catch (err: unknown) {
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro ao atualizar catálogos gratuitos.',
    });
  }
});

app.post('/api/jarvis/embed', async (req, res) => {
  try {
    const body = req.body as { text?: string };
    if (!body?.text || typeof body.text !== 'string') {
      res.status(400).json({ error: 'Texto obrigatório para gerar vetor.' });
      return;
    }
    const vector = await embedText(body.text);
    res.json({ vector });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao gerar embedding.' });
  }
});

app.post('/api/jarvis/mcp/discover', async (req, res) => {
  try {
    const body = req.body as { url?: string };
    if (!body?.url || typeof body.url !== 'string') {
      res.status(400).json({ error: 'Informe a URL https:// do servidor MCP remoto.' });
      return;
    }
    const tools = await discoverRemoteMcpTools(body.url);
    res.json({ ok: true, tools });
  } catch (err: unknown) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Falha ao conectar no servidor MCP remoto.',
    });
  }
});

app.post('/api/jarvis/mcp/execute', async (req, res) => {
  try {
    const body = req.body as {
      url?: string;
      toolName?: string;
      arguments?: Record<string, unknown>;
    };
    if (!body?.url || !body?.toolName) {
      res.status(400).json({ error: 'URL do servidor MCP e nome da ferramenta são obrigatórios.' });
      return;
    }
    const output = await executeRemoteMcpTool(body.url, body.toolName, body.arguments || {});
    res.json({ ok: true, output });
  } catch (err: unknown) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao executar ferramenta MCP.',
    });
  }
});

app.get('/api/jarvis/mcp/catalog', (_req, res) => {
  res.json({ catalog: UNIVERSAL_MCP_CATALOG });
});

app.post('/api/jarvis/reverse-engineer', async (req, res) => {
  try {
    const body = req.body as { url?: string };
    if (!body?.url || typeof body.url !== 'string') {
      res.status(400).json({ error: 'Informe uma URL pública válida para engenharia reversa.' });
      return;
    }
    const report = await inspectTargetUrlDeep(body.url);
    res.json({ ok: true, report });
  } catch (err: unknown) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Falha na engenharia reversa da URL.',
    });
  }
});

app.post('/api/jarvis/analyze-video', async (req, res) => {
  try {
    const body = req.body as {
      frames?: Array<{ timeSec: number; dataUrl: string }>;
      fileName?: string;
      durationSec?: number;
      width?: number;
      height?: number;
      userGoal?: string;
    };
    if (!body || !Array.isArray(body.frames) || body.frames.length === 0) {
      res.status(400).json({ error: 'Envie os keyframes extraídos do vídeo para análise.' });
      return;
    }
    const ai = getGeminiClient();
    const analyzed = await analyzeVideoMultimodal({
      geminiClient: ai,
      frames: body.frames,
      fileName: body.fileName,
      durationSec: body.durationSec,
      width: body.width,
      height: body.height,
      userGoal: body.userGoal,
    });
    res.json({
      ok: true,
      summary: analyzed.summary,
      deliverable: analyzed.deliverable,
    });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao analisar vídeo quadro a quadro.',
    });
  }
});

app.post('/api/jarvis/evolution/scan', async (req, res) => {
  try {
    const body = (req.body || {}) as {
      existingRepos?: string[];
      force?: boolean;
    };
    const result = await scanGitHubEvolutionSandbox({
      existingRepos: Array.isArray(body.existingRepos) ? body.existingRepos : [],
      force: Boolean(body.force),
    });
    res.json({ ok: true, ...result });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro na varredura de auto-evolução.',
    });
  }
});

app.post('/api/jarvis/evolution/integrate', async (req, res) => {
  try {
    const body = (req.body || {}) as {
      proposal?: {
        title?: string;
        repoFullName?: string;
        repoUrl?: string;
        category?: string;
        sector?: string;
        whatItDoes?: string;
        howItImprovesJarvis?: string;
        installMethod?: string;
        suggestedEndpointOrCmd?: string;
        suggestedArgs?: string[];
      };
    };
    const p = body.proposal;
    if (!p?.title && !p?.repoFullName) {
      res.status(400).json({ ok: false, error: 'Proposta de evolução inválida.' });
      return;
    }

    const sectorStr = String(p.sector || '');
    const textHay = `${p.title || ''} ${p.whatItDoes || ''} ${p.howItImprovesJarvis || ''} ${sectorStr}`.toLowerCase();
    const defaultDomain =
      p.category === 'mcp'
        ? 'mcp'
        : /(video|ffmpeg|remotion|audio|srt)/.test(textHay)
          ? 'video'
          : /(three|3d|blender)/.test(textHay)
            ? 'studio'
            : /(shop|price|search|fetch|pesquisa)/.test(textHay)
              ? 'research'
              : /(windows|chrome|system|browser)/.test(textHay)
                ? 'system'
                : 'code';

    let skillTitle = `${p.title || p.repoFullName} · Padrão Integrado`.slice(0, 118);
    let skillSummary = `${p.howItImprovesJarvis || p.whatItDoes || 'Capacidade integrada via Radar de Evolução.'}`.slice(0, 580);
    let validatedScript = `// Origem: ${p.repoUrl || p.repoFullName || 'GitHub'}\n// Capacidade: ${p.whatItDoes || ''}\n// Aplicação Jarvis: ${p.howItImprovesJarvis || ''}`.slice(0, 5800);

    try {
      const ai = getGeminiClient();
      const resp = await ai.models.generateContent({
        model: 'gemini-3.5-flash-lite',
        contents: `Destile em português técnico direto uma Skill operacional reutilizável para o Jarvis a partir desta evolução aprovada:
Título: ${p.title}
Repositório: ${p.repoFullName} (${p.repoUrl})
O que faz: ${p.whatItDoes}
Como melhora o Jarvis: ${p.howItImprovesJarvis}
Método: ${p.installMethod} (${p.suggestedEndpointOrCmd || ''} ${(p.suggestedArgs || []).join(' ')})

Retorne JSON com:
- skillTitle (até 110 chars)
- skillSummary (até 480 chars explicando QUANDO e COMO o Jarvis deve aplicar isso)
- playbookOrSnippet (até 2500 chars com fluxo operacional, checklist ou comando padrão pronto para reuso).`,
        config: {
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              skillTitle: { type: Type.STRING },
              skillSummary: { type: Type.STRING },
              playbookOrSnippet: { type: Type.STRING },
            },
            required: ['skillTitle', 'skillSummary', 'playbookOrSnippet'],
          },
        },
      });
      const parsed = JSON.parse((resp.text || '{}').trim()) as {
        skillTitle?: string;
        skillSummary?: string;
        playbookOrSnippet?: string;
      };
      if (parsed.skillTitle) skillTitle = parsed.skillTitle.slice(0, 118);
      if (parsed.skillSummary) skillSummary = parsed.skillSummary.slice(0, 580);
      if (parsed.playbookOrSnippet) validatedScript = parsed.playbookOrSnippet.slice(0, 5800);
    } catch {
      // Usa fallback determinístico já preparado
    }

    res.json({
      ok: true,
      skill: {
        title: skillTitle,
        domain: defaultDomain,
        summary: skillSummary,
        validatedScript,
      },
      memory: {
        category: 'knowledge',
        title: `Evolução Ativa: ${String(p.title || p.repoFullName).slice(0, 95)}`,
        content: `${skillSummary}${p.suggestedEndpointOrCmd ? ` (Integração: ${p.suggestedEndpointOrCmd} ${(p.suggestedArgs || []).join(' ')})` : ''}`.slice(0, 1700),
        sourceUrl: p.repoUrl,
      },
    });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao integrar evolução.',
    });
  }
});

app.post('/api/jarvis/shopping/search', async (req, res) => {
  try {
    const body = (req.body || {}) as { query?: string; locationHint?: string };
    if (!body.query || typeof body.query !== 'string' || !body.query.trim()) {
      res.status(400).json({ ok: false, error: 'Informe o produto que deseja pesquisar.' });
      return;
    }
    const result = await searchBestProductDeals({
      geminiClient: getGeminiClient(),
      query: body.query,
      locationHint: body.locationHint || 'Campo Maior - PI',
    });
    res.json({ ok: true, ...result });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro ao pesquisar e verificar preços.',
    });
  }
});

app.post('/api/jarvis/chat', async (req, res) => {
  try {
    const body = req.body as {
      messages?: ChatHistoryInput[];
      agentConnected?: boolean;
      browserFolderName?: string | null;
      systemTelemetry?: Record<string, unknown> | null;
      personalityMode?: string;
      cognitiveMode?: CognitiveMode;
      openRoutingPriority?: OpenRoutingPriority;
      preferredOpenFamily?: PreferredOpenFamily;
      crossReviewEnabled?: boolean;
      referenceContext?: string;
      modelRankings?: ModelCategoryRanking[];
      asyncTrack2?: boolean;
      pendingModelSwitch?: {
        id: string;
        originalUserPrompt: string;
        requestedLabel: string;
        recommendedLabel: string;
        recommendedProviderId: string;
        recommendedModelId: string;
        recommendedFamily: PreferredOpenFamily | 'gemini';
      } | null;
      pendingAlternativeRoute?: AlternativeRouteProposal | null;
      memoriesSummary?: string;
      recallContext?: string;
      skillsSummary?: string;
      defaultMissionCycles?: number;
      activeMcpTools?: ActiveMcpSummary[];
      pendingEvolutionsSummary?: string;
      pendingActionsSummary?: string;
    };

    if (!body || !Array.isArray(body.messages) || body.messages.length === 0) {
      res.status(400).json({ error: 'Envie ao menos uma mensagem válida para o Jarvis.' });
      return;
    }

    const sanitizedMessages = body.messages
      .slice(-24)
      .filter(
        (m) =>
          (m.role === 'user' || m.role === 'model') &&
          typeof m.text === 'string' &&
          m.text.trim().length > 0
      )
      .map((m) => ({
        role: m.role,
        text: m.text.slice(0, 12000),
      }));

    if (sanitizedMessages.length === 0) {
      res.status(400).json({ error: 'Conteúdo da mensagem inválido.' });
      return;
    }

    const cognitiveMode: CognitiveMode =
      body.cognitiveMode === 'rigorous' ||
      body.cognitiveMode === 'creative' ||
      body.cognitiveMode === 'multi_ai'
        ? body.cognitiveMode
        : 'balanced';

    const openRoutingPriority: OpenRoutingPriority =
      body.openRoutingPriority === 'gemini_first' || body.openRoutingPriority === 'auto_domain'
        ? body.openRoutingPriority
        : 'open_ceiling_first';

    const preferredOpenFamily: PreferredOpenFamily =
      body.preferredOpenFamily === 'kimi' ||
      body.preferredOpenFamily === 'qwen' ||
      body.preferredOpenFamily === 'deepseek' ||
      body.preferredOpenFamily === 'llama' ||
      body.preferredOpenFamily === 'gpt_oss'
        ? body.preferredOpenFamily
        : 'auto';

    const activeMcps = Array.isArray(body.activeMcpTools) ? body.activeMcpTools : [];
    const crossReviewEnabled = body.crossReviewEnabled !== false;

    let overrideDecision: 'accept_switch' | 'keep_requested' | undefined;
    let overrideTargetFamily: PreferredOpenFamily | 'gemini' | undefined;
    let overrideTargetModelId: string | undefined;
    let messagesForRouter = sanitizedMessages;
    let resolvedPendingSwitch = false;
    let forceOpenRoute = false;
    let resolvedPendingAltRoute = false;

    const latestReply = sanitizedMessages[sanitizedMessages.length - 1]?.text.trim() || '';
    const acceptRegex =
      /^(sim|s|ok|aceito|pode trocar|troca|pode ir|vai com ele|usa o melhor|manda ver|concordo|fechado|bora|autorizo|roteia)\b/i;
    const rejectRegex =
      /^(n[aã]o|n|mant[eé]m|manter|usa o que pedi|prefiro o que eu pedi|fica no meu|recuso|cancela)\b/i;

    if (body.pendingAlternativeRoute?.originalUserPrompt) {
      if (acceptRegex.test(latestReply)) {
        forceOpenRoute = true;
        resolvedPendingAltRoute = true;
        messagesForRouter = [
          ...sanitizedMessages.slice(0, -1),
          {
            role: 'user',
            text: body.pendingAlternativeRoute.originalUserPrompt,
          },
        ];
      } else if (rejectRegex.test(latestReply)) {
        resolvedPendingAltRoute = true;
        res.json({
          reply: 'Combinado — rota alternativa cancelada. O que vamos fazer agora?',
          providerLabel: 'Conselheiro Jarvis',
          cognitiveMode,
          proposedActions: [],
          proposedMissions: [],
          memoriesToSave: [],
          remindersToSave: [],
          sources: [],
          clearPendingAlternativeRoute: true,
        });
        return;
      } else {
        resolvedPendingAltRoute = true;
      }
    }

    if (!forceOpenRoute && body.pendingModelSwitch?.originalUserPrompt) {
      if (acceptRegex.test(latestReply)) {
        overrideDecision = 'accept_switch';
        overrideTargetFamily = body.pendingModelSwitch.recommendedFamily;
        overrideTargetModelId = body.pendingModelSwitch.recommendedModelId;
        resolvedPendingSwitch = true;
        const cleanedOriginal = body.pendingModelSwitch.originalUserPrompt
          .replace(/\b(us[ae]|usar|usando|pelo|via|com\s+o)\s+(qwen|kimi|deepseek|llama|ollama|gpt[-\s]?oss|mistral|gemini)\b/gi, '')
          .replace(/\s{2,}/g, ' ')
          .trim();
        messagesForRouter = [
          ...sanitizedMessages.slice(0, -1),
          {
            role: 'user',
            text: `Troca aceita para ${body.pendingModelSwitch.recommendedLabel}. Execute diretamente o pedido original agora sem propor troca novamente: ${cleanedOriginal || body.pendingModelSwitch.originalUserPrompt}`,
          },
        ];
      } else if (rejectRegex.test(latestReply)) {
        overrideDecision = 'keep_requested';
        resolvedPendingSwitch = true;
        messagesForRouter = [
          ...sanitizedMessages.slice(0, -1),
          { role: 'user', text: body.pendingModelSwitch.originalUserPrompt },
        ];
      } else {
        resolvedPendingSwitch = true;
      }
    }

    const systemInstruction = buildSystemInstruction({
      agentConnected: Boolean(body.agentConnected),
      browserFolderName: body.browserFolderName ?? null,
      systemTelemetry: body.systemTelemetry ?? null,
      personalityMode: body.personalityMode,
      cognitiveMode,
      memoriesSummary: body.memoriesSummary,
      recallContext: body.recallContext,
      skillsSummary: body.skillsSummary,
      activeMcpTools: activeMcps,
      pendingEvolutionsSummary: body.pendingEvolutionsSummary,
      pendingActionsSummary: body.pendingActionsSummary,
      isLiveVoice: false,
    });

    // Pista 2 automatica (< 1s no chat) para composicao musical ou criacao/pesquisa pesada
    const triage = classifyDomainZeroToken(latestReply);
    const complexityTier = classifyComplexityZeroToken(latestReply, triage.domain, cognitiveMode);
    const hasImmediateLocalCommand =
      /(youtube|abrir\s+site|pasta|disco|pendrive|usb|lembrete|lembrar|me\s+avisa|compromisso|pre[cç]o|comprar|mercado\s+livre|shopee|amazon|magalu|fechar\s+aba|pular\s+an[uú]ncio|tela\s+cheia)/i.test(
        latestReply
      );
    const shouldAutoOffloadTrack2 =
      body.asyncTrack2 !== false &&
      !forceOpenRoute &&
      !body.pendingModelSwitch?.originalUserPrompt &&
      !body.pendingAlternativeRoute?.originalUserPrompt &&
      !hasImmediateLocalCommand &&
      (triage.domain === 'music_composition' ||
        (complexityTier === 'heavy_strategic' &&
          /(criar\s+um\s+site|landing\s+page|reconstruir|engenharia\s+reversa|storyboard|roteiro\s+de\s+v[ií]deo|pesquisa\s+profunda|dossi[eê])/i.test(
            latestReply
          )));

    if (shouldAutoOffloadTrack2) {
      const jobKind =
        triage.domain === 'music_composition'
          ? 'music_composition'
          : triage.domain === 'reverse_engineering'
            ? 'reverse_engineering'
            : triage.domain === 'research_legal'
              ? 'research_deep'
              : 'studio_deliverable';
      const job = dispatchBackgroundJob({
        kind: jobKind,
        title: latestReply.slice(0, 80),
        initialStatusText:
          jobKind === 'music_composition'
            ? 'Compondo letra completa, métrica e arranjo musical...'
            : 'Executando geração profunda em segundo plano...',
        runner: async ({ signal, updateProgress }) => {
          if (jobKind === 'music_composition') {
            updateProgress(25, 'Estruturando versos, refrão, BPM e prompt de áudio...');
            const musicRes = await generateMusicCompositionDeliverable({
              geminiClient: getGeminiClient(),
              prompt: latestReply,
              crossReviewEnabled,
              referenceContext: body.referenceContext,
              invokeDistinctReviewer,
            });
            updateProgress(88, 'Polindo métrica e finalizando Estúdio Musical...');
            const lyricsText = musicRes.deliverable.musicSpec?.fullLyrics || musicRes.summary;
            return {
              replyText: `${musicRes.deliverable.title} (${musicRes.deliverable.musicSpec?.genre || 'Autoral'} · ${musicRes.deliverable.musicSpec?.bpm || 108} BPM)\n\n[BLOCO COPIÁVEL: Letra Completa]\n${lyricsText}\n[/BLOCO COPIÁVEL]`,
              deliverable: musicRes.deliverable,
              providerLabel: 'Estúdio Musical Jarvis (Pista 2)',
              crossReview: musicRes.crossReview,
            };
          }

          updateProgress(30, 'Acionando melhor modelo na nuvem e preparando entrega...');
          const asyncRouted = await routeCognitiveChat({
            messages: messagesForRouter,
            systemInstruction,
            tools: CHAT_TOOLS,
            cognitiveMode,
            openRoutingPriority,
            preferredOpenFamily,
            crossReviewEnabled,
            referenceContext: body.referenceContext,
            modelRankings: body.modelRankings,
            externalSignal: signal,
          });
          updateProgress(78, 'Validando qualidade e montando prévia...');
          let asyncDeliverable: StudioDeliverable | undefined;
          for (const fc of asyncRouted.functionCalls) {
            if (fc.name === 'deliver_studio_artifact') {
              asyncDeliverable = buildStudioDeliverableFromArgs((fc.args ?? {}) as Record<string, unknown>);
            }
          }
          let asyncReview = asyncRouted.crossReview;
          if (asyncDeliverable && crossReviewEnabled && !asyncReview) {
            const gate = await runCrossReviewGate({
              userPrompt: latestReply,
              executorReply: asyncRouted.replyText || asyncDeliverable.summary,
              executorProvider: asyncRouted.providerLabel,
              domain: asyncRouted.specialistDomain,
              referenceContext: body.referenceContext || asyncDeliverable.referenceNotes,
              studioDeliverable: asyncDeliverable,
              crossReviewEnabled: true,
              invokeDistinctReviewer,
            });
            asyncReview = gate.report;
            asyncDeliverable = { ...asyncDeliverable, crossReview: gate.report };
          } else if (asyncDeliverable && asyncReview) {
            asyncDeliverable = { ...asyncDeliverable, crossReview: asyncReview };
          }
          const finalTxt =
            asyncRouted.replyText ||
            (asyncDeliverable
              ? `Entrega "${asyncDeliverable.title}" pronta no Estúdio Visual: ${asyncDeliverable.summary}`
              : 'Entrega concluída em segundo plano.');
          return {
            replyText: finalTxt,
            deliverable: asyncDeliverable,
            providerLabel: asyncRouted.providerLabel,
            crossReview: asyncReview,
            sources: asyncRouted.sources,
          };
        },
      });

      res.json({
        reply:
          jobKind === 'music_composition'
            ? `Já comecei a compor "${job.title}" em segundo plano. Pode continuar falando ou pedindo qualquer outra coisa que eu te aviso na hora que ficar pronta.`
            : `Já toquei "${job.title}" em segundo plano na Pista 2. A conversa segue 100% livre enquanto eu preparo tudo.`,
        immediateAck: true,
        queuedJob: job,
        providerLabel: 'Pista 2 · Em Segundo Plano',
        specialistLabel: triage.specialistLabel,
        cognitiveMode,
        proposedActions: [],
        proposedMissions: [],
        memoriesToSave: [],
        remindersToSave: [],
        sources: [],
      });
      return;
    }

    let routed = await routeCognitiveChat({
      messages: messagesForRouter,
      systemInstruction,
      tools: CHAT_TOOLS,
      cognitiveMode,
      openRoutingPriority,
      preferredOpenFamily,
      overrideDecision,
      overrideTargetFamily,
      overrideTargetModelId,
      crossReviewEnabled,
      referenceContext: body.referenceContext,
      modelRankings: body.modelRankings,
      forceOpenRoute,
    });

    let capturedReferenceContext = body.referenceContext || '';
    const extraServerNotes: string[] = [];
    let shoppingDeals: ShoppingDealOption[] = [];
    let shoppingCopyBlock = '';
    const shoppingBestActions: ProposedAction[] = [];

    // Execucao server-side segura de ferramentas read-only / compras verificadas + segunda passada sintetica
    const inspectionCalls = routed.functionCalls.filter(
      (fc) =>
        fc.name === 'inspect_target_url' ||
        fc.name === 'analyze_hype_radar' ||
        fc.name === 'search_best_product_deal'
    );
    if (inspectionCalls.length > 0) {
      for (const fc of inspectionCalls.slice(0, 2)) {
        const args = (fc.args ?? {}) as Record<string, unknown>;
        if (fc.name === 'search_best_product_deal' && args.query) {
          try {
            const dealRes = await searchBestProductDeals({
              geminiClient: getGeminiClient(),
              query: String(args.query),
              locationHint: String(args.locationHint || 'Campo Maior - PI'),
            });
            shoppingDeals = [
              ...(dealRes.bestOption ? [dealRes.bestOption] : []),
              ...dealRes.alternatives,
            ];
            shoppingCopyBlock = dealRes.copyBlock;
            extraServerNotes.push(
              `=== COMPARAÇÃO DE COMPRAS VERIFICADAS HTTP (${dealRes.locationHint}) ===\n${dealRes.comparisonSummary}\n\n${dealRes.copyBlock}`
            );
            if (dealRes.bestOption && args.autoOpenBest !== false) {
              shoppingBestActions.push(
                mapToolCallToProposalWithAdvice(
                  {
                    name: 'propose_browser_youtube',
                    args: {
                      action: 'open_url',
                      queryOrUrl: dealRes.bestOption.url,
                      summary: `Abrir melhor oferta verificada (${dealRes.bestOption.store} · ${dealRes.bestOption.priceText}) no Chrome.`,
                    },
                  },
                  activeMcps,
                  body.systemTelemetry
                )
              );
            }
          } catch (shopErr) {
            extraServerNotes.push(
              `Falha na busca verificada de compras: ${shopErr instanceof Error ? shopErr.message : 'Erro'}`
            );
          }
        } else if (fc.name === 'inspect_target_url' && args.url) {
          try {
            const report = await inspectTargetUrlDeep(String(args.url));
            capturedReferenceContext = `${capturedReferenceContext}\n${report.rawSummaryText}`.trim();
            extraServerNotes.push(report.rawSummaryText);
          } catch (inspErr) {
            extraServerNotes.push(
              `Falha ao inspecionar URL (${String(args.url)}): ${inspErr instanceof Error ? inspErr.message : 'Erro de rede'}`
            );
          }
        } else if (fc.name === 'analyze_hype_radar' && args.topic) {
          try {
            const ai = getGeminiClient();
            const topic = String(args.topic);
            const region = String(args.region || 'Brasil e Global');
            const hypeResp = await ai.models.generateContent({
              model: 'gemini-4-hydrogen',
              contents: `Mapeie o Radar de Hype atual em ${region} para: "${topic}". Separe objetivamente: 1) O que está em ascensão real agora, 2) O que já saturou e deve ser evitado, 3) Ângulos diferenciais práticos.`,
              config: {
                tools: [{ googleSearch: {} }],
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              },
            });
            if (hypeResp.text) {
              extraServerNotes.push(`=== RADAR DE HYPE (${topic}) ===\n${hypeResp.text.trim()}`);
            }
          } catch {
            // Segue mesmo se busca radar falhar
          }
        }
      }

      if (extraServerNotes.length > 0) {
        const followUpMessages: ChatHistoryInput[] = [
          ...messagesForRouter,
          {
            role: 'user',
            text: `DADOS REAIS VERIFICADOS PELAS FERRAMENTAS DO SERVIDOR:\n\n${extraServerNotes.join('\n\n')}\n\nSintetize a resposta objetiva em português brasileiro citando APENAS os links HTTP verificados acima (nunca invente outras URLs) e mantendo transparência total.`,
          },
        ];
        routed = await routeCognitiveChat({
          messages: followUpMessages,
          systemInstruction,
          tools: CHAT_TOOLS,
          cognitiveMode,
          openRoutingPriority,
          preferredOpenFamily,
          overrideDecision: 'accept_switch',
          crossReviewEnabled,
          referenceContext: capturedReferenceContext || undefined,
          modelRankings: body.modelRankings,
        });
      }
    }

    const rawActions: ReturnType<typeof mapToolCallToProposalWithAdvice>[] = [...shoppingBestActions];
    const proposedMissions: ReturnType<typeof mapToolCallToMission>[] = [];
    const memoriesToSave: Array<{
      category: string;
      title: string;
      content: string;
      sourceUrl?: string;
    }> = [];
    const remindersToSave: Array<ReturnType<typeof buildReminderFromArgs>> = [];
    let studioDeliverable: StudioDeliverable | undefined;

    for (const fc of routed.functionCalls) {
      const args = (fc.args ?? {}) as Record<string, unknown>;
      if (fc.name === 'save_cerebro_memory') {
        memoriesToSave.push({
          category: String(args.category || 'preference'),
          title: String(args.title || 'Lembrança'),
          content: String(args.content || ''),
          sourceUrl: args.sourceUrl ? String(args.sourceUrl) : undefined,
        });
      } else if (fc.name === 'schedule_reminder') {
        remindersToSave.push(buildReminderFromArgs(args));
      } else if (fc.name === 'deliver_studio_artifact') {
        studioDeliverable = buildStudioDeliverableFromArgs(args);
      } else if (fc.name === 'propose_autonomous_mission') {
        proposedMissions.push(
          mapToolCallToMission(fc, body.defaultMissionCycles, body.systemTelemetry)
        );
      } else if (
        fc.name !== 'inspect_target_url' &&
        fc.name !== 'analyze_hype_radar' &&
        fc.name !== 'search_best_product_deal'
      ) {
        rawActions.push(
          mapToolCallToProposalWithAdvice(fc, activeMcps, body.systemTelemetry)
        );
      }
    }

    const proposedActions = await enrichProposedActionsWithYouTube(rawActions);

    let finalCrossReview: CrossReviewReport | undefined = routed.crossReview;
    if (studioDeliverable && crossReviewEnabled && !finalCrossReview) {
      const gate = await runCrossReviewGate({
        userPrompt: messagesForRouter[messagesForRouter.length - 1]?.text || '',
        executorReply: routed.replyText || studioDeliverable.summary,
        executorProvider: routed.providerLabel,
        domain: routed.specialistDomain,
        referenceContext: capturedReferenceContext || studioDeliverable.referenceNotes,
        studioDeliverable,
        crossReviewEnabled: true,
        invokeDistinctReviewer,
      });
      finalCrossReview = gate.report;
      studioDeliverable = {
        ...studioDeliverable,
        crossReview: gate.report,
      };
    } else if (studioDeliverable && finalCrossReview) {
      studioDeliverable = {
        ...studioDeliverable,
        crossReview: finalCrossReview,
      };
    }

    let replyText = sanitizeCleanDeliverableText(routed.replyText);
    if (!replyText && studioDeliverable) {
      replyText = `Entregável "${studioDeliverable.title}" pronto no Estúdio Visual: ${studioDeliverable.summary}`;
    } else if (!replyText && remindersToSave.length > 0) {
      const r = remindersToSave[0];
      replyText = `Lembrete salvo: "${r.title}". Vou te dar um toque com 2 horas de antecedência.`;
    } else if (!replyText && proposedMissions.length > 0) {
      replyText = `Estruturei a missão autônoma "${proposedMissions[0].title}" na gaveta de Concessão (até ${proposedMissions[0].maxCycles} ciclos em ${proposedMissions[0].workspaceFolder}). Senhor, você permite esta ação?`;
    } else if (!replyText && proposedActions.length > 0) {
      const hasPendingConcession = proposedActions.some((a) => !a.autoExecute);
      replyText = hasPendingConcession
        ? `Vou executar "${proposedActions[0].title}" porque: ${proposedActions[0].summary}. Enviei para a Fila de Concessão — senhor, você permite esta ação?`
        : `Executando "${proposedActions[0].title}" direto agora conforme sua política automática.`;
    } else if (!replyText && memoriesToSave.length > 0) {
      replyText = `Registrado no Cérebro: ${memoriesToSave[0].title}.`;
    } else if (!replyText) {
      replyText = 'Às suas ordens. O que vamos fazer agora?';
    }

    const copyBlocks = extractCopyableBlocksFromText(replyText);
    if (shoppingCopyBlock) {
      copyBlocks.unshift({
        id: `shop_${Date.now()}`,
        label: 'Comparativo Verificado (Compras & Frete)',
        language: 'text',
        content: shoppingCopyBlock,
      });
    }

    res.json({
      reply: replyText,
      providerLabel: routed.providerLabel,
      specialistLabel: routed.specialistLabel,
      cognitiveMode,
      proposedActions,
      proposedMissions,
      memoriesToSave,
      remindersToSave,
      copyBlocks,
      shoppingDeals,
      studioDeliverable: studioDeliverable || null,
      crossReview: finalCrossReview || null,
      sources: routed.sources,
      modelTelemetry: {
        domain: routed.specialistDomain,
        modelId: routed.usedModelId || 'gemini-4-hydrogen',
        providerId: routed.usedProviderId || 'gemini',
        providerLabel: routed.providerLabel,
        latencyMs: routed.latencyMs || 800,
        succeeded: true,
      },
      modelSwitchProposal: routed.modelSwitchProposal || null,
      alternativeRouteProposal: routed.alternativeRouteProposal || null,
      clearPendingModelSwitch: resolvedPendingSwitch && !routed.modelSwitchProposal,
      clearPendingAlternativeRoute: resolvedPendingAltRoute && !routed.alternativeRouteProposal,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro interno ao processar comando do Jarvis.';
    if (message.includes('API_KEY_INVALID') || message.includes('PERMISSION_DENIED')) {
      res.status(403).json({
        error: 'Chave da API inválida ou sem permissão. Verifique Settings > Secrets.',
      });
      return;
    }
    if (isQuotaError(err)) {
      res.status(429).json({
        error:
          'A cota gratuita da API Gemini foi atingida no momento. Configure uma chave adicional gratuita (Groq/OpenRouter) ou chave com faturamento em Settings > Secrets.',
      });
      return;
    }
    console.error('Erro em /api/jarvis/chat:', err);
    res.status(500).json({ error: message });
  }
});

app.post('/api/jarvis/jobs/dispatch', (req, res) => {
  try {
    const body = (req.body || {}) as {
      kind?: 'chat_heavy' | 'studio_deliverable' | 'music_composition' | 'reverse_engineering' | 'research_deep';
      title?: string;
      prompt?: string;
      referenceContext?: string;
      cognitiveMode?: CognitiveMode;
      openRoutingPriority?: OpenRoutingPriority;
      preferredOpenFamily?: PreferredOpenFamily;
      crossReviewEnabled?: boolean;
      modelRankings?: ModelCategoryRanking[];
      systemTelemetry?: Record<string, unknown> | null;
    };
    const prompt = String(body.prompt || '').trim();
    if (!prompt) {
      res.status(400).json({ error: 'Prompt obrigatório para despachar tarefa em segundo plano.' });
      return;
    }
    const kind = body.kind || 'chat_heavy';
    const cognitiveMode: CognitiveMode = body.cognitiveMode || 'balanced';
    const crossReviewEnabled = body.crossReviewEnabled !== false;
    const sysInst = buildSystemInstruction({
      agentConnected: Boolean(body.systemTelemetry),
      systemTelemetry: body.systemTelemetry ?? null,
      cognitiveMode,
      isLiveVoice: false,
    });

    const job = dispatchBackgroundJob({
      kind,
      title: String(body.title || prompt).slice(0, 100),
      initialStatusText: 'Executando na Pista 2 sem travar o canal principal...',
      runner: async ({ signal, updateProgress }) => {
        if (kind === 'music_composition') {
          updateProgress(25, 'Compondo letra completa, métrica e arranjo musical...');
          const musicRes = await generateMusicCompositionDeliverable({
            geminiClient: getGeminiClient(),
            prompt,
            crossReviewEnabled,
            referenceContext: body.referenceContext,
            invokeDistinctReviewer,
          });
          updateProgress(88, 'Finalizando Estúdio Musical...');
          const lyrics = musicRes.deliverable.musicSpec?.fullLyrics || musicRes.summary;
          return {
            replyText: `${musicRes.deliverable.title}\n\n[BLOCO COPIÁVEL: Letra Completa]\n${lyrics}\n[/BLOCO COPIÁVEL]`,
            deliverable: musicRes.deliverable,
            providerLabel: 'Estúdio Musical Jarvis (Pista 2)',
            crossReview: musicRes.crossReview,
          };
        }

        updateProgress(30, 'Acionando melhor especialista da bancada...');
        const routed = await routeCognitiveChat({
          messages: [{ role: 'user', text: prompt }],
          systemInstruction: sysInst,
          tools: CHAT_TOOLS,
          cognitiveMode,
          openRoutingPriority: body.openRoutingPriority || 'open_ceiling_first',
          preferredOpenFamily: body.preferredOpenFamily || 'auto',
          crossReviewEnabled,
          referenceContext: body.referenceContext,
          modelRankings: body.modelRankings,
          externalSignal: signal,
        });
        updateProgress(82, 'Auditando entrega final...');
        let deliv: StudioDeliverable | undefined;
        for (const fc of routed.functionCalls) {
          if (fc.name === 'deliver_studio_artifact') {
            deliv = buildStudioDeliverableFromArgs((fc.args ?? {}) as Record<string, unknown>);
          }
        }
        return {
          replyText: routed.replyText || deliv?.summary || 'Tarefa em segundo plano concluída.',
          deliverable: deliv,
          providerLabel: routed.providerLabel,
          crossReview: routed.crossReview,
          sources: routed.sources,
        };
      },
    });

    res.json({ ok: true, job });
  } catch (err: unknown) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Erro ao despachar job.' });
  }
});

app.get('/api/jarvis/jobs/:id', (req, res) => {
  const job = getBackgroundJob(req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Tarefa em segundo plano não encontrada.' });
    return;
  }
  res.json({ ok: true, job });
});

app.get('/api/jarvis/jobs/:id/stream', (req, res) => {
  const jobId = req.params.id;
  const initial = getBackgroundJob(jobId);
  if (!initial) {
    res.status(404).json({ error: 'Tarefa não encontrada para streaming.' });
    return;
  }

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const sendEvent = (job: ReturnType<typeof getBackgroundJob>) => {
    if (!job || res.writableEnded) return;
    res.write(`data: ${JSON.stringify(job)}\n\n`);
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'cancelled') {
      res.end();
    }
  };

  sendEvent(initial);
  if (initial.status === 'completed' || initial.status === 'failed' || initial.status === 'cancelled') {
    return;
  }

  const unsub = subscribeBackgroundJob(jobId, sendEvent);
  const keepAlive = setInterval(() => {
    if (!res.writableEnded) res.write(': ping\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(keepAlive);
    unsub();
  });
});

app.post('/api/jarvis/jobs/:id/cancel', (req, res) => {
  const job = cancelBackgroundJob(req.params.id);
  if (!job) {
    res.status(404).json({ error: 'Tarefa não encontrada.' });
    return;
  }
  res.json({ ok: true, job });
});

async function buildDailyBriefingPayload(systemTelemetry?: Record<string, unknown> | null) {
  const telemetry = systemTelemetry as
    | {
        ramFreeGb?: number;
        ramTotalGb?: number;
        diskFreeGb?: number;
        hardwareTier?: string;
        drives?: DriveVolumeInfo[];
      }
    | null
    | undefined;

  const pcStatusLines: string[] = [];
  if (telemetry) {
    pcStatusLines.push(
      `RAM livre: ${telemetry.ramFreeGb ?? '?'} / ${telemetry.ramTotalGb ?? '?'} GB (${telemetry.hardwareTier || 'green'}) · Disco principal livre: ${telemetry.diskFreeGb ?? '?'} GB`
    );
    if (Array.isArray(telemetry.drives) && telemetry.drives.length > 0) {
      pcStatusLines.push(
        `Discos detectados: ${telemetry.drives
          .map((d) => `${d.rootPath} (${d.freeGb}/${d.totalGb} GB livres)`)
          .join(' · ')}`
      );
    }
  } else {
    pcStatusLines.push('Agente Local offline neste instante — conecte o Agente v5.3 para ler RAM e unidades reais.');
  }

  let webSummary = '';
  const sources: Array<{ title: string; uri: string }> = [];

  try {
    const ai = getGeminiClient();
    const todayStr = new Date().toLocaleDateString('pt-BR');
    const resp = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: `Monte um Briefing Diário objetivo para ${todayStr} em português brasileiro com exatamente estas 3 seções curtas e práticas (sem clichês robóticos):
1. Principais notícias do dia (Brasil, mundo e tecnologia/IA)
2. Investimentos e oportunidades de negócio reais em destaque
3. Nichos e formatos virais em ascensão (vídeo curto, apps e conteúdo)

NÃO invente dados de hardware; seja conciso e direto ao ponto.`,
      config: {
        tools: [{ googleSearch: {} }],
      },
    });
    webSummary = sanitizeCleanDeliverableText(resp.text || '');
    const groundMeta = resp.candidates?.[0]?.groundingMetadata as
      | { groundingChunks?: Array<{ web?: { title?: string; uri?: string } }> }
      | undefined;
    for (const ch of groundMeta?.groundingChunks || []) {
      if (ch.web?.uri) {
        sources.push({
          title: ch.web.title || ch.web.uri,
          uri: ch.web.uri,
        });
      }
    }
  } catch {
    webSummary =
      '1. Principais notícias: busca web temporariamente indisponível — confira sua chave/conexão.\n2. Investimentos & oportunidades: foque em ativos de caixa líquido e micro-SaaS B2B enxutos.\n3. Nichos virais: tutoriais práticos de automação e bastidores reais seguem em alta.';
  }

  const fullBriefing = `${webSummary}\n\n4. Status do PC, Discos & Agente:\n${pcStatusLines.join('\n')}`;
  return {
    ok: true,
    briefing: fullBriefing,
    sources: sources.slice(0, 6),
    copyBlocks: extractCopyableBlocksFromText(fullBriefing),
    generatedAt: new Date().toISOString(),
  };
}

app.get('/api/jarvis/briefing', async (_req, res) => {
  const payload = await buildDailyBriefingPayload(null);
  res.json(payload);
});

app.post('/api/jarvis/briefing', async (req, res) => {
  const body = (req.body || {}) as { systemTelemetry?: Record<string, unknown> | null };
  const payload = await buildDailyBriefingPayload(body.systemTelemetry ?? null);
  res.json(payload);
});

app.post('/api/jarvis/calibrate-idle', async (req, res) => {
  try {
    const body = (req.body || {}) as { domain?: string };
    const allowedDomains = new Set([
      'code_git',
      'blender_3d',
      'research_legal',
      'vision_screen',
      'studio_creative',
      'music_composition',
      'reverse_engineering',
      'quick_general',
    ]);
    const domain = allowedDomains.has(String(body.domain || ''))
      ? (body.domain as Parameters<typeof runIdleBenchmarkProbe>[0])
      : 'code_git';
    const probe = await runIdleBenchmarkProbe(domain);
    res.json({ ok: true, domain, probe });
  } catch (err: unknown) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Erro na calibragem ociosa.',
    });
  }
});

app.post('/api/jarvis/feedback', async (req, res) => {
  try {
    const body = req.body as {
      actionTitle?: string;
      decision?: 'executed' | 'denied' | 'failed';
      output?: string;
    };
    if (!body?.actionTitle || !body?.decision) {
      res.status(400).json({ error: 'Dados de retorno da ação incompletos.' });
      return;
    }

    const ai = getGeminiClient();
    const prompt =
      body.decision === 'denied'
        ? `O usuário NEGOU a execução da ação "${body.actionTitle}". Confirme em 1 frase curta e natural em português que nada foi alterado.`
        : body.decision === 'failed'
          ? `A ação "${body.actionTitle}" falhou com a mensagem: "${String(body.output || 'Erro desconhecido').slice(0, 1000)}". Explique de forma fluida e curta em português o que ocorreu.`
          : `A ação "${body.actionTitle}" foi AUTORIZADA e concluída. Resultado:\n${String(body.output || 'Concluído').slice(0, 3000)}\n\nResuma de forma natural e refinada em português.`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: prompt,
      config: {
        systemInstruction:
          'Você é o Jarvis respondendo em português brasileiro de forma fluida, natural e objetiva.',
      },
    });

    res.json({ reply: (response.text ?? 'Operação registrada.').trim() });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao resumir resultado.';
    if (isQuotaError(err)) {
      res.status(429).json({ error: 'Cota temporariamente excedida ao resumir a operação.' });
      return;
    }
    res.status(500).json({ error: message });
  }
});

app.post('/api/jarvis/vision-locate', async (req, res) => {
  try {
    const body = req.body as {
      screenshotBase64?: string;
      mimeType?: string;
      goal?: string;
      screenWidth?: number;
      screenHeight?: number;
    };
    if (!body?.screenshotBase64 || !body?.goal) {
      res.status(400).json({ error: 'Imagem da tela e objetivo são obrigatórios.' });
      return;
    }

    const ai = getGeminiClient();
    const width = Number(body.screenWidth) || 1920;
    const height = Number(body.screenHeight) || 1080;

    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: body.mimeType === 'image/jpeg' ? 'image/jpeg' : 'image/png',
              data: body.screenshotBase64,
            },
          },
          {
            text: `Analise esta captura de tela (${width}x${height} pixels). O usuário quer: "${body.goal.slice(0, 400)}". Identifique exatamente onde clicar em pixels absolutos (x, y) considerando a resolução ${width}x${height}.`,
          },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            found: { type: Type.BOOLEAN },
            x: { type: Type.INTEGER },
            y: { type: Type.INTEGER },
            elementLabel: { type: Type.STRING },
            explanation: { type: Type.STRING },
          },
          required: ['found', 'x', 'y', 'elementLabel', 'explanation'],
        },
      },
    });

    const parsed = JSON.parse((response.text ?? '{}').trim()) as {
      found?: boolean;
      x?: number;
      y?: number;
      elementLabel?: string;
      explanation?: string;
    };

    res.json(parsed);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Erro ao analisar captura de tela.';
    res.status(500).json({ error: message });
  }
});

app.post('/api/jarvis/mission/iterate', async (req, res) => {
  try {
    const body = req.body as {
      title?: string;
      goal?: string;
      missionType?: MissionType;
      workspaceFolder?: 'Jarvis_Workspace' | 'Projetos';
      targetFileName?: string;
      cycle?: number;
      maxCycles?: number;
      currentScript?: string;
      exitCode?: number;
      stdout?: string;
      stderr?: string;
      previewImageBase64?: string;
      skillsSummary?: string;
      cognitiveMode?: CognitiveMode;
      openRoutingPriority?: OpenRoutingPriority;
      preferredOpenFamily?: PreferredOpenFamily;
    };

    if (!body?.goal || !body?.currentScript) {
      res.status(400).json({ error: 'Dados da missão e script atual são obrigatórios.' });
      return;
    }

    const missionType: MissionType =
      body.missionType === 'code_workspace' ? 'code_workspace' : 'blender_3d';
    const workspaceFolder = body.workspaceFolder === 'Projetos' ? 'Projetos' : 'Jarvis_Workspace';
    const targetFileName = String(body.targetFileName || 'script.py');
    const cycle = Math.max(1, Number(body.cycle) || 1);
    const maxCycles = Math.min(5, Math.max(1, Number(body.maxCycles) || 3));
    const exitCode = Number(body.exitCode ?? 1);
    const cognitiveMode: CognitiveMode =
      body.cognitiveMode === 'rigorous' ||
      body.cognitiveMode === 'creative' ||
      body.cognitiveMode === 'multi_ai'
        ? body.cognitiveMode
        : 'balanced';
    const openRoutingPriority: OpenRoutingPriority =
      body.openRoutingPriority === 'gemini_first' || body.openRoutingPriority === 'auto_domain'
        ? body.openRoutingPriority
        : 'open_ceiling_first';
    const preferredOpenFamily: PreferredOpenFamily =
      body.preferredOpenFamily === 'kimi' ||
      body.preferredOpenFamily === 'qwen' ||
      body.preferredOpenFamily === 'deepseek' ||
      body.preferredOpenFamily === 'llama' ||
      body.preferredOpenFamily === 'gpt_oss'
        ? body.preferredOpenFamily
        : 'auto';

    // 1. Execucao bem-sucedida em Blender 3D com preview visual: passa pela inspecao multimodal antes de aprovar
    if (exitCode === 0 && missionType === 'blender_3d' && body.previewImageBase64) {
      const visual = await critiqueBlenderPreviewRender({
        goal: body.goal,
        previewImageBase64: body.previewImageBase64,
        currentScript: body.currentScript,
      });

      if (visual.passed) {
        const skillCandidate = await distillSkillFromMission({
          title: String(body.title || 'Modelo 3D Validado'),
          goal: body.goal,
          missionType,
          validatedScript: body.currentScript,
        });
        res.json({
          status: 'completed',
          passed: true,
          critique: `Aprovado visualmente (${visual.visualScore}/10): ${visual.issues}`,
          skillCandidate,
        });
        return;
      }

      if (cycle >= maxCycles) {
        res.json({
          status: 'failed',
          passed: false,
          critique: `Limite de ${maxCycles} ciclos atingido. Última crítica (${visual.visualScore}/10): ${visual.issues}`,
        });
        return;
      }

      const patched = await planOrFixMissionStep({
        title: String(body.title || 'Missão Blender'),
        goal: body.goal,
        missionType,
        workspaceFolder,
        targetFileName,
        cycle: cycle + 1,
        maxCycles,
        previousScript: body.currentScript,
        lastCritique: `${visual.issues} — Correção sugerida: ${visual.fixGuidance}`,
        lastStdout: body.stdout,
        skillsSummary: body.skillsSummary,
        cognitiveMode,
        openRoutingPriority,
        preferredOpenFamily,
      });

      res.json({
        status: 'self_correcting',
        passed: false,
        critique: `Ajuste visual (${visual.visualScore}/10): ${visual.issues}`,
        nextScript: patched.script,
        verifyCommand: patched.verifyCommand,
        providerLabel: patched.providerLabel,
      });
      return;
    }

    // 2. Execucao bem-sucedida em codigo (ou Blender sem preview PNG)
    if (exitCode === 0) {
      const skillCandidate = await distillSkillFromMission({
        title: String(body.title || 'Skill Validada'),
        goal: body.goal,
        missionType,
        validatedScript: body.currentScript,
      });
      res.json({
        status: 'completed',
        passed: true,
        critique: 'Execução validada com código de saída 0.',
        skillCandidate,
      });
      return;
    }

    // 3. Falha com codigo != 0
    if (cycle >= maxCycles) {
      res.json({
        status: 'failed',
        passed: false,
        critique: `Limite de ${maxCycles} ciclos atingido com erro de execução.`,
      });
      return;
    }

    const fixed = await planOrFixMissionStep({
      title: String(body.title || 'Correção Autônoma'),
      goal: body.goal,
      missionType,
      workspaceFolder,
      targetFileName,
      cycle: cycle + 1,
      maxCycles,
      previousScript: body.currentScript,
      lastStderr: body.stderr,
      lastStdout: body.stdout,
      skillsSummary: body.skillsSummary,
      cognitiveMode,
      openRoutingPriority,
      preferredOpenFamily,
    });

    res.json({
      status: 'self_correcting',
      passed: false,
      critique: fixed.summary,
      nextScript: fixed.script,
      verifyCommand: fixed.verifyCommand,
      providerLabel: fixed.providerLabel,
    });
  } catch (err: unknown) {
    if (err instanceof QuotaExhaustedBenchError || isQuotaError(err)) {
      res.status(429).json({
        quotaPaused: true,
        error:
          err instanceof Error
            ? err.message
            : 'Cota temporariamente atingida na bancada gratuita. Você pode retomar este ciclo quando desejar.',
      });
      return;
    }
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Erro interno no ciclo autônomo.',
    });
  }
});

function getSilenceDurationMs(vadSensitivity?: string): number {
  if (vadSensitivity === 'fast') return 650;
  if (vadSensitivity === 'reflective') return 2100;
  return 1150;
}

const HOLD_TRIGGER_REGEX =
  /\b(espera|espera a[ií]|segura a[ií]|um segundo|calma a[ií]|pausa|aguarda|t[oô] pensando|n[aã]o terminei)\b/i;
const RESUME_TRIGGER_REGEX =
  /\b(pode continuar|continua|retoma|prossegue|manda ver|pode falar|manda)\b/i;
const CONFIRM_VOICE_REGEX =
  /\b(sim|pode fazer|pode abrir|pode executar|pode seguir|pode prosseguir|autorizado|autorizo|t[aá] autorizado|confirmo|executa|manda ver|manda bala|pode ir|pode falar|pode dizer)\b/i;

async function startServer() {
  const server = http.createServer(app);

  // Servidor WebSocket para conversa de voz em tempo real (Gemini Live API com VAD otimizado + Pista 2)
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
    let liveSession: Awaited<ReturnType<NonNullable<typeof liveAi>['live']['connect']>> | null = null;
    let isClosing = false;
    let isHoldPaused = false;
    let lastOutputBuffer = '';
    let activeMcpCache: ActiveMcpSummary[] = [];
    let latestTelemetryCache: Record<string, unknown> | null = null;
    let latestCognitiveMode: CognitiveMode = 'balanced';
    let latestOpenPriority: OpenRoutingPriority = 'open_ceiling_first';
    let latestPreferredFamily: PreferredOpenFamily = 'auto';
    let latestCrossReview = true;
    let latestRankings: ModelCategoryRanking[] = [];
    const jobUnsubs: Array<() => void> = [];

    const sendSafe = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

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
          pendingActionsSummary?: string;
          actionTitle?: string;
          decision?: string;
          output?: string;
        };

        if (msg.type === 'init') {
          if (!liveAi) {
            sendSafe({
              type: 'error',
              error: 'GEMINI_API_KEY não configurada no servidor.',
            });
            return;
          }
          if (liveSession) {
            liveSession.close();
            liveSession = null;
          }

          activeMcpCache = Array.isArray(msg.activeMcpTools) ? msg.activeMcpTools : [];
          latestTelemetryCache = msg.systemTelemetry ?? null;
          latestCognitiveMode = msg.cognitiveMode || 'balanced';
          latestOpenPriority = msg.openRoutingPriority || 'open_ceiling_first';
          latestPreferredFamily = msg.preferredOpenFamily || 'auto';
          latestCrossReview = msg.crossReviewEnabled !== false;
          latestRankings = Array.isArray(msg.modelRankings) ? msg.modelRankings : [];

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
            isLiveVoice: true,
          });

          liveSession = await liveAi.live.connect({
            model: 'gemini-4-live',
            config: {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              realtimeInputConfig: {
                automaticActivityDetection: {
                  disabled: false,
                  startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
                  endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
                  prefixPaddingMs: 260,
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
                sendSafe({ type: 'ready' });
              },
              onmessage: (message: LiveServerMessage) => {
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
                    if (liveSession) {
                      liveSession.sendRealtimeInput({
                        text: lastOutputBuffer
                          ? `[SISTEMA] O usuário pediu para continuar. Retome naturalmente a partir do raciocínio anterior: "${lastOutputBuffer.slice(-300)}"`
                          : '[SISTEMA] O usuário liberou a fala. Pode continuar.',
                      });
                    }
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
                } else if (content?.interactionStatus === InteractionStatus.IDLE) {
                  sendSafe({ type: 'status', status: 'idle' });
                }

                const calls = message.toolCall?.functionCalls ?? [];
                if (calls.length > 0 && liveSession) {
                  void (async () => {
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
                                geminiClient: getGeminiClient(),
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
                            if (!isClosing && liveSession) {
                              liveSession.sendRealtimeInput({
                                text: `[SISTEMA] A tarefa "${updated.title}" terminou em segundo plano e já está na tela com blocos copiáveis. Avise o usuário naturalmente em 1 frase curta.`,
                              });
                            }
                          } else if (updated.status === 'failed') {
                            sendSafe({ type: 'job_failed', job: updated });
                            if (!isClosing && liveSession) {
                              liveSession.sendRealtimeInput({
                                text: `[SISTEMA] A tarefa "${updated.title}" falhou: ${updated.error || 'erro interno'}. Avise o usuário de forma natural.`,
                              });
                            }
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
                          const ai = getGeminiClient();
                          const hypeResp = await ai.models.generateContent({
                            model: 'gemini-3.5-flash-lite',
                            contents: `Resuma tendências em alta vs. saturadas em ${String(args.region || 'Brasil e Global')} para "${String(args.topic || '')}".`,
                            config: { tools: [{ googleSearch: {} }] },
                          });
                          responses.push({
                            id: fc.id,
                            name: fc.name,
                            response: { ok: true, summary: (hypeResp.text || '').slice(0, 2200) },
                          });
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
                            geminiClient: getGeminiClient(),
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
                      } else {
                        const rawProposal = mapToolCallToProposalWithAdvice(
                          { id: fc.id, name: fc.name, args },
                          activeMcpCache,
                          latestTelemetryCache
                        );
                        const [proposal] = await enrichProposedActionsWithYouTube([rawProposal]);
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
                    liveSession?.sendToolResponse({ functionResponses: responses });
                  })();
                }
              },
              onerror: (err) => {
                if (!isClosing) {
                  const errMsg = err instanceof Error ? err.message : 'Erro na sessão de voz ao vivo.';
                  console.warn('Erro na sessão Live API:', errMsg);
                  sendSafe({ type: 'error', error: errMsg });
                }
              },
              onclose: () => {
                if (!isClosing) {
                  sendSafe({ type: 'closed' });
                }
              },
            },
          });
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
          liveSession.sendRealtimeInput({
            text: lastOutputBuffer
              ? `[SISTEMA] Retome de forma natural sua fala anterior a partir de: "${lastOutputBuffer.slice(-300)}"`
              : '[SISTEMA] Pode continuar normalmente.',
          });
          return;
        }

        if (msg.type === 'proactive_alert' && typeof msg.text === 'string' && msg.text.trim()) {
          liveSession.sendRealtimeInput({ text: msg.text.trim() });
          return;
        }

        if (msg.type === 'audio' && typeof msg.audio === 'string') {
          liveSession.sendRealtimeInput({
            audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
          });
        } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
          isHoldPaused = false;
          liveSession.sendRealtimeInput({ text: msg.text.trim() });
        } else if (msg.type === 'action_result' && msg.actionTitle) {
          const summary =
            msg.decision === 'denied'
              ? `[SISTEMA] O usuário negou a ação "${msg.actionTitle}".`
              : msg.decision === 'failed'
                ? `[SISTEMA] A ação "${msg.actionTitle}" falhou: ${String(msg.output || '')}`
                : `[SISTEMA] A ação "${msg.actionTitle}" foi concluída. Resultado: ${String(msg.output || '').slice(0, 1200)}`;
          liveSession.sendRealtimeInput({ text: summary });
        } else if (msg.type === 'context_update') {
          if (Array.isArray(msg.activeMcpTools)) {
            activeMcpCache = msg.activeMcpTools;
          }
          if (msg.systemTelemetry !== undefined) {
            latestTelemetryCache = msg.systemTelemetry ?? null;
          }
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
              isLiveVoice: true,
            }),
          });
        }
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Erro ao processar mensagem de voz.';
        sendSafe({ type: 'error', error: errMsg });
      }
    });

    clientWs.on('close', () => {
      isClosing = true;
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

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
        ws: { server, path: '/__vite_ws' },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  startEvolutionBackgroundTimer();
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Jarvis Cognitive Hub v5 listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
