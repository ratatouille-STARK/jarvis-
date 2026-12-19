import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { mergeById, vaultGet, vaultSet } from './localVault';
import type {
  EvidenceBackupBundle,
  EvidenceEvent,
  EvidenceEventStatus,
  EvidenceIntegrityReport,
  EvidencePublicKeyRecord,
  EvidenceSyncStatusSummary,
  TamperAttemptRecord,
} from '../types/jarvisV3';

const VAULT_EVENTS_KEY = 'v3_evidence_events';
const VAULT_PENDING_KEY = 'v3_evidence_pending_sync';
const VAULT_TAMPER_KEY = 'v3_evidence_tamper_logs';
const VAULT_KEYRING_KEY = 'v3_evidence_public_keyring';
const VAULT_SYNC_META_KEY = 'v3_evidence_sync_meta';

function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const token = await auth.currentUser?.getIdToken();
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  } catch {
    // fallback to unauthenticated local scope
  }
  return headers;
}

function safeParseParams(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

export function getEvidenceAuthorityModel(): EvidenceSyncStatusSummary['authorityModel'] {
  return {
    cryptographicOrigin: 'Backend server (Ed25519 + SHA-256 encadeado)',
    primaryCloudStore: 'Firestore (coleção imutável append-only por usuário)',
    browserLocalMirror: 'IndexedDB / armazenamento local (fila offline + redundância)',
    serverDiskMirror: 'Journal append-only local do servidor (.jarvis-state/)',
  };
}

export async function saveEvidenceEventToFirestore(uid: string, event: EvidenceEvent): Promise<'synced' | 'conflict' | 'skipped'> {
  const path = `users/${uid}/v3EvidenceEvents/${event.id}`;
  const ref = doc(db, 'users', uid, 'v3EvidenceEvents', event.id);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const existingData = snap.data();
      if (existingData.eventHash === event.eventHash) {
        return 'synced';
      }
      return 'conflict';
    }
    const payload: Record<string, unknown> = {
      ownerId: uid,
      schemaVersion: '3.0',
      seq: Math.max(1, Math.round(event.seq)),
      taskId: event.taskId.slice(0, 128),
      source: event.source,
      toolName: event.toolName.slice(0, 120),
      operation: event.operation.slice(0, 160),
      paramsSanitizedJson: JSON.stringify(event.paramsSanitized || {}).slice(0, 4000),
      startedAt: event.startedAt.slice(0, 64),
      completedAt: event.completedAt.slice(0, 64),
      durationMs: Math.max(0, Math.min(86400000, Math.round(event.durationMs))),
      status: event.status,
      resultSummary: event.resultSummary.slice(0, 1200),
      externalRefs: (event.externalRefs || []).slice(0, 20).map((r) => r.slice(0, 400)),
      prevHash: event.prevHash.slice(0, 128),
      eventHash: event.eventHash.slice(0, 64),
      keyId: event.keyId.slice(0, 64),
      signature: event.signature.slice(0, 256),
      createdAt: serverTimestamp(),
    };
    if (event.idempotencyKey) {
      payload.idempotencyKey = event.idempotencyKey.slice(0, 160);
    }
    if (event.errorMessage) {
      payload.errorMessage = event.errorMessage.slice(0, 600);
    }
    await setDoc(ref, payload);
    return 'synced';
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function saveTamperLogToFirestore(uid: string, rec: TamperAttemptRecord): Promise<void> {
  const path = `users/${uid}/v3EvidenceTamperLogs/${rec.id}`;
  const ref = doc(db, 'users', uid, 'v3EvidenceTamperLogs', rec.id);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) return;
    await setDoc(ref, {
      ownerId: uid,
      schemaVersion: '3.0',
      timestamp: rec.timestamp.slice(0, 64),
      targetEventId: rec.targetEventId.slice(0, 128),
      attemptType: rec.attemptType,
      reason: rec.reason.slice(0, 400),
      detailsSanitized: (rec.detailsSanitized || '').slice(0, 800),
      keyId: rec.keyId.slice(0, 64),
      signature: rec.signature.slice(0, 256),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function loadFirestoreEvidenceEvents(uid: string, maxItems = 200): Promise<EvidenceEvent[]> {
  const path = `users/${uid}/v3EvidenceEvents`;
  try {
    const q = query(
      collection(db, 'users', uid, 'v3EvidenceEvents'),
      orderBy('seq', 'desc'),
      limit(Math.max(1, Math.min(300, maxItems)))
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        schemaVersion: '3.0',
        seq: Number(data.seq || 1),
        ownerId: String(data.ownerId || uid),
        taskId: String(data.taskId || 'task_default'),
        idempotencyKey: typeof data.idempotencyKey === 'string' ? data.idempotencyKey : undefined,
        source: (data.source as EvidenceEvent['source']) || 'backend',
        toolName: String(data.toolName || 'tool'),
        operation: String(data.operation || 'op'),
        paramsSanitized: safeParseParams(data.paramsSanitizedJson),
        startedAt: String(data.startedAt || toIsoString(data.createdAt)),
        completedAt: String(data.completedAt || toIsoString(data.createdAt)),
        durationMs: Number(data.durationMs || 0),
        status: (data.status as EvidenceEventStatus) || 'SUCCESS',
        resultSummary: String(data.resultSummary || ''),
        externalRefs: Array.isArray(data.externalRefs) ? (data.externalRefs as string[]) : [],
        errorMessage: typeof data.errorMessage === 'string' ? data.errorMessage : undefined,
        prevHash: String(data.prevHash || 'GENESIS'),
        eventHash: String(data.eventHash || ''),
        keyId: String(data.keyId || ''),
        signature: String(data.signature || ''),
        syncStatus: 'synced',
        createdAt: toIsoString(data.createdAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function recordSignedEvidenceAndSync(input: {
  uid?: string;
  taskId: string;
  idempotencyKey?: string;
  source: EvidenceEvent['source'];
  toolName: string;
  operation: string;
  params?: Record<string, unknown>;
  status: EvidenceEventStatus;
  resultSummary: string;
  externalRefs?: string[];
  errorMessage?: string;
  durationMs?: number;
  simulateFirestoreOffline?: boolean;
}): Promise<{ event: EvidenceEvent; duplicate: boolean; syncStatus: EvidenceEvent['syncStatus'] }> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/jarvis/v3/evidence/events', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      taskId: input.taskId,
      idempotencyKey: input.idempotencyKey,
      source: input.source,
      toolName: input.toolName,
      operation: input.operation,
      params: input.params,
      status: input.status,
      resultSummary: input.resultSummary,
      externalRefs: input.externalRefs,
      errorMessage: input.errorMessage,
      durationMs: input.durationMs,
    }),
  });
  const data = (await res.json()) as { ok?: boolean; event?: EvidenceEvent; duplicate?: boolean; error?: string };
  if (!res.ok || !data.ok || !data.event) {
    throw new Error(data.error || 'Falha ao assinar evento no Evidence Engine.');
  }

  const event = data.event;
  let syncStatus: EvidenceEvent['syncStatus'] = 'pending_sync';

  if (input.uid && !input.simulateFirestoreOffline && auth.currentUser?.uid === input.uid) {
    try {
      const result = await saveEvidenceEventToFirestore(input.uid, event);
      syncStatus = result === 'conflict' ? 'conflict' : 'synced';
    } catch {
      syncStatus = 'pending_sync';
    }
  }

  const storedEvent: EvidenceEvent = { ...event, syncStatus };
  const localEvents = await vaultGet<EvidenceEvent[]>(VAULT_EVENTS_KEY, []);
  await vaultSet(VAULT_EVENTS_KEY, mergeById(localEvents, [storedEvent]).slice(-500));

  if (syncStatus === 'pending_sync' || syncStatus === 'conflict') {
    const pending = await vaultGet<EvidenceEvent[]>(VAULT_PENDING_KEY, []);
    await vaultSet(VAULT_PENDING_KEY, mergeById(pending, [storedEvent]).slice(-500));
  }

  return { event: storedEvent, duplicate: Boolean(data.duplicate), syncStatus };
}

export async function syncPendingEvidenceToFirestore(uid: string): Promise<{
  syncedCount: number;
  remainingPending: number;
  conflictCount: number;
  error?: string;
}> {
  const pending = await vaultGet<EvidenceEvent[]>(VAULT_PENDING_KEY, []);
  if (pending.length === 0) {
    return { syncedCount: 0, remainingPending: 0, conflictCount: 0 };
  }
  if (!auth.currentUser || auth.currentUser.uid !== uid) {
    return {
      syncedCount: 0,
      remainingPending: pending.length,
      conflictCount: pending.filter((e) => e.syncStatus === 'conflict').length,
      error: 'Usuário não autenticado para sincronização com Firestore.',
    };
  }

  let syncedCount = 0;
  let conflictCount = 0;
  const stillPending: EvidenceEvent[] = [];

  for (const ev of pending) {
    try {
      const outcome = await saveEvidenceEventToFirestore(uid, { ...ev, ownerId: uid });
      if (outcome === 'conflict') {
        conflictCount++;
        stillPending.push({ ...ev, syncStatus: 'conflict' });
      } else {
        syncedCount++;
      }
    } catch {
      stillPending.push(ev);
    }
  }

  await vaultSet(VAULT_PENDING_KEY, stillPending);
  const allLocal = await vaultGet<EvidenceEvent[]>(VAULT_EVENTS_KEY, []);
  const pendingIds = new Set(stillPending.map((e) => e.id));
  const updatedLocal = allLocal.map((ev) =>
    pendingIds.has(ev.id)
      ? { ...ev, syncStatus: stillPending.find((p) => p.id === ev.id)?.syncStatus || 'pending_sync' }
      : { ...ev, syncStatus: 'synced' as const }
  );
  await vaultSet(VAULT_EVENTS_KEY, updatedLocal);
  await vaultSet(VAULT_SYNC_META_KEY, { lastSyncedAt: new Date().toISOString() });

  return { syncedCount, remainingPending: stillPending.length, conflictCount };
}

export async function loadHybridEvidenceState(uid?: string): Promise<{
  events: EvidenceEvent[];
  tamperAttempts: TamperAttemptRecord[];
  publicKeyring: EvidencePublicKeyRecord[];
  syncSummary: EvidenceSyncStatusSummary;
}> {
  const localEvents = await vaultGet<EvidenceEvent[]>(VAULT_EVENTS_KEY, []);
  const pendingLocal = await vaultGet<EvidenceEvent[]>(VAULT_PENDING_KEY, []);
  const localTamper = await vaultGet<TamperAttemptRecord[]>(VAULT_TAMPER_KEY, []);
  const localKeys = await vaultGet<EvidencePublicKeyRecord[]>(VAULT_KEYRING_KEY, []);
  const syncMeta = await vaultGet<{ lastSyncedAt?: string }>(VAULT_SYNC_META_KEY, {});

  let serverEvents: EvidenceEvent[] = [];
  let serverTamper: TamperAttemptRecord[] = [];
  let serverKeys: EvidencePublicKeyRecord[] = localKeys;
  let serverReady = false;

  try {
    const headers = await buildAuthHeaders();
    const [evRes, keyRes, tmpRes] = await Promise.all([
      fetch('/api/jarvis/v3/evidence/events?limit=200', { headers }),
      fetch('/api/jarvis/v3/evidence/keys', { headers }),
      fetch('/api/jarvis/v3/evidence/tamper-attempts?limit=100', { headers }),
    ]);
    if (evRes.ok) {
      const evData = (await evRes.json()) as { events?: EvidenceEvent[]; serverDiskReady?: boolean };
      serverEvents = Array.isArray(evData.events) ? evData.events : [];
      serverReady = Boolean(evData.serverDiskReady);
    }
    if (keyRes.ok) {
      const keyData = (await keyRes.json()) as { keys?: EvidencePublicKeyRecord[] };
      if (Array.isArray(keyData.keys)) {
        serverKeys = keyData.keys;
        await vaultSet(VAULT_KEYRING_KEY, serverKeys);
      }
    }
    if (tmpRes.ok) {
      const tmpData = (await tmpRes.json()) as { records?: TamperAttemptRecord[] };
      serverTamper = Array.isArray(tmpData.records) ? tmpData.records : [];
    }
  } catch {
    // offline server fallback uses local mirror
  }

  let firestoreEvents: EvidenceEvent[] = [];
  let firestoreAvailable = false;
  if (uid && auth.currentUser?.uid === uid) {
    try {
      firestoreEvents = await loadFirestoreEvidenceEvents(uid, 200);
      firestoreAvailable = true;
    } catch {
      firestoreAvailable = false;
    }
  }

  const byId = new Map<string, EvidenceEvent>();
  let conflictCount = 0;

  for (const ev of [...firestoreEvents, ...serverEvents, ...localEvents]) {
    if (!ev?.id) continue;
    const prev = byId.get(ev.id);
    if (!prev) {
      byId.set(ev.id, ev);
    } else if (prev.eventHash && ev.eventHash && prev.eventHash !== ev.eventHash) {
      conflictCount++;
      byId.set(ev.id, { ...prev, syncStatus: 'conflict' });
    }
  }

  const pendingIds = new Set(pendingLocal.map((e) => e.id));
  const mergedEvents = Array.from(byId.values())
    .map((e) => (e.syncStatus === 'conflict' ? e : pendingIds.has(e.id) ? { ...e, syncStatus: 'pending_sync' as const } : e))
    .sort((a, b) => b.seq - a.seq);

  await vaultSet(VAULT_EVENTS_KEY, mergedEvents.slice(0, 500));

  const mergedTamper = mergeById(localTamper, serverTamper).sort(
    (a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp)
  );
  await vaultSet(VAULT_TAMPER_KEY, mergedTamper.slice(0, 200));

  return {
    events: mergedEvents,
    tamperAttempts: mergedTamper,
    publicKeyring: serverKeys,
    syncSummary: {
      firestoreAvailable,
      localMirrorReady: true,
      serverJournalReady: serverReady,
      pendingSyncCount: pendingLocal.length,
      conflictCount,
      lastSyncedAt: syncMeta.lastSyncedAt,
      authorityModel: getEvidenceAuthorityModel(),
    },
  };
}

export async function verifyEvidenceChainRemote(): Promise<EvidenceIntegrityReport> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/jarvis/v3/evidence/verify', {
    method: 'POST',
    headers,
    body: JSON.stringify({}),
  });
  const data = (await res.json()) as { ok?: boolean; report?: EvidenceIntegrityReport; error?: string };
  if (!res.ok || !data.report) {
    throw new Error(data.error || 'Falha ao verificar integridade criptográfica.');
  }
  return data.report;
}

export async function exportEvidenceBackupRemote(): Promise<EvidenceBackupBundle> {
  const headers = await buildAuthHeaders();
  const res = await fetch('/api/jarvis/v3/evidence/export', { headers });
  const data = (await res.json()) as { ok?: boolean; bundle?: EvidenceBackupBundle; error?: string };
  if (!res.ok || !data.bundle) {
    throw new Error(data.error || 'Falha ao exportar backup do Evidence Engine.');
  }
  return data.bundle;
}
