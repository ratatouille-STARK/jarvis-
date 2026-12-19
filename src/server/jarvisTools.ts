import { Behavior, Type, type FunctionDeclaration } from '@google/genai';

export function createJarvisTools(forLive: boolean): FunctionDeclaration[] {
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
        'Abre imediatamente no navegador Chrome do usuário um vídeo exato do YouTube ou URL específica. Execução IMEDIATA para comandos diretos do usuário — NUNCA pergunte permissão extra antes de abrir.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            enum: ['search_youtube', 'open_url'],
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
        'Executa IMEDIATAMENTE comandos diretos do operador no Chrome/YouTube (pular anúncio, entrar/sair/alternar tela cheia, pausar/retomar vídeo, avançar/voltar vídeo, trocar aba ou abrir nova aba). Para controle de mídia/abas solicitado pelo operador, executa na hora SEM perguntar "você permite esta ação?".',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          command: {
            type: Type.STRING,
            enum: [
              'skip_ad',
              'enter_fullscreen',
              'exit_fullscreen',
              'toggle_fullscreen',
              'toggle_play_pause',
              'seek_forward',
              'seek_backward',
              'next_tab',
              'prev_tab',
              'open_tab',
              'close_tab',
            ],
            description:
              "Comando exato: 'skip_ad', 'enter_fullscreen', 'exit_fullscreen', 'toggle_fullscreen', 'toggle_play_pause', 'seek_forward', 'seek_backward', 'next_tab', 'prev_tab', 'open_tab' ou 'close_tab'.",
          },
          url: {
            type: Type.STRING,
            description: 'URL https:// opcional quando command for open_tab.',
          },
          seconds: {
            type: Type.NUMBER,
            description: 'Quantidade de segundos para avançar ou voltar quando command for seek_forward/seek_backward (padrão 10).',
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
    {
      name: 'list_pending_evolutions',
      description:
        'Consulta em tempo real a fila REAL de propostas de auto-evolução/melhorias e MCPs pendentes antes de responder contagens ou apresentar opções ao usuário. Nunca invente números sem chamar esta ferramenta ou conferir a fila atual.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          reason: {
            type: Type.STRING,
            description: 'Motivo da consulta (ex: usuario pediu para listar todas as melhorias pendentes).',
          },
        },
      },
    },
    {
      name: 'approve_evolution_proposals',
      description:
        'Aprova, instala e integra REALMENTE uma ou mais propostas de auto-evolução/MCPs na conta (estado, Firestore, Skills/Memórias e pasta dados/ do Agente Local). NUNCA diga que integrou ou aprovou antes de chamar esta ferramenta e receber ok: true.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          proposalIds: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Lista exata dos IDs das propostas pendentes que o operador autorizou integrar.',
          },
          approveAll: {
            type: Type.BOOLEAN,
            description: 'Se true, aprova e integra TODAS as propostas atualmente pendentes na fila.',
          },
        },
      },
    },
    {
      name: 'reject_evolution_proposals',
      description:
        'Descarta/recusa propostas específicas ou todas as propostas pendentes da fila de auto-evolução quando o operador recusar.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          proposalIds: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'IDs das propostas a descartar.',
          },
          rejectAll: {
            type: Type.BOOLEAN,
            description: 'Se true, descarta todas as propostas pendentes.',
          },
        },
      },
    },
    {
      name: 'run_deep_research',
      description:
        'Executa uma pesquisa profunda REAL e multiplataforma (GitHub REST API com múltiplas consultas + leitura real de READMEs, npm Registry para MCPs/bibliotecas, Hugging Face Hub e Web Google Search Grounding). Registra evidências auditáveis e gera o Relatório de Investigação Jarvis obrigatório. NUNCA diga que pesquisou sem chamar esta ferramenta.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          objective: {
            type: Type.STRING,
            description: 'Objetivo exato da investigação (ex: melhorias de voz em tempo real, VAD e barge-in para agentes IA).',
          },
          includeWeb: {
            type: Type.BOOLEAN,
            description: 'Se true (padrão), inclui Google Search Grounding quando disponível.',
          },
          includeHuggingFace: {
            type: Type.BOOLEAN,
            description: 'Se true (padrão), consulta modelos/recursos no Hugging Face Hub API.',
          },
          includeNpm: {
            type: Type.BOOLEAN,
            description: 'Se true (padrão), consulta pacotes/MCPs no npm Registry API.',
          },
        },
        required: ['objective'],
      },
    },
    {
      name: 'diagnose_capabilities',
      description:
        'Executa testes REAIS ao vivo de todas as capacidades externas do Jarvis (web search, GitHub repos, GitHub code search, leitura de READMEs, Hugging Face, npm MCPs, leitura HTML, ledger de evidências e navegador headless) e retorna o status verificado de cada uma.',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          reason: {
            type: Type.STRING,
            description: 'Motivo do autodiagnóstico.',
          },
        },
      },
    },
    {
      name: 'get_research_evidence_logs',
      description:
        'Consulta o ledger REAL de evidências de pesquisas executadas (data/hora, plataformas, queries, códigos HTTP, projetos analisados e erros). Use sempre que o operador perguntar "Você realmente pesquisou?".',
      ...nb,
      parameters: {
        type: Type.OBJECT,
        properties: {
          limit: {
            type: Type.INTEGER,
            description: 'Quantidade máxima de registros recentes (padrão 5).',
          },
        },
      },
    },
  ];
}

export const CHAT_TOOLS = createJarvisTools(false);
export const LIVE_TOOLS = createJarvisTools(true);
