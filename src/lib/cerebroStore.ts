import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from './firebase';
import type {
  AuditEntry,
  BackgroundJob,
  CerebroMemory,
  CognitiveMode,
  ConversationEpisode,
  CustomEvolutionSector,
  EvolutionProposal,
  HuntThrottleLevel,
  JarvisReminder,
  McpServerConfig,
  ModelCategoryRanking,
  OpenRoutingPriority,
  PersonalityMode,
  PreferredOpenFamily,
  ProjectWorkspace,
  ReminderStatus,
  ScheduledTask,
  ScheduledTaskType,
  SkillDomain,
  SpecialistDomain,
  UserProfile,
  VadSensitivity,
  ValidatedSkill,
  VisualTheme,
} from '../types/jarvis';

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

async function computeEmbeddingSafe(text: string): Promise<number[]> {
  try {
    const res = await fetch('/api/jarvis/embed', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: text.slice(0, 4000) }),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { vector?: number[] };
    return Array.isArray(data.vector) ? data.vector.slice(0, 128) : [];
  } catch {
    return [];
  }
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0 || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

const INTENT_SYNONYMS: Array<[RegExp, string[]]> = [
  [/\b(3d|blender|modelo|malha|cena|three|shader|render)\b/i, ['blender', 'threejs', '3d', 'malha', 'cena', 'pbr', 'glb']],
  [/\b(video|clipe|filme|edicao|corte|legenda|srt|ffmpeg|reel|tiktok|youtube)\b/i, ['video', 'ffmpeg', 'corte', 'legenda', 'storyboard', 'edicao', 'sfx']],
  [/\b(site|landing|pagina|frontend|web|design|ui|slide|apresentacao)\b/i, ['website', 'html', 'design', 'svg', 'slides', 'studio', 'layout']],
  [/\b(reversa|copia|clonar|igual|reconstruir|jogo|game|mecanica|fisica)\b/i, ['reversa', 'reconstrucao', 'mecanica', 'fisica', 'dom', 'codigo', 'shader']],
  [/\b(pc|computador|ram|memoria|disco|cpu|gpu|travar|lento|hardware)\b/i, ['hardware', 'ram', 'disco', 'cpu', 'gpu', '8gb', 'desempenho']],
  [/\b(mcp|plugin|github|evolucao|atualizar|ferramenta|automacao)\b/i, ['mcp', 'github', 'evolucao', 'quarentena', 'plugin', 'stdio']],
  [/\b(tela|print|visao|olhar|enxergar|zoom|recorte)\b/i, ['tela', 'visao', 'print', 'screenshot', 'region', 'crop']],
  [/\b(projeto|app|sistema|aquilo|coisa|negocio|ideia)\b/i, ['project', 'projeto', 'arquitetura', 'plano']],
];

function normalizeTokens(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9_]+/)
    .filter((w) => w.length >= 2);
}

export function expandIntentTokens(queryText: string): string[] {
  const base = normalizeTokens(queryText);
  const expanded = new Set<string>(base);
  const normalizedQuery = queryText
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  for (const [pattern, syns] of INTENT_SYNONYMS) {
    if (pattern.test(normalizedQuery)) {
      for (const s of syns) expanded.add(s);
    }
  }
  return Array.from(expanded);
}

function keywordOverlapScore(queryText: string, docText: string, bonusText = ''): number {
  const tokens = expandIntentTokens(queryText);
  if (tokens.length === 0) return 0;
  const hay = docText
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
  const bonusHay = bonusText
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  let weightedHits = 0;
  for (const w of tokens) {
    if (bonusHay.includes(w)) {
      weightedHits += 1.4;
    } else if (hay.includes(w)) {
      weightedHits += 1;
    }
  }
  return Math.min(1, weightedHits / Math.max(tokens.length, 2));
}

function matchesWorkspaceScope(itemWorkspaceId: string | undefined, activeWorkspaceId: string): boolean {
  const itemScope = (itemWorkspaceId || 'global').trim() || 'global';
  const activeScope = (activeWorkspaceId || 'global').trim() || 'global';
  // Memória global sempre é incluída; itens de projeto específico entram quando o workspace ativo corresponder
  return itemScope === 'global' || itemScope === activeScope;
}

