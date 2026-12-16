import type {
  ChatMessage,
  CognitiveMode,
  CopyableBlock,
  LiveVoiceState,
  PermissionPolicy,
  ProposedAction,
} from '../types/jarvis';

export type ActiveTab = 'command' | 'chat' | 'cerebro' | 'modules' | 'agent' | 'permissions';

export const STORAGE_KEYS = {
  agentUrl: 'jarvis_agent_url',
  agentToken: 'jarvis_agent_token',
  aiStudioUrl: 'jarvis_ai_studio_app_url',
  voicePolicy: 'jarvis_voice_policy',
  recentMessages: 'jarvis_recent_messages',
  chatThreads: 'jarvis_chat_threads',
  permissionPolicy: 'jarvis_permission_policy',
  pendingSwitch: 'jarvis_pending_model_switch',
  briefingLastDate: 'jarvis_briefing_last_date',
  activeWorkspaceId: 'jarvis_active_workspace_id',
  ghostPilotMaxSteps: 'jarvis_ghost_pilot_max_steps',
  disabledModules: 'jarvis_disabled_modules',
} as const;

export const DEFAULT_PERMISSION_POLICY: PermissionPolicy = {
  confirmFileCreateOrEdit: true,
  confirmFileDelete: true,
  confirmBrowserNavigation: true,
  confirmSystemOptimization: true,
  confirmBlenderExecution: true,
  confirmDownloadsAndInstalls: true,
  confirmGitOperations: true,
  confirmVisionInput: true,
  confirmMcpTools: true,
};

export const IMMEDIATE_CHROME_COMMANDS = new Set([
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

export function isImmediateMediaOrBrowserAction(action: ProposedAction): boolean {
  if (action.category === 'browser' && action.toolName === 'propose_browser_youtube') {
    return true;
  }
  if (action.category === 'chrome_control') {
    const cmd = String(action.args?.command || '').trim();
    return IMMEDIATE_CHROME_COMMANDS.has(cmd);
  }
  return false;
}

export function computeShouldAutoExecute(action: ProposedAction, pol: PermissionPolicy): boolean {
  if (isImmediateMediaOrBrowserAction(action)) {
    return true;
  }
  if (action.toolName === 'scan_pc_drives' || action.toolName === 'propose_system_settings') {
    return !pol.confirmSystemOptimization;
  }
  if (action.category === 'chrome_control' || action.category === 'browser') {
    return !pol.confirmBrowserNavigation;
  }
  if (action.category === 'files') {
    const op = String(action.args?.operation || '').toLowerCase();
    if (op === 'delete') return !pol.confirmFileDelete;
    return !pol.confirmFileCreateOrEdit;
  }
  if (action.category === 'optimize' || action.category === 'system') {
    return !pol.confirmSystemOptimization;
  }
  if (action.category === 'blender') {
    return !pol.confirmBlenderExecution;
  }
  if (action.category === 'download') {
    return !pol.confirmDownloadsAndInstalls;
  }
  if (action.category === 'git') {
    return !pol.confirmGitOperations;
  }
  if (action.category === 'vision_input') {
    return !pol.confirmVisionInput;
  }
  if (action.category === 'mcp') {
    return !pol.confirmMcpTools;
  }
  return false;
}

export const INITIAL_MESSAGE: ChatMessage = {
  id: 'msg_welcome',
  role: 'model',
  text:
    'Sistemas prontos, senhor. Diga "Jarvis" para falar ao vivo ou mande qualquer tarefa por aqui — fico com você em tempo real sem travar a conversa.',
  timestamp: new Date().toISOString(),
};

export const QUICK_PROMPTS = [
  'Encontre o melhor custo-benefício com link verificado para mouse gamer Logitech entrega Campo Maior PI',
  'Componha uma música autoral completa em segundo plano com letra e arranjo',
  'Entra no YouTube, pesquisa vídeo do Paulo Muzy e abre para mim',
  'Analise meu próximo projeto com ideias fora da caixa e plano de execução',
];

export function isSafeHttpUrl(raw: unknown): raw is string {
  return typeof raw === 'string' && /^https?:\/\//i.test(raw.trim());
}

export function isSafeLocalAgentUrl(raw: string): boolean {
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(raw.trim());
}

export function isVersionBelow(current: string | undefined, target: string): boolean {
  if (!current) return true;
  const a = current.split('.').map((n) => parseInt(n, 10) || 0);
  const b = target.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) < (b[i] || 0)) return true;
    if ((a[i] || 0) > (b[i] || 0)) return false;
  }
  return false;
}

export function parseInlineCopyBlocks(msg: ChatMessage): CopyableBlock[] {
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
    if (content.length < 24) continue;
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

export const VOICE_STATE_LABEL: Record<LiveVoiceState, string> = {
  disconnected: 'Voz em modo manual',
  standby_wake: 'Escuta local ativa — diga "Jarvis"',
  connecting: 'Conectando chamada ao vivo...',
  listening: 'Ouvindo você em tempo real',
  thinking: 'Processando raciocínio...',
  speaking: 'Jarvis falando ao vivo',
  paused: 'Modo espera — diga "pode continuar"',
};

export const COGNITIVE_MODE_LABEL: Record<CognitiveMode, string> = {
  balanced: 'Equilibrado',
  rigorous: 'Rigor Verificado',
  creative: 'Fora da Caixa',
  multi_ai: 'Multi-IA Nuvem',
};
