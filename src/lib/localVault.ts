import type {
  AuditEntry,
  CerebroMemory,
  ChatThread,
  CognitiveMode,
  ConversationEpisode,
  EvolutionProposal,
  JarvisReminder,
  McpServerConfig,
  OpenRoutingPriority,
  PermissionPolicy,
  PersonalityMode,
  PreferredOpenFamily,
  VadSensitivity,
  ValidatedSkill,
  VisualTheme,
} from '../types/jarvis';

const DB_NAME = 'jarvis_local_vault_v1';
const DB_VERSION = 1;
const STORE_NAME = 'kv';
const LS_FALLBACK_PREFIX = 'jarvis_vault_fb_';

export interface VaultSettings {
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
  dailyBriefingEnabled?: boolean;
}

export interface JarvisVaultBundle {
  memories?: CerebroMemory[];
  episodes?: ConversationEpisode[];
  skills?: ValidatedSkill[];
  mcpServers?: McpServerConfig[];
  auditLog?: AuditEntry[];
  chatThreads?: ChatThread[];
  permissionPolicy?: PermissionPolicy;
  evolutionProposals?: EvolutionProposal[];
  reminders?: JarvisReminder[];
  settings?: VaultSettings;
  updatedAt?: string;
}

export type VaultKey = keyof Omit<JarvisVaultBundle, 'updatedAt'>;

const ALL_VAULT_KEYS: VaultKey[] = [
  'memories',
  'episodes',
  'skills',
  'mcpServers',
  'auditLog',
  'chatThreads',
  'permissionPolicy',
  'evolutionProposals',
  'reminders',
  'settings',
];

function openVaultDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readLocalFallback<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(`${LS_FALLBACK_PREFIX}${key}`);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeLocalFallback<T>(key: string, value: T): void {
  try {
    localStorage.setItem(`${LS_FALLBACK_PREFIX}${key}`, JSON.stringify(value));
  } catch {
    // ignore quota errors
  }
}

export async function vaultGet<T>(key: VaultKey | string, fallback: T): Promise<T> {
  const db = await openVaultDb();
  if (!db) {
    return readLocalFallback(key, fallback);
  }
  return new Promise<T>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        if (req.result === undefined) {
          resolve(readLocalFallback(key, fallback));
        } else {
          resolve(req.result as T);
        }
      };
      req.onerror = () => resolve(readLocalFallback(key, fallback));
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {
          // noop
        }
      };
    } catch {
      resolve(readLocalFallback(key, fallback));
    }
  });
}

export async function vaultSet<T>(key: VaultKey | string, value: T): Promise<boolean> {
  writeLocalFallback(key, value);
  const db = await openVaultDb();
  if (!db) {
    return false;
  }
  return new Promise<boolean>((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(value, key);
      req.onsuccess = () => resolve(true);
      req.onerror = () => resolve(false);
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {
          // noop
        }
      };
    } catch {
      resolve(false);
    }
  });
}

export async function vaultLoadBundle(): Promise<JarvisVaultBundle> {
  const entries = await Promise.all(
    ALL_VAULT_KEYS.map(async (key) => {
      const val = await vaultGet<unknown>(key, undefined);
      return [key, val] as const;
    })
  );
  const bundle: JarvisVaultBundle = {};
  for (const [key, val] of entries) {
    if (val !== undefined) {
      (bundle as Record<string, unknown>)[key] = val;
    }
  }
  return bundle;
}

export async function vaultSaveBundle(partial: Partial<JarvisVaultBundle>): Promise<void> {
  const tasks: Promise<unknown>[] = [];
  for (const key of ALL_VAULT_KEYS) {
    const val = partial[key];
    if (val !== undefined) {
      tasks.push(vaultSet(key, val));
    }
  }
  if (tasks.length > 0) {
    await Promise.all(tasks);
  }
}

export function mergeById<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
  if (!Array.isArray(incoming) || incoming.length === 0) return existing;
  const map = new Map<string, T>();
  for (const item of existing) {
    if (item && typeof item.id === 'string') {
      map.set(item.id, item);
    }
  }
  for (const item of incoming) {
    if (item && typeof item.id === 'string') {
      map.set(item.id, item);
    }
  }
  return Array.from(map.values());
}