export async function retrieveRelevantRecall(
  queryText: string,
  memories: CerebroMemory[],
  episodes: ConversationEpisode[],
  skills: ValidatedSkill[] = [],
  activeWorkspaceId = 'global'
): Promise<{
  memoriesSummary: string;
  recallContext: string;
  skillsSummary: string;
}> {
  const cleanQuery = queryText.trim();
  const queryVec = cleanQuery.length >= 4 ? await computeEmbeddingSafe(cleanQuery) : [];

  const scopedMemories = memories.filter((m) => matchesWorkspaceScope(m.workspaceId, activeWorkspaceId));
  const scopedEpisodes = episodes.filter((ep) => matchesWorkspaceScope(ep.workspaceId, activeWorkspaceId));
  const scopedSkills = skills.filter((sk) => matchesWorkspaceScope(sk.workspaceId, activeWorkspaceId));

  const rankedMemories = scopedMemories
    .map((m) => {
      const vecScore =
        queryVec.length > 0 && Array.isArray(m.embedding)
          ? cosineSimilarity(queryVec, m.embedding)
          : 0;
      const kwScore = cleanQuery
        ? keywordOverlapScore(
            cleanQuery,
            `${m.title} ${m.aliases || ''} ${m.content}`,
            `${m.title} ${m.aliases || ''}`
          )
        : 0;
      const scopeBoost = m.workspaceId && m.workspaceId === activeWorkspaceId && activeWorkspaceId !== 'global' ? 0.08 : 0;
      return { item: m, score: vecScore * 0.62 + kwScore * 0.38 + scopeBoost };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 18);

  const memoriesSummary = rankedMemories
    .map(
      ({ item }) =>
        `- [${item.category}${item.workspaceId && item.workspaceId !== 'global' ? ` · ${item.workspaceId}` : ''}] ${item.title}${item.aliases ? ` (apelidos: ${item.aliases})` : ''}: ${item.content}${item.sourceUrl ? ` (Fonte: ${item.sourceUrl})` : ''}`
    )
    .join('\n');

  const rankedEpisodes = scopedEpisodes
    .map((ep) => {
      const vecScore =
        queryVec.length > 0 && Array.isArray(ep.embedding)
          ? cosineSimilarity(queryVec, ep.embedding)
          : 0;
      const kwScore = cleanQuery
        ? keywordOverlapScore(
            cleanQuery,
            `${ep.sessionLabel} ${ep.summary} ${ep.transcriptText}`,
            `${ep.sessionLabel} ${ep.summary}`
          )
        : 0;
      return { item: ep, score: vecScore * 0.62 + kwScore * 0.38 };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 4);

  const recallContext = rankedEpisodes
    .map(
      ({ item }) =>
        `[Sessão ${item.sessionLabel} · ${new Date(item.updatedAt).toLocaleString('pt-BR')}]\nResumo: ${item.summary}\nTrechos literais:\n${item.transcriptText.slice(-2600)}`
    )
    .join('\n\n');

  const rankedSkills = scopedSkills
    .map((sk) => {
      const vecScore =
        queryVec.length > 0 && Array.isArray(sk.embedding)
          ? cosineSimilarity(queryVec, sk.embedding)
          : 0;
      const kwScore = cleanQuery
        ? keywordOverlapScore(cleanQuery, `${sk.title} ${sk.domain} ${sk.summary}`, sk.title)
        : 0;
      return { item: sk, score: vecScore * 0.64 + kwScore * 0.36 };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const skillsSummary = rankedSkills
    .map(
      ({ item }) =>
        `- [${item.domain}] ${item.title} (${item.usageCount}x): ${item.summary}\nTrecho validado:\n${item.validatedScript.slice(0, 1100)}`
    )
    .join('\n\n');

  return { memoriesSummary, recallContext, skillsSummary };
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data();
      const cyclesRaw = Number(data.defaultMissionCycles);
      const safeCycles = Number.isInteger(cyclesRaw) && cyclesRaw >= 1 && cyclesRaw <= 5 ? cyclesRaw : 3;
      const ghostStepsRaw = Number(data.ghostPilotMaxSteps);
      const safeGhostSteps =
        Number.isInteger(ghostStepsRaw) && ghostStepsRaw >= 1 && ghostStepsRaw <= 15
          ? ghostStepsRaw
          : 5;
      return {
        uid: user.uid,
        displayName: String(data.displayName || user.displayName || 'Operador').slice(0, 120),
        personalityMode: (data.personalityMode as PersonalityMode) || 'stark_witty',
        voiceName: String(data.voiceName || 'Charon').slice(0, 64),
        vadSensitivity: (data.vadSensitivity as VadSensitivity) || 'natural',
        cognitiveMode: (data.cognitiveMode as CognitiveMode) || 'balanced',
        visualTheme: data.visualTheme === 'ruby' || data.visualTheme === 'ultron' ? 'ruby' : 'jarvis',
        defaultMissionCycles: safeCycles,
        openRoutingPriority:
          (data.openRoutingPriority as OpenRoutingPriority) || 'open_ceiling_first',
        preferredOpenFamily: (data.preferredOpenFamily as PreferredOpenFamily) || 'auto',
        crossReviewEnabled: data.crossReviewEnabled !== false,
        autoEvolutionEnabled: data.autoEvolutionEnabled !== false,
        huntPausedUntilIso:
          typeof data.huntPausedUntilIso === 'string' ? data.huntPausedUntilIso : undefined,
        huntThrottleLevel: (data.huntThrottleLevel as HuntThrottleLevel) || 'normal',
        dailyBriefingEnabled: data.dailyBriefingEnabled !== false,
        defaultWorkspaceId:
          typeof data.defaultWorkspaceId === 'string' && data.defaultWorkspaceId.trim()
            ? data.defaultWorkspaceId.trim().slice(0, 64)
            : 'global',
        ghostPilotMaxSteps: safeGhostSteps,
        disabledModules: Array.isArray(data.disabledModules)
          ? (data.disabledModules as string[]).slice(0, 30)
          : [],
      };
    }

    const profilePayload = {
      uid: user.uid,
      displayName: (user.displayName || 'Operador').slice(0, 120),
      personalityMode: 'stark_witty' as PersonalityMode,
      voiceName: 'Charon',
      vadSensitivity: 'natural' as VadSensitivity,
      cognitiveMode: 'balanced' as CognitiveMode,
      visualTheme: 'jarvis' as VisualTheme,
      defaultMissionCycles: 3,
      openRoutingPriority: 'open_ceiling_first' as OpenRoutingPriority,
      preferredOpenFamily: 'auto' as PreferredOpenFamily,
      crossReviewEnabled: true,
      autoEvolutionEnabled: true,
      huntPausedUntilIso: '',
      huntThrottleLevel: 'normal' as HuntThrottleLevel,
      dailyBriefingEnabled: true,
      defaultWorkspaceId: 'global',
      ghostPilotMaxSteps: 5,
      disabledModules: [] as string[],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, profilePayload);
    return {
      uid: user.uid,
      displayName: profilePayload.displayName,
      personalityMode: profilePayload.personalityMode,
      voiceName: profilePayload.voiceName,
      vadSensitivity: profilePayload.vadSensitivity,
      cognitiveMode: profilePayload.cognitiveMode,
      visualTheme: profilePayload.visualTheme,
      defaultMissionCycles: profilePayload.defaultMissionCycles,
      openRoutingPriority: profilePayload.openRoutingPriority,
      preferredOpenFamily: profilePayload.preferredOpenFamily,
      crossReviewEnabled: profilePayload.crossReviewEnabled,
      autoEvolutionEnabled: profilePayload.autoEvolutionEnabled,
      huntPausedUntilIso: '',
      huntThrottleLevel: profilePayload.huntThrottleLevel,
      dailyBriefingEnabled: profilePayload.dailyBriefingEnabled,
      defaultWorkspaceId: profilePayload.defaultWorkspaceId,
      ghostPilotMaxSteps: profilePayload.ghostPilotMaxSteps,
      disabledModules: [],
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfileSettings(
  uid: string,
  updates: {
    displayName?: string;
    personalityMode?: PersonalityMode;
    voiceName?: string;
    vadSensitivity?: VadSensitivity;
    cognitiveMode?: CognitiveMode;
    visualTheme?: VisualTheme;
    defaultMissionCycles?: number;
    openRoutingPriority?: OpenRoutingPriority;
    preferredOpenFamily?: PreferredOpenFamily;
    crossReviewEnabled?: boolean;
    autoEvolutionEnabled?: boolean;
    huntPausedUntilIso?: string;
    huntThrottleLevel?: HuntThrottleLevel;
    dailyBriefingEnabled?: boolean;
    defaultWorkspaceId?: string;
    ghostPilotMaxSteps?: number;
    disabledModules?: string[];
  }
): Promise<void> {
  const path = `users/${uid}`;
  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (updates.displayName !== undefined) payload.displayName = updates.displayName.slice(0, 120);
  if (updates.personalityMode !== undefined) payload.personalityMode = updates.personalityMode;
  if (updates.voiceName !== undefined) payload.voiceName = updates.voiceName.slice(0, 64);
  if (updates.vadSensitivity !== undefined) payload.vadSensitivity = updates.vadSensitivity;
  if (updates.cognitiveMode !== undefined) payload.cognitiveMode = updates.cognitiveMode;
  if (updates.visualTheme !== undefined) {
    payload.visualTheme = updates.visualTheme === 'ruby' ? 'ruby' : 'jarvis';
  }
  if (updates.defaultMissionCycles !== undefined) {
    payload.defaultMissionCycles = Math.min(5, Math.max(1, Math.round(updates.defaultMissionCycles)));
  }
  if (updates.openRoutingPriority !== undefined) {
    payload.openRoutingPriority = updates.openRoutingPriority;
  }
  if (updates.preferredOpenFamily !== undefined) {
    payload.preferredOpenFamily = updates.preferredOpenFamily;
  }
  if (updates.crossReviewEnabled !== undefined) {
    payload.crossReviewEnabled = Boolean(updates.crossReviewEnabled);
  }
  if (updates.autoEvolutionEnabled !== undefined) {
    payload.autoEvolutionEnabled = Boolean(updates.autoEvolutionEnabled);
  }
  if (updates.huntPausedUntilIso !== undefined) {
    payload.huntPausedUntilIso = String(updates.huntPausedUntilIso).slice(0, 64);
  }
  if (updates.huntThrottleLevel !== undefined) {
    payload.huntThrottleLevel = updates.huntThrottleLevel;
  }
  if (updates.dailyBriefingEnabled !== undefined) {
    payload.dailyBriefingEnabled = Boolean(updates.dailyBriefingEnabled);
  }
  if (updates.defaultWorkspaceId !== undefined) {
    payload.defaultWorkspaceId = (updates.defaultWorkspaceId.trim() || 'global').slice(0, 64);
  }
  if (updates.ghostPilotMaxSteps !== undefined) {
    payload.ghostPilotMaxSteps = Math.min(15, Math.max(1, Math.round(updates.ghostPilotMaxSteps)));
  }
  if (updates.disabledModules !== undefined) {
    payload.disabledModules = updates.disabledModules.slice(0, 30).map((s) => String(s).slice(0, 64));
  }
  try {
    await updateDoc(doc(db, 'users', uid), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function loadCerebroMemories(uid: string): Promise<CerebroMemory[]> {
  const path = `users/${uid}/memories`;
  try {
    const q = query(
      collection(db, 'users', uid, 'memories'),
      orderBy('updatedAt', 'desc'),
      limit(300)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        category: (data.category as CerebroMemory['category']) || 'preference',
        title: String(data.title || ''),
        content: String(data.content || ''),
        aliases: typeof data.aliases === 'string' ? data.aliases : undefined,
        sourceUrl: typeof data.sourceUrl === 'string' ? data.sourceUrl : undefined,
        workspaceId: typeof data.workspaceId === 'string' ? data.workspaceId : 'global',
        embedding: Array.isArray(data.embedding) ? (data.embedding as number[]) : undefined,
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveCerebroMemory(
  uid: string,
  input: {
    category: CerebroMemory['category'];
    title: string;
    content: string;
    aliases?: string;
    sourceUrl?: string;
    workspaceId?: string;
  }
): Promise<CerebroMemory> {
  const memoryId = `mem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `users/${uid}/memories/${memoryId}`;
  const cleanTitle = input.title.trim().slice(0, 120) || 'Memória';
  const cleanContent = input.content.trim().slice(0, 1800) || '';
  const cleanAliases = input.aliases ? input.aliases.trim().slice(0, 240) : '';
  const cleanWorkspace = (input.workspaceId || 'global').trim().slice(0, 64) || 'global';
  const embedding = await computeEmbeddingSafe(
    `${cleanTitle}\n${cleanAliases ? `${cleanAliases}\n` : ''}${cleanContent}`
  );

  try {
    const payload: Record<string, unknown> = {
      ownerId: uid,
      category: input.category,
      title: cleanTitle,
      content: cleanContent,
      workspaceId: cleanWorkspace,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (cleanAliases) {
      payload.aliases = cleanAliases;
    }
    if (input.sourceUrl && /^https?:\/\//i.test(input.sourceUrl.trim())) {
      payload.sourceUrl = input.sourceUrl.trim().slice(0, 500);
    }
    if (embedding.length > 0) {
      payload.embedding = embedding;
    }
    await setDoc(doc(db, 'users', uid, 'memories', memoryId), payload);
    const now = new Date().toISOString();
    return {
      id: memoryId,
      category: input.category,
      title: cleanTitle,
      content: cleanContent,
      aliases: cleanAliases || undefined,
      sourceUrl: typeof payload.sourceUrl === 'string' ? payload.sourceUrl : undefined,
      workspaceId: cleanWorkspace,
      embedding: embedding.length > 0 ? embedding : undefined,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteCerebroMemory(uid: string, memoryId: string): Promise<void> {
  const path = `users/${uid}/memories/${memoryId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'memories', memoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadEpisodes(uid: string): Promise<ConversationEpisode[]> {
  const path = `users/${uid}/episodes`;
  try {
    const q = query(
      collection(db, 'users', uid, 'episodes'),
      orderBy('updatedAt', 'desc'),
      limit(100)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        sessionLabel: String(data.sessionLabel || 'Sessão'),
        summary: String(data.summary || ''),
        transcriptText: String(data.transcriptText || ''),
        turnCount: Number(data.turnCount || 1),
        workspaceId: typeof data.workspaceId === 'string' ? data.workspaceId : 'global',
        embedding: Array.isArray(data.embedding) ? (data.embedding as number[]) : undefined,
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertConversationEpisode(
  uid: string,
  episodeId: string,
  input: {
    sessionLabel: string;
    summary: string;
    transcriptText: string;
    turnCount: number;
    workspaceId?: string;
    isNew: boolean;
  }
): Promise<ConversationEpisode> {
  const path = `users/${uid}/episodes/${episodeId}`;
  const cleanTranscript = input.transcriptText.slice(-16000);
  const cleanSummary = input.summary.slice(0, 600) || 'Diálogo contínuo';
  const cleanLabel = input.sessionLabel.slice(0, 140) || 'Sessão Jarvis';
  const cleanWorkspace = (input.workspaceId || 'global').trim().slice(0, 64) || 'global';
  const turnCount = Math.max(1, Math.min(500, Math.round(input.turnCount)));
  const embedding = await computeEmbeddingSafe(`${cleanSummary}\n${cleanTranscript.slice(-2400)}`);

  try {
    const ref = doc(db, 'users', uid, 'episodes', episodeId);
    const shouldCreate = input.isNew ? !(await getDoc(ref)).exists() : false;
    if (shouldCreate) {
      const payload: Record<string, unknown> = {
        ownerId: uid,
        sessionLabel: cleanLabel,
        summary: cleanSummary,
        transcriptText: cleanTranscript,
        turnCount,
        workspaceId: cleanWorkspace,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (embedding.length > 0) payload.embedding = embedding;
      await setDoc(ref, payload);
    } else {
      const payload: Record<string, unknown> = {
        sessionLabel: cleanLabel,
        summary: cleanSummary,
        transcriptText: cleanTranscript,
        turnCount,
        workspaceId: cleanWorkspace,
        updatedAt: serverTimestamp(),
      };
      if (embedding.length > 0) payload.embedding = embedding;
      await updateDoc(ref, payload);
    }
    const now = new Date().toISOString();
    return {
      id: episodeId,
      sessionLabel: cleanLabel,
      summary: cleanSummary,
      transcriptText: cleanTranscript,
      turnCount,
      workspaceId: cleanWorkspace,
      embedding: embedding.length > 0 ? embedding : undefined,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, input.isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteEpisode(uid: string, episodeId: string): Promise<void> {
  const path = `users/${uid}/episodes/${episodeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'episodes', episodeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadSkills(uid: string): Promise<ValidatedSkill[]> {
  const path = `users/${uid}/skills`;
  try {
    const q = query(
      collection(db, 'users', uid, 'skills'),
      orderBy('updatedAt', 'desc'),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title || 'Skill'),
        domain: (data.domain as SkillDomain) || 'code',
        summary: String(data.summary || ''),
        validatedScript: String(data.validatedScript || ''),
        usageCount: Number(data.usageCount || 1),
        workspaceId: typeof data.workspaceId === 'string' ? data.workspaceId : 'global',
        embedding: Array.isArray(data.embedding) ? (data.embedding as number[]) : undefined,
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveValidatedSkill(
  uid: string,
  input: {
    title: string;
    domain: SkillDomain;
    summary: string;
    validatedScript: string;
    workspaceId?: string;
  }
): Promise<ValidatedSkill> {
  const skillId = `sk_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `users/${uid}/skills/${skillId}`;
  const cleanTitle = input.title.trim().slice(0, 120) || 'Skill Validada';
  const cleanSummary = input.summary.trim().slice(0, 600) || 'Solução validada';
  const cleanScript = input.validatedScript.trim().slice(0, 6000) || '';
  const cleanWorkspace = (input.workspaceId || 'global').trim().slice(0, 64) || 'global';
  const embedding = await computeEmbeddingSafe(`${cleanTitle}\n${cleanSummary}`);

  try {
    const payload: Record<string, unknown> = {
      ownerId: uid,
      title: cleanTitle,
      domain: input.domain,
      summary: cleanSummary,
      validatedScript: cleanScript,
      usageCount: 1,
      workspaceId: cleanWorkspace,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (embedding.length > 0) {
      payload.embedding = embedding;
    }
    await setDoc(doc(db, 'users', uid, 'skills', skillId), payload);
    const now = new Date().toISOString();
    return {
      id: skillId,
      title: cleanTitle,
      domain: input.domain,
      summary: cleanSummary,
      validatedScript: cleanScript,
      usageCount: 1,
      workspaceId: cleanWorkspace,
      embedding: embedding.length > 0 ? embedding : undefined,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteSkill(uid: string, skillId: string): Promise<void> {
  const path = `users/${uid}/skills/${skillId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'skills', skillId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadMcpServers(uid: string): Promise<McpServerConfig[]> {
  const path = `users/${uid}/mcpServers`;
  try {
    const q = query(
      collection(db, 'users', uid, 'mcpServers'),
      orderBy('updatedAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data.name || 'Plugin MCP'),
        transport: (data.transport as McpServerConfig['transport']) || 'remote_http',
        endpointOrCommand: String(data.endpointOrCommand || ''),
        args: Array.isArray(data.args) ? (data.args as string[]) : [],
        description: String(data.description || ''),
        enabled: Boolean(data.enabled),
        requireConcession: data.requireConcession !== false,
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveMcpServer(
  uid: string,
  input: {
    name: string;
    transport: 'remote_http' | 'local_stdio';
    endpointOrCommand: string;
    args: string[];
    description: string;
    requireConcession: boolean;
  }
): Promise<McpServerConfig> {
  const serverId = `mcp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `users/${uid}/mcpServers/${serverId}`;
  const cleanArgs = input.args.slice(0, 12).map((a) => a.slice(0, 200));

  try {
    await setDoc(doc(db, 'users', uid, 'mcpServers', serverId), {
      ownerId: uid,
      name: input.name.trim().slice(0, 80) || 'Plugin MCP',
      transport: input.transport,
      endpointOrCommand: input.endpointOrCommand.trim().slice(0, 300),
      args: cleanArgs,
      description: input.description.trim().slice(0, 300),
      enabled: true,
      requireConcession: input.requireConcession,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date().toISOString();
    return {
      id: serverId,
      name: input.name.trim().slice(0, 80) || 'Plugin MCP',
      transport: input.transport,
      endpointOrCommand: input.endpointOrCommand.trim().slice(0, 300),
      args: cleanArgs,
      description: input.description.trim().slice(0, 300),
      enabled: true,
      requireConcession: input.requireConcession,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function toggleMcpServerEnabled(
  uid: string,
  serverId: string,
  enabled: boolean
): Promise<void> {
  const path = `users/${uid}/mcpServers/${serverId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'mcpServers', serverId), {
      enabled,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteMcpServer(uid: string, serverId: string): Promise<void> {
  const path = `users/${uid}/mcpServers/${serverId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'mcpServers', serverId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadAuditLogs(uid: string): Promise<AuditEntry[]> {
  const path = `users/${uid}/auditLogs`;
  try {
    const q = query(
      collection(db, 'users', uid, 'auditLogs'),
      orderBy('createdAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        timestamp: toIsoString(data.createdAt),
        title: String(data.title || ''),
        category: data.category as AuditEntry['category'],
        riskLevel: data.riskLevel as AuditEntry['riskLevel'],
        decision: data.decision as AuditEntry['decision'],
        target: String(data.target || ''),
        details: String(data.details || ''),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function appendAuditLog(
  uid: string,
  entry: Omit<AuditEntry, 'id' | 'timestamp'>
): Promise<void> {
  const logId = `aud_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `users/${uid}/auditLogs/${logId}`;
  try {
    await setDoc(doc(db, 'users', uid, 'auditLogs', logId), {
      ownerId: uid,
      title: entry.title.slice(0, 160) || 'Ação',
      category: entry.category,
      riskLevel: entry.riskLevel,
      decision: entry.decision,
      target: entry.target.slice(0, 300) || 'PC',
      details: entry.details.slice(0, 1000) || 'Registrado',
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

function inferEvolutionSector(text: string): EvolutionProposal['sector'] {
  const lower = text.toLowerCase();
  if (/(shopping|price|ecommerce|mercado|frete|fetch|search)/i.test(lower)) {
    return 'shopping_research';
  }
  if (/(video|ffmpeg|remotion|three|audio|anim|srt|3d|blender|midia)/i.test(lower)) {
    return 'media_video';
  }
  if (/(chrome|windows|browser|tab|desktop|hotkey|autom)/i.test(lower)) {
    return 'windows_browser';
  }
  return 'architecture_code';
}

export async function loadEvolutionProposals(uid: string): Promise<EvolutionProposal[]> {
  const path = `users/${uid}/evolutionProposals`;
  try {
    const q = query(
      collection(db, 'users', uid, 'evolutionProposals'),
      orderBy('updatedAt', 'desc'),
      limit(30)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      const title = String(data.title || '');
      const whatItDoes = String(data.whatItDoes || '');
      const howItImprovesJarvis = String(data.howItImprovesJarvis || '');
      return {
        id: d.id,
        repoFullName: String(data.repoFullName || ''),
        repoUrl: String(data.repoUrl || ''),
        title,
        category: (data.category as EvolutionProposal['category']) || 'mcp',
        sector: inferEvolutionSector(`${title} ${whatItDoes} ${howItImprovesJarvis}`),
        stars: Number(data.stars || 0),
        license: String(data.license || 'MIT'),
        ramEstimateMb: Number(data.ramEstimateMb || 64),
        compatibility8Gb:
          (data.compatibility8Gb as EvolutionProposal['compatibility8Gb']) || 'safe',
        whatItDoes,
        howItImprovesJarvis,
        realRisks: String(data.realRisks || ''),
        installMethod:
          (data.installMethod as EvolutionProposal['installMethod']) || 'reference_only',
        suggestedEndpointOrCmd:
          typeof data.suggestedEndpointOrCmd === 'string'
            ? data.suggestedEndpointOrCmd
            : undefined,
        suggestedArgs: Array.isArray(data.suggestedArgs)
          ? (data.suggestedArgs as string[])
          : undefined,
        status: (data.status as EvolutionProposal['status']) || 'pending',
        crossReviewNote:
          typeof data.crossReviewNote === 'string' ? data.crossReviewNote : undefined,
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveEvolutionProposal(
  uid: string,
  input: Omit<EvolutionProposal, 'id' | 'status' | 'createdAt' | 'updatedAt'>
): Promise<EvolutionProposal> {
  const proposalId = `evo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `users/${uid}/evolutionProposals/${proposalId}`;
  const cleanArgs = Array.isArray(input.suggestedArgs)
    ? input.suggestedArgs.slice(0, 12).map((a) => String(a).slice(0, 200))
    : undefined;

  const payload: Record<string, unknown> = {
    ownerId: uid,
    repoFullName: input.repoFullName.trim().slice(0, 160) || 'github/repo',
    repoUrl: input.repoUrl.trim().slice(0, 400) || 'https://github.com',
    title: input.title.trim().slice(0, 140) || 'Proposta GitHub',
    category: input.category,
    stars: Math.max(0, Math.min(10000000, Math.round(Number(input.stars) || 0))),
    license: input.license.trim().slice(0, 60) || 'Desconhecida',
    ramEstimateMb: Math.max(0, Math.min(32768, Math.round(Number(input.ramEstimateMb) || 64))),
    compatibility8Gb: input.compatibility8Gb,
    whatItDoes: input.whatItDoes.trim().slice(0, 500) || 'Integração sugerida.',
    howItImprovesJarvis:
      input.howItImprovesJarvis.trim().slice(0, 500) || 'Amplia capacidade operacional.',
    realRisks:
      input.realRisks.trim().slice(0, 500) || 'Requer revisão manual do repositório antes de uso.',
    installMethod: input.installMethod,
    status: 'pending',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (input.suggestedEndpointOrCmd) {
    payload.suggestedEndpointOrCmd = input.suggestedEndpointOrCmd.trim().slice(0, 300);
  }
  if (cleanArgs && cleanArgs.length > 0) {
    payload.suggestedArgs = cleanArgs;
  }
  if (input.crossReviewNote) {
    payload.crossReviewNote = input.crossReviewNote.trim().slice(0, 400);
  }

  try {
    await setDoc(doc(db, 'users', uid, 'evolutionProposals', proposalId), payload);
    const now = new Date().toISOString();
    return {
      id: proposalId,
      repoFullName: String(payload.repoFullName),
      repoUrl: String(payload.repoUrl),
      title: String(payload.title),
      category: input.category,
      stars: Number(payload.stars),
      license: String(payload.license),
      ramEstimateMb: Number(payload.ramEstimateMb),
      compatibility8Gb: input.compatibility8Gb,
      whatItDoes: String(payload.whatItDoes),
      howItImprovesJarvis: String(payload.howItImprovesJarvis),
      realRisks: String(payload.realRisks),
      installMethod: input.installMethod,
      suggestedEndpointOrCmd:
        typeof payload.suggestedEndpointOrCmd === 'string'
          ? payload.suggestedEndpointOrCmd
          : undefined,
      suggestedArgs: cleanArgs,
      status: 'pending',
      crossReviewNote:
        typeof payload.crossReviewNote === 'string' ? payload.crossReviewNote : undefined,
      sector:
        input.sector ||
        inferEvolutionSector(`${String(payload.repoFullName)} ${String(payload.title)} ${input.category}`),
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateEvolutionProposalStatus(
  uid: string,
  proposalId: string,
  status: 'approved' | 'rejected'
): Promise<void> {
  const path = `users/${uid}/evolutionProposals/${proposalId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'evolutionProposals', proposalId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteEvolutionProposal(uid: string, proposalId: string): Promise<void> {
  const path = `users/${uid}/evolutionProposals/${proposalId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'evolutionProposals', proposalId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function loadModelRankings(uid: string): Promise<ModelCategoryRanking[]> {
  const path = `users/${uid}/modelRankings`;
  try {
    const q = query(
      collection(db, 'users', uid, 'modelRankings'),
      orderBy('score', 'desc'),
      limit(60)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        domain: (data.domain as SpecialistDomain) || 'quick_general',
        modelId: String(data.modelId || ''),
        providerId: String(data.providerId || ''),
        providerLabel: String(data.providerLabel || ''),
        score: Number(data.score || 0),
        avgLatencyMs: Number(data.avgLatencyMs || 0),
        successCount: Number(data.successCount || 0),
        failCount: Number(data.failCount || 0),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveModelRanking(
  uid: string,
  input: {
    domain: SpecialistDomain;
    modelId: string;
    providerId: string;
    providerLabel: string;
    latencyMs: number;
    succeeded: boolean;
  },
  existing?: ModelCategoryRanking
): Promise<ModelCategoryRanking> {
  const cleanDomain: SpecialistDomain = input.domain || 'quick_general';
  const cleanModelId = String(input.modelId || '').trim().slice(0, 160);
  const cleanProviderId = String(input.providerId || '').trim().slice(0, 60);
  const cleanProviderLabel = (
    String(input.providerLabel || '').trim() ||
    cleanProviderId ||
    'Provedor'
  ).slice(0, 120);

  if (!cleanModelId || !cleanProviderId) {
    throw new Error('Dados de telemetria de modelo incompletos (modelId ou providerId ausente).');
  }

  const safeId = `${cleanDomain}__${cleanModelId}`
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  const path = `users/${uid}/modelRankings/${safeId}`;
  const clampedLatency = Math.max(0, Math.min(120000, Math.round(Number(input.latencyMs) || 0)));
  const prevSuccess = existing?.successCount ?? 0;
  const prevFail = existing?.failCount ?? 0;
  const prevAvg = existing?.avgLatencyMs ?? clampedLatency;

  const successCount = Math.min(1000000, prevSuccess + (input.succeeded ? 1 : 0));
  const failCount = Math.min(1000000, prevFail + (input.succeeded ? 0 : 1));
  const avgLatencyMs = input.succeeded
    ? Math.round((prevAvg * Math.max(1, prevSuccess) + clampedLatency) / Math.max(1, successCount))
    : prevAvg;

  const speedBonus = Math.max(0, 120 - Math.round(avgLatencyMs / 100));
  const score = Math.max(
    0,
    Math.min(1000, Number((100 + successCount * 22 - failCount * 35 + speedBonus * 0.5).toFixed(2)))
  );

  try {
    const ref = doc(db, 'users', uid, 'modelRankings', safeId);
    if (existing) {
      await updateDoc(ref, {
        providerId: cleanProviderId,
        providerLabel: cleanProviderLabel,
        score,
        avgLatencyMs,
        successCount,
        failCount,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ownerId: uid,
        domain: cleanDomain,
        modelId: cleanModelId,
        providerId: cleanProviderId,
        providerLabel: cleanProviderLabel,
        score,
        avgLatencyMs,
        successCount,
        failCount,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return {
      id: safeId,
      domain: cleanDomain,
      modelId: cleanModelId,
      providerId: cleanProviderId,
      providerLabel: cleanProviderLabel,
      score,
      avgLatencyMs,
      successCount,
      failCount,
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, existing ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function loadReminders(uid: string): Promise<JarvisReminder[]> {
  const path = `users/${uid}/reminders`;
  try {
    const q = query(
      collection(db, 'users', uid, 'reminders'),
      orderBy('notifyAtIso', 'asc'),
      limit(40)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title || 'Lembrete'),
        details: String(data.details || ''),
        targetTimeIso: String(data.targetTimeIso || new Date().toISOString()),
        notifyAtIso: String(data.notifyAtIso || new Date().toISOString()),
        status: (data.status as ReminderStatus) || 'scheduled',
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createReminder(
  uid: string,
  input: {
    title: string;
    details?: string;
    targetTimeIso: string;
    notifyAtIso?: string;
  }
): Promise<JarvisReminder> {
  const reminderId = `rem_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `users/${uid}/reminders/${reminderId}`;
  const targetMs = Date.parse(input.targetTimeIso) || Date.now() + 2 * 60 * 60 * 1000;
  const computedNotifyMs = Math.max(Date.now(), targetMs - 2 * 60 * 60 * 1000);
  const targetTimeIso = new Date(targetMs).toISOString().slice(0, 64);
  const notifyAtIso = (input.notifyAtIso || new Date(computedNotifyMs).toISOString()).slice(0, 64);
  const cleanTitle = input.title.trim().slice(0, 160) || 'Compromisso';
  const cleanDetails = (input.details || '').trim().slice(0, 800);

  try {
    await setDoc(doc(db, 'users', uid, 'reminders', reminderId), {
      ownerId: uid,
      title: cleanTitle,
      details: cleanDetails,
      targetTimeIso,
      notifyAtIso,
      status: 'scheduled',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date().toISOString();
    return {
      id: reminderId,
      title: cleanTitle,
      details: cleanDetails,
      targetTimeIso,
      notifyAtIso,
      status: 'scheduled',
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateReminderStatus(
  uid: string,
  reminderId: string,
  status: ReminderStatus
): Promise<void> {
  const path = `users/${uid}/reminders/${reminderId}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'reminders', reminderId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteReminder(uid: string, reminderId: string): Promise<void> {
  const path = `users/${uid}/reminders/${reminderId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'reminders', reminderId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Workspaces do Cérebro (Global + Projetos Isolados) ----------

export async function loadWorkspaces(uid: string): Promise<ProjectWorkspace[]> {
  const path = `users/${uid}/workspaces`;
  try {
    const q = query(collection(db, 'users', uid, 'workspaces'), orderBy('updatedAt', 'desc'), limit(24));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        slug: String(data.slug || d.id),
        name: String(data.name || 'Projeto'),
        description: typeof data.description === 'string' ? data.description : undefined,
        isDefault: Boolean(data.isDefault),
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createWorkspace(
  uid: string,
  input: { name: string; description?: string; isDefault?: boolean }
): Promise<ProjectWorkspace> {
  const cleanName = input.name.trim().slice(0, 80) || 'Novo Projeto';
  const slugBase = cleanName
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const slug = slugBase || `projeto-${Date.now().toString(36)}`;
  const wsId = `ws_${slug}_${Date.now().toString(36).slice(-4)}`.slice(0, 64);
  const path = `users/${uid}/workspaces/${wsId}`;
  const cleanDesc = (input.description || '').trim().slice(0, 400);

  try {
    await setDoc(doc(db, 'users', uid, 'workspaces', wsId), {
      ownerId: uid,
      slug,
      name: cleanName,
      description: cleanDesc,
      isDefault: Boolean(input.isDefault),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date().toISOString();
    return {
      id: wsId,
      slug,
      name: cleanName,
      description: cleanDesc || undefined,
      isDefault: Boolean(input.isDefault),
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteWorkspace(uid: string, workspaceId: string): Promise<void> {
  const path = `users/${uid}/workspaces/${workspaceId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'workspaces', workspaceId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Tarefas Agendadas Persistentes (Firestore + Cloud Scheduler) ----------

export async function loadScheduledTasks(uid: string): Promise<ScheduledTask[]> {
  const path = `users/${uid}/scheduledTasks`;
  try {
    const q = query(collection(db, 'users', uid, 'scheduledTasks'), orderBy('updatedAt', 'desc'), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        title: String(data.title || 'Tarefa agendada'),
        taskType: (data.taskType as ScheduledTaskType) || 'research',
        promptOrQuery: String(data.promptOrQuery || ''),
        intervalMinutes: Number(data.intervalMinutes || 240),
        nextRunAtIso: String(data.nextRunAtIso || new Date().toISOString()),
        lastRunAtIso: typeof data.lastRunAtIso === 'string' && data.lastRunAtIso ? data.lastRunAtIso : undefined,
        lastResultSummary: typeof data.lastResultSummary === 'string' && data.lastResultSummary ? data.lastResultSummary : undefined,
        lastError: typeof data.lastError === 'string' && data.lastError ? data.lastError : undefined,
        enabled: Boolean(data.enabled),
        status: (data.status as ScheduledTask['status']) || 'idle',
        workspaceId: typeof data.workspaceId === 'string' ? data.workspaceId : 'global',
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createScheduledTask(
  uid: string,
  input: {
    title: string;
    taskType: ScheduledTaskType;
    promptOrQuery: string;
    intervalMinutes: number;
    workspaceId?: string;
  }
): Promise<ScheduledTask> {
  const taskId = `sch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const path = `users/${uid}/scheduledTasks/${taskId}`;
  const cleanTitle = input.title.trim().slice(0, 140) || 'Pesquisa periódica';
  const cleanPrompt = input.promptOrQuery.trim().slice(0, 1200) || cleanTitle;
  const intervalMinutes = Math.max(15, Math.min(10080, Math.round(Number(input.intervalMinutes) || 240)));
  const nextRunAtIso = new Date().toISOString();
  const cleanWorkspace = (input.workspaceId || 'global').trim().slice(0, 64) || 'global';

  try {
    await setDoc(doc(db, 'users', uid, 'scheduledTasks', taskId), {
      ownerId: uid,
      title: cleanTitle,
      taskType: input.taskType,
      promptOrQuery: cleanPrompt,
      intervalMinutes,
      nextRunAtIso,
      enabled: true,
      status: 'idle',
      workspaceId: cleanWorkspace,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date().toISOString();
    return {
      id: taskId,
      title: cleanTitle,
      taskType: input.taskType,
      promptOrQuery: cleanPrompt,
      intervalMinutes,
      nextRunAtIso,
      enabled: true,
      status: 'idle',
      workspaceId: cleanWorkspace,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function toggleScheduledTaskEnabled(
  uid: string,
  task: ScheduledTask,
  enabled: boolean
): Promise<void> {
  const path = `users/${uid}/scheduledTasks/${task.id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'scheduledTasks', task.id), {
      title: task.title.slice(0, 140),
      taskType: task.taskType,
      promptOrQuery: task.promptOrQuery.slice(0, 1200),
      intervalMinutes: task.intervalMinutes,
      nextRunAtIso: task.nextRunAtIso,
      enabled,
      status: task.status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteScheduledTask(uid: string, taskId: string): Promise<void> {
  const path = `users/${uid}/scheduledTasks/${taskId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'scheduledTasks', taskId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// ---------- Background Jobs Persistidos no Firestore ----------

export async function loadBackgroundJobsFirestore(uid: string): Promise<BackgroundJob[]> {
  const path = `users/${uid}/backgroundJobs`;
  try {
    const q = query(collection(db, 'users', uid, 'backgroundJobs'), orderBy('updatedAt', 'desc'), limit(20));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.jobId || d.id),
        kind: (data.kind as BackgroundJob['kind']) || 'chat_heavy',
        title: String(data.title || 'Tarefa em segundo plano'),
        status: (data.status as BackgroundJob['status']) || 'completed',
        progressPct: Number(data.progressPct ?? 100),
        statusText: String(data.statusText || ''),
        resultReply: typeof data.resultReply === 'string' ? data.resultReply : undefined,
        providerLabel: typeof data.providerLabel === 'string' ? data.providerLabel : undefined,
        error: typeof data.error === 'string' ? data.error : undefined,
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function upsertBackgroundJobFirestore(uid: string, job: BackgroundJob): Promise<void> {
  const safeId = job.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 100);
  const path = `users/${uid}/backgroundJobs/${safeId}`;
  try {
    const ref = doc(db, 'users', uid, 'backgroundJobs', safeId);
    const snap = await getDoc(ref);
    const basePayload: Record<string, unknown> = {
      status: job.status,
      progressPct: Math.max(0, Math.min(100, Math.round(job.progressPct))),
      statusText: String(job.statusText || '').slice(0, 200),
      updatedAt: serverTimestamp(),
    };
    if (job.resultReply) basePayload.resultReply = job.resultReply.slice(0, 24000);
    if (job.providerLabel) basePayload.providerLabel = job.providerLabel.slice(0, 120);
    if (job.error) basePayload.error = job.error.slice(0, 500);

    if (snap.exists()) {
      await updateDoc(ref, basePayload);
    } else {
      await setDoc(ref, {
        ...basePayload,
        ownerId: uid,
        jobId: safeId,
        kind: job.kind,
        title: String(job.title || 'Tarefa').slice(0, 140),
        createdAt: serverTimestamp(),
      });
    }
  } catch {
    // Sincronização em melhor esforço quando cliente autenticado; erros críticos aparecem no banner Cloud Worker
  }
}

// ---------- Setores Customizados do Radar de Evolução ----------

export async function loadEvolutionSectors(uid: string): Promise<CustomEvolutionSector[]> {
  const path = `users/${uid}/evolutionSectors`;
  try {
    const q = query(collection(db, 'users', uid, 'evolutionSectors'), orderBy('updatedAt', 'desc'), limit(25));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        sectorKey: String(data.sectorKey || d.id),
        sectorLabel: String(data.sectorLabel || 'Novo Setor'),
        queries: Array.isArray(data.queries) ? (data.queries as string[]) : [],
        improvementNote: String(data.improvementNote || ''),
        status: (data.status as CustomEvolutionSector['status']) || 'pending',
        proposedBy: (data.proposedBy as CustomEvolutionSector['proposedBy']) || 'jarvis_radar',
        lastScannedAtIso: typeof data.lastScannedAtIso === 'string' ? data.lastScannedAtIso : undefined,
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveEvolutionSector(
  uid: string,
  input: {
    sectorKey: string;
    sectorLabel: string;
    queries: string[];
    improvementNote: string;
    proposedBy: 'jarvis_radar' | 'user';
    status?: 'pending' | 'approved';
  }
): Promise<CustomEvolutionSector> {
  const secId = `sec_${input.sectorKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40)}_${Date.now().toString(36).slice(-4)}`;
  const path = `users/${uid}/evolutionSectors/${secId}`;
  const cleanQueries = input.queries.slice(0, 6).map((q) => q.trim().slice(0, 200)).filter(Boolean);
  const status = input.status || 'pending';
  try {
    await setDoc(doc(db, 'users', uid, 'evolutionSectors', secId), {
      ownerId: uid,
      sectorKey: input.sectorKey.slice(0, 64),
      sectorLabel: input.sectorLabel.slice(0, 140),
      queries: cleanQueries.length > 0 ? cleanQueries : [input.sectorLabel.slice(0, 120)],
      improvementNote: input.improvementNote.slice(0, 500),
      status,
      proposedBy: input.proposedBy,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = new Date().toISOString();
    return {
      id: secId,
      sectorKey: input.sectorKey.slice(0, 64),
      sectorLabel: input.sectorLabel.slice(0, 140),
      queries: cleanQueries,
      improvementNote: input.improvementNote.slice(0, 500),
      status,
      proposedBy: input.proposedBy,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateEvolutionSectorStatus(
  uid: string,
  sector: CustomEvolutionSector,
  status: 'approved' | 'rejected'
): Promise<void> {
  const path = `users/${uid}/evolutionSectors/${sector.id}`;
  try {
    await updateDoc(doc(db, 'users', uid, 'evolutionSectors', sector.id), {
      sectorLabel: sector.sectorLabel,
      queries: sector.queries,
      improvementNote: sector.improvementNote,
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

