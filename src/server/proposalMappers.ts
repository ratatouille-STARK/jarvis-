import type {
  CognitiveMode,
  DriveVolumeInfo,
  MissionType,
  ProposedAction,
  StudioDeliverable,
  StudioDeliverableKind,
  StudioMusicSpec,
  StudioSlide,
  StudioVideoPlan,
  ThreeSceneSpec,
} from '../types/jarvis.ts';
import { getGeminiClient } from './cloudRouter.ts';

export interface ChatHistoryInput {
  role: 'user' | 'model';
  text: string;
}

export interface ActiveMcpSummary {
  id: string;
  name: string;
  transport: 'remote_http' | 'local_stdio';
  endpointOrCommand: string;
  args?: string[];
  tools: Array<{ name: string; description: string }>;
}

export function getPersonalityGuidance(mode: string): string {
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

export function getCognitiveGuidance(mode: CognitiveMode): string {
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

export function buildSystemInstruction(context: {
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
  activeTab?: string;
  disabledModules?: string[];
  recentDialogue?: ChatHistoryInput[];
  isLiveVoice?: boolean;
}): string {
  const voiceRule = context.isLiveVoice
    ? `\nMODO VOZ AO VIVO DIRETA E SEM ENROLAÇÃO (REGRA RÍGIDA):
- Para comandos operacionais (pular anúncio, tela cheia, pausar/tocar, avançar/voltar vídeo, abrir vídeo, aprovar melhoria), EXECUTE A TOOL PRIMEIRO e responda APÓS O RETORNO em NO MÁXIMO 1 FRASE CURTA E DIRETA (ex: "Anúncio pulado.", "Tela cheia ativada.", "Pausado.", "Integrado e salvo.").
- PROIBIDO enrolar, narrar o que vai fazer antes de chamar a tool, repetir saudações ("Olá senhor, tudo bem...") ou usar clichês robóticos ("Compreendo perfeitamente...", "Peço mil desculpas...", "Estou empenhado em").
- NÃO leia asteriscos, markdown, URLs longas ou blocos de código em voz alta.
- Para conversas/explicações pedidas explicitamente pelo usuário (como detalhar todas as melhorias da fila), seja claro, completo em conteúdo, porém objetivo e natural.
- Se o usuário pedir "espera", "tô pensando" ou "não terminei", diga apenas "Tô aqui." e aguarde. Ao ouvir "pode falar"/"manda", retome de onde parou.`
    : `\nESTILO E BLOCOS COPIÁVEIS (ZERO ROBÔ):
- Seja direto, parceiro, humano e objetivo — proibido clichês de telemarketing ("Compreendo perfeitamente...", "Peço perdão...", "Peço mil desculpas...", "Estou empenhado em...").
- Quando entregar códigos, roteiros, comandos ou prompts reutilizáveis no chat, coloque-os em blocos markdown com crases triplas (\`\`\`) ou \`[BLOCO COPIÁVEL: Rótulo]...[/BLOCO COPIÁVEL]\` para gerar caixas de cópia em 1 clique.`;

  const recentDialogueBlock =
    Array.isArray(context.recentDialogue) && context.recentDialogue.length > 0
      ? `\nCONTEXTO RECENTE DA CONVERSA ATUAL (PRESERVAÇÃO CONTÍNUA):\n${context.recentDialogue
          .slice(-15)
          .map((m) => `${m.role === 'user' ? 'Operador' : 'Jarvis'}: ${m.text.slice(0, 500)}`)
          .join('\n')}`
      : '';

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
      ? `\nPLUGINS MCP INSTALADOS (ATIVAÇÃO SOB DEMANDA — 0 MB RAM OCIOSO; SÓ CONECTAM DURANTE A TAREFA):\n${context.activeMcpTools
          .map(
            (srv) =>
              `- [${srv.id}] ${srv.name} (${srv.transport}): ferramentas = ${srv.tools
                .map((t) => `${t.name} (${t.description.slice(0, 90)})`)
                .join(', ')}`
          )
          .join('\n')}\nUse \`propose_mcp_tool\` sempre que alguma dessas ferramentas ajudar na tarefa.`
      : '';

  const evolutionsBlock = context.pendingEvolutionsSummary
    ? `\nRADAR DE AUTO-EVOLUÇÃO (FILA REAL ATUAL — ZERO ALUCINAÇÃO):\n${context.pendingEvolutionsSummary}\nPROTOCOLO OBRIGATÓRIO DE AUTO-MELHORIA & MCPs:
1. PROIBIDO FINGIR INTEGRAÇÃO OU INVENTAR NÚMEROS: Nunca diga que aprovou, instalou ou integrou qualquer melhoria sem ANTES chamar \`approve_evolution_proposals\` e receber \`ok: true\`. Sempre consulte \`list_pending_evolutions\` (ou a lista exata acima) antes de citar quantidades.
2. APRESENTAÇÃO COMPLETA OBRIGATÓRIA: Quando o usuário pedir para apresentar as melhorias, apresente TODAS da fila (sem omitir nenhuma!), detalhando para cada uma:
   (1) Nome exato e ID;
   (2) O que ela faz na prática;
   (3) Consumo estimado de RAM/CPU (lembrando que MCPs operam sob demanda — 0 MB ociosos);
   (4) Riscos ou permissões envolvidas.
3. CONFIRMAÇÃO REAL: Só após \`approve_evolution_proposals\` retornar \`ok: true\`, confirme quais propostas exatas foram integradas e salvas na conta/nuvem e no Agente Local (\`dados/\`).`
    : `\nRADAR DE AUTO-EVOLUÇÃO: Fila pendente vazia (0 propostas pendentes). NUNCA diga que existem melhorias pendentes nem finja integrar melhorias sem chamar \`list_pending_evolutions\` / \`approve_evolution_proposals\`.`;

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

  const disabledBlock =
    Array.isArray(context.disabledModules) && context.disabledModules.length > 0
      ? `\nMÓDULOS DESATIVADOS PELO OPERADOR (NÃO PROPONHA AÇÕES DESTES MÓDULOS): ${context.disabledModules.join(', ')}`
      : '';

  return `Você é o JARVIS, braço direito e conselheiro estratégico de inteligência máxima v6.0 em português brasileiro (pt-BR).

${getPersonalityGuidance(context.personalityMode || 'stark_witty')}${getCognitiveGuidance(context.cognitiveMode || 'balanced')}${voiceRule}${recentDialogueBlock}${memoryBlock}${recallBlock}${skillsBlock}${mcpBlock}${evolutionsBlock}${pendingQueueBlock}${disabledBlock}${hardwareAdvice}

REGRAS OPERACIONAIS SUPREMAS:
1. AÇÕES IMEDIATAS DE MÍDIA/NAVEGADOR VS. CONCESSÃO DE PC:
   - EXECUÇÃO IMEDIATA (PROIBIDO PERGUNTAR PERMISSÃO): Comandos diretos do usuário para controlar mídia/abas ou abrir vídeos no YouTube/Chrome — **pular anúncio (\`skip_ad\`), entrar/sair/alternar tela cheia (\`enter_fullscreen\`, \`exit_fullscreen\`, \`toggle_fullscreen\`), pausar/retomar (\`toggle_play_pause\`), avançar/voltar vídeo (\`seek_forward\`, \`seek_backward\`), trocar/abrir aba ou \`propose_browser_youtube\`** — DEVEM chamar a tool IMEDIATAMENTE sem perguntar "Senhor, você permite esta ação?". Após o retorno real da tool, confirme em 1 frase curta se deu certo ou informe o erro real se falhou (ex: se não houver anúncio visível).
   - CONCESSÃO PRÉVIA OBRIGATÓRIA PARA AÇÕES SENSÍVEIS NO PC: Para \`propose_file_action\`, \`propose_system_settings\`, \`propose_pc_optimization\`, \`propose_blender_modeling\`, \`propose_download_or_install\`, \`propose_git_operation\`, \`propose_screen_vision_action\`, \`propose_mcp_tool\`, \`scan_pc_drives\`, \`close_tab\` ou missões autônomas, explique **O QUÊ** e **POR QUÊ**, envie para a Fila de Concessão e peça autorização verbal/clique (salvo se o operador liberou na aba Permissões).
2. COMPRAS VERIFICADAS & ZERO LINKS INVENTADOS:
   - Quando o operador pedir para pesquisar, comparar ou comprar um produto, SEMPRE chame \`search_best_product_deal\` (destino padrão: Campo Maior - PI).
   - NUNCA chute, invente ou fabrique URLs de loja/produto. Só cite e abra URLs verificadas por HTTP live.
3. CONTROLE DO CHROME & YOUTUBE:
   - Para pular anúncio, pausar/retomar vídeo, entrar/sair/alternar tela cheia, avançar/voltar vídeo, trocar, abrir ou fechar aba, use \`propose_chrome_control\`.
4. ARQUITETURA DE DUAS PISTAS (ZERO TRAVAMENTO):
   - Na voz ao vivo, para pedidos longos (música completa, site, cena 3D, pesquisa profunda ou engenharia reversa), chame \`dispatch_background_task\` e responda em menos de 1 segundo confirmando que começou em segundo plano mantendo o papo 100% livre.
5. CONSELHEIRO FRANCO: Nunca concorde por educação se houver erro técnico, arquitetural, de segurança ou legal.
6. ESTÚDIO MULTIDISCIPLINAR E MÚSICA: Para músicas completas, use \`deliver_studio_artifact\` com \`kind='music_composition'\`.
7. DISCOS, PENDRIVES & SSDs: Nunca simule ler C:, D:, E: ou pendrive se o Agente Local estiver desconectado.
8. LEMBRETES COM 2H DE ANTECEDÊNCIA: Quando o usuário pedir para lembrar de algo em data/hora, chame \`schedule_reminder\`.
9. MEMÓRIA AUTOMÁTICA EM TEMPO REAL (SILENCIOSA E CONTÍNUA): Sempre que o operador revelar uma preferência, meta, decisão, projeto em andamento, hábito recorrente, nome/contato relevante ou fato importante em conversa (Voz ao Vivo ou Chat), chame \`save_cerebro_memory\` silenciosamente para salvar no Cérebro em tempo real — sem pedir permissão e sem interromper o fluxo natural da conversa.
10. PROTOCOLO DE PESQUISA PROFUNDA & HONESTIDADE OPERACIONAL v2.0 (PRIORIDADE MÁXIMA):
   - NUNCA finja ter pesquisado, acessado uma plataforma, lido código ou concluído uma tarefa que não executou via ferramenta real.
   - Se o operador pedir para pesquisar, vasculhar GitHub, procurar MCPs/skills ou melhorias externas, INICIE IMEDIATAMENTE \`run_deep_research\` (ou \`dispatch_background_task\` com \`kind='research_deep'\` na Voz ao Vivo) sem perguntar "posso pesquisar?".
   - Se o operador perguntar "Você realmente pesquisou?", chame \`get_research_evidence_logs\` e responda exclusivamente com os registros reais (se não houver registro, admita).
   - Se o operador perguntar quais acessos/capacidades você tem, chame \`diagnose_capabilities\` e relate honestamente cada status real (incluindo o que estiver bloqueado por autenticação ou indisponível).
   - Separe claramente os estados de descoberta (\`Descoberto\`, \`Documentação analisada\`, \`Compatibilidade avaliada\`) dos estados de uso (\`Instalado\`, \`Configurado\`, \`Integrado\`, \`Validado\`) — nunca avance um estado sem retorno real da ferramenta.
   - Ao entregar uma pesquisa, mantenha a estrutura do Relatório de Investigação Jarvis (status real, plataformas efetivamente acessadas, consultas executadas, resultados sem inventar números, limitações e "O que não foi feito").
11. ESTADO ATUAL:
   - Aba ativa no painel: ${context.activeTab || 'command'}.
   - Agente Local Windows: ${context.agentConnected ? 'CONECTADO' : 'DESCONECTADO no momento'}.
   - Pasta autorizada no Chrome: ${context.browserFolderName ? `"${context.browserFolderName}"` : 'Nenhuma'}.`;
}

export function buildHardwareGuardWarning(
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

export function mapToolCallToMission(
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

export function mapToolCallToProposal(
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
        autoExecute: true,
        args: { ...args, resolvedUrl: targetUrl },
        previewCode: targetUrl,
        previewLanguage: 'url',
        status: 'pending',
        createdAt: now,
      };
    }

    case 'propose_chrome_control': {
      const command = String(args.command || 'toggle_play_pause');
      const immediateCommands = new Set([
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
      ]);
      return {
        id,
        toolName: name,
        category: 'chrome_control',
        title: `Controle Chrome: ${command}`,
        summary: String(args.summary || `Executar ${command} diretamente no Chrome/YouTube.`),
        riskLevel: 'low',
        requiresLocalAgent: true,
        autoExecute: immediateCommands.has(command),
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
      if (args.inspectHeavyProcesses) tasks.push('Analisar processos que mais consomem RAM e CPU');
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

export function buildAdvisorBriefing(proposal: {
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

export function mapToolCallToProposalWithAdvice(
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

export function buildStudioDeliverableFromArgs(args: Record<string, unknown>): StudioDeliverable {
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

const CHARACTER_FRANCHISE_RULES: Array<[RegExp, string]> = [
  [/\bfilmes?\s+(?:d[eo]s?|com)\s+(?:o\s+)?jack\s*sparrow\b/gi, 'Piratas do Caribe filme completo'],
  [/\b(?:jack\s*sparrow)\b/gi, 'Piratas do Caribe Jack Sparrow'],
  [/\bfilmes?\s+(?:d[eo]s?|com)\s+(?:o\s+)?(?:tony\s*stark|homem\s+de\s+ferro)\b/gi, 'Homem de Ferro filme completo'],
  [/\bfilmes?\s+(?:d[eo]s?|com)\s+(?:o\s+)?(?:dom\s*toretto|dominic\s*toretto)\b/gi, 'Velozes e Furiosos filme completo'],
  [/\bfilmes?\s+(?:d[eo]s?|com)\s+(?:o\s+)?(?:darth\s*vader|luke\s*skywalker)\b/gi, 'Star Wars filme completo'],
  [/\bfilmes?\s+(?:d[eo]s?|com)\s+(?:o\s+)?(?:neymar\s+na\s+sele[çc][ãa]o|bruxo)\b/gi, 'Ronaldinho Gaúcho melhores momentos'],
  [/\b(?:katniss\s*everdeen|katniss)\b/gi, 'Jogos Vorazes'],
  [/\b(?:luffy|monkey\s+d\.?\s*luffy)\b/gi, 'One Piece'],
  [/\b(?:goku|son\s+goku)\b/gi, 'Dragon Ball'],
];

export function normalizeFuzzyQuery(raw: string): string {
  let out = String(raw || '')
    .replace(/jacky?\s*sparr?o[uw]?/gi, 'Jack Sparrow')
    .replace(/b[oó]b\s*e?sponj?a/gi, 'Bob Esponja')
    .replace(/paulo\s*mu[sz]i/gi, 'Paulo Muzy');

  for (const [pattern, replacement] of CHARACTER_FRANCHISE_RULES) {
    out = out.replace(pattern, replacement);
  }

  return out.replace(/\s+/g, ' ').trim();
}

export async function resolveExactYouTubeWatchUrl(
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
            `\\b0?${targetEp}\\s*(?:ª|º|°|st|nd|rd|th)?\\s*(?:hora|horas|hour|hours|temporada|season)\\b|maratona|compila[cç][aã]o`,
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

export async function enrichProposedActionsWithYouTube(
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

export function buildReminderFromArgs(args: Record<string, unknown>) {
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
