import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  EvidenceAppendResult,
  EvidenceBackupBundle,
  EvidenceEvent,
  EvidenceEventPayload,
  EvidenceEventStatus,
  EvidenceIntegrityReport,
  EvidenceKeySource,
  EvidencePublicKeyRecord,
  TamperAttemptRecord,
} from '../types/jarvisV3.ts';

const SCHEMA_VERSION = '3.0' as const;
const GENESIS_PREV_HASH = 'GENESIS';
const DEFAULT_STATE_DIR = path.resolve(process.cwd(), '.jarvis-state');
const PRIVATE_KEY_FILENAME = 'evidence_ed25519.key';
const KEYRING_FILENAME = 'evidence_keyring.json';
const EVENTS_FILENAME = 'evidence_events.jsonl';
const TAMPER_FILENAME = 'evidence_tamper_attempts.jsonl';
const MAX_RETURN_EVENTS = 500;
const SENSITIVE_KEY_RX = /(key|token|secret|password|passwd|authorization|cookie|credential|private|pem|bearer|apikey|api_key)/i;

export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  }
  if (typeof value === 'boolean' || typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort();
    const pairs = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`);
    return `{${pairs.join(',')}}`;
  }
  return 'null';
}

function redactStringSecrets(input: string): string {
  return input
    .replace(/-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g, '[REDACTED_PRIVATE_KEY]')
    .replace(/\b(AIza[0-9A-Za-z\-_]{20,})\b/g, '[REDACTED_API_KEY]')
    .replace(/\b(gh[pousr]_[0-9A-Za-z]{20,})\b/g, '[REDACTED_GH_TOKEN]')
    .replace(/\b(sk-[0-9A-Za-z\-_]{16,})\b/g, '[REDACTED_SECRET]')
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[REDACTED_TOKEN]');
}

export function sanitizeEvidenceParams(value: unknown, depth = 0): Record<string, unknown> {
  if (depth > 4 || !value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>).slice(0, 40)) {
    if (SENSITIVE_KEY_RX.test(k)) {
      out[k] = '[REDACTED]';
    } else if (typeof v === 'string') {
      out[k] = redactStringSecrets(v).slice(0, 600);
    } else if (typeof v === 'number' || typeof v === 'boolean' || v === null) {
      out[k] = v;
    } else if (Array.isArray(v)) {
      out[k] = v.slice(0, 20).map((item) =>
        typeof item === 'string'
          ? redactStringSecrets(item).slice(0, 240)
          : typeof item === 'number' || typeof item === 'boolean'
            ? item
            : item && typeof item === 'object'
              ? sanitizeEvidenceParams(item, depth + 1)
              : null
      );
    } else if (typeof v === 'object') {
      out[k] = sanitizeEvidenceParams(v, depth + 1);
    }
  }
  return out;
}

function sha256Hex(data: string | Buffer): string {
  return crypto.createHash('sha256').update(data).digest('hex');
}

function ensureSecureDir(dirPath: string): boolean {
  try {
    if (!fs.existsSync(dirPath)) {
      fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 });
    }
    try {
      fs.chmodSync(dirPath, 0o700);
    } catch {
      // ignore chmod failures on filesystems without POSIX perms
    }
    fs.accessSync(dirPath, fs.constants.R_OK | fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function writeFileAtomicSecure(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  const tmpPath = path.join(dir, `.tmp_${process.pid}_${Date.now()}_${path.basename(filePath)}`);
  fs.writeFileSync(tmpPath, content, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {
    // ignore chmod failures
  }
}

function deriveKeyMeta(privateKey: crypto.KeyObject, source: EvidenceKeySource): {
  privateKey: crypto.KeyObject;
  publicKey: crypto.KeyObject;
  publicKeyPem: string;
  keyId: string;
  fingerprint: string;
  source: EvidenceKeySource;
} {
  const publicKey = crypto.createPublicKey(privateKey);
  const publicKeyDer = publicKey.export({ type: 'spki', format: 'der' });
  const publicKeyPem = String(publicKey.export({ type: 'spki', format: 'pem' }));
  const fingerprint = sha256Hex(publicKeyDer);
  const keyId = `ed25519_${fingerprint.slice(0, 16)}`;
  return { privateKey, publicKey, publicKeyPem, keyId, fingerprint, source };
}

export interface AppendEvidenceInput {
  id?: string;
  ownerId: string;
  taskId: string;
  idempotencyKey?: string;
  source: EvidenceEventPayload['source'];
  toolName: string;
  operation: string;
  params?: Record<string, unknown>;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  status: EvidenceEventStatus;
  resultSummary: string;
  externalRefs?: string[];
  errorMessage?: string;
}

export interface EvidenceEngineOptions {
  stateDir?: string;
  envPrivateKeyPem?: string;
  readEnvFallback?: boolean;
}

export class EvidenceEngine {
  private readonly stateDir: string;
  private readonly keyPath: string;
  private readonly keyringPath: string;
  private readonly eventsPath: string;
  private readonly tamperPath: string;
  private readonly diskReady: boolean;

  private activePrivateKey: crypto.KeyObject;
  private activePublicKeyMeta: EvidencePublicKeyRecord;
  private readonly keyring = new Map<string, EvidencePublicKeyRecord>();
  private readonly events: EvidenceEvent[] = [];
  private readonly eventsById = new Map<string, EvidenceEvent>();
  private readonly eventsByIdempotency = new Map<string, EvidenceEvent>();
  private readonly tamperAttempts: TamperAttemptRecord[] = [];
  private lastIntegrityReport: EvidenceIntegrityReport | null = null;

  constructor(options: EvidenceEngineOptions = {}) {
    this.stateDir = options.stateDir ? path.resolve(options.stateDir) : DEFAULT_STATE_DIR;
    this.keyPath = path.join(this.stateDir, PRIVATE_KEY_FILENAME);
    this.keyringPath = path.join(this.stateDir, KEYRING_FILENAME);
    this.eventsPath = path.join(this.stateDir, EVENTS_FILENAME);
    this.tamperPath = path.join(this.stateDir, TAMPER_FILENAME);
    this.diskReady = ensureSecureDir(this.stateDir);

    this.loadKeyringFromDisk();
    const envPem =
      options.envPrivateKeyPem !== undefined
        ? options.envPrivateKeyPem
        : options.readEnvFallback !== false
          ? process.env.EVIDENCE_SIGNING_PRIVATE_KEY || ''
          : '';
    const loaded = this.loadOrCreateActiveKey(envPem);
    this.activePrivateKey = loaded.privateKey;
    this.activePublicKeyMeta = loaded.record;

    this.loadEventsFromDisk();
    this.loadTamperAttemptsFromDisk();
  }

  private loadKeyringFromDisk(): void {
    if (!this.diskReady || !fs.existsSync(this.keyringPath)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.keyringPath, 'utf8')) as EvidencePublicKeyRecord[];
      if (Array.isArray(raw)) {
        for (const rec of raw) {
          if (rec && rec.keyId && rec.publicKeyPem && rec.algorithm === 'ed25519') {
            this.keyring.set(rec.keyId, { ...rec, active: false });
          }
        }
      }
    } catch {
      // keep empty keyring; active key will be added cleanly
    }
  }

  private saveKeyringToDisk(): void {
    if (!this.diskReady) return;
    try {
      const records = Array.from(this.keyring.values());
      writeFileAtomicSecure(this.keyringPath, JSON.stringify(records, null, 2));
    } catch {
      // non-fatal
    }
  }

  private loadOrCreateActiveKey(envPemRaw: string): {
    privateKey: crypto.KeyObject;
    record: EvidencePublicKeyRecord;
  } {
    let keyObj: crypto.KeyObject | null = null;
    let source: EvidenceKeySource = 'ephemeral';

    const cleanedEnv = envPemRaw.trim().replace(/\\n/g, '\n');
    if (cleanedEnv) {
      try {
        keyObj = crypto.createPrivateKey({ key: cleanedEnv, format: 'pem' });
        source = 'env';
      } catch {
        keyObj = null;
      }
    }

    if (!keyObj && this.diskReady && fs.existsSync(this.keyPath)) {
      try {
        const pemOnDisk = fs.readFileSync(this.keyPath, 'utf8');
        keyObj = crypto.createPrivateKey({ key: pemOnDisk, format: 'pem' });
        source = 'disk_file';
      } catch {
        keyObj = null;
      }
    }

    if (!keyObj) {
      const generated = crypto.generateKeyPairSync('ed25519');
      keyObj = generated.privateKey;
      if (this.diskReady) {
        try {
          const pem = String(keyObj.export({ type: 'pkcs8', format: 'pem' }));
          writeFileAtomicSecure(this.keyPath, pem);
          source = 'disk_file';
        } catch {
          source = 'ephemeral';
        }
      } else {
        source = 'ephemeral';
      }
    }

    const meta = deriveKeyMeta(keyObj, source);
    for (const [k, existing] of this.keyring.entries()) {
      this.keyring.set(k, { ...existing, active: false });
    }
    const prior = this.keyring.get(meta.keyId);
    const record: EvidencePublicKeyRecord = {
      keyId: meta.keyId,
      algorithm: 'ed25519',
      publicKeyPem: meta.publicKeyPem,
      fingerprint: meta.fingerprint,
      source: meta.source,
      createdAt: prior?.createdAt || new Date().toISOString(),
      active: true,
    };
    this.keyring.set(record.keyId, record);
    this.saveKeyringToDisk();
    return { privateKey: keyObj, record };
  }

  private loadEventsFromDisk(): void {
    if (!this.diskReady || !fs.existsSync(this.eventsPath)) return;
    try {
      const lines = fs.readFileSync(this.eventsPath, 'utf8').split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const ev = JSON.parse(trimmed) as EvidenceEvent;
          if (!ev || !ev.id || !ev.eventHash || !ev.signature) continue;
          this.events.push(ev);
          this.eventsById.set(ev.id, ev);
          if (ev.idempotencyKey) {
            this.eventsByIdempotency.set(`${ev.ownerId}::${ev.idempotencyKey}`, ev);
          }
        } catch {
          // Malformed line is preserved on disk and surfaced during integrity check
        }
      }
    } catch {
      // ignore read errors
    }
  }

  private loadTamperAttemptsFromDisk(): void {
    if (!this.diskReady || !fs.existsSync(this.tamperPath)) return;
    try {
      const lines = fs.readFileSync(this.tamperPath, 'utf8').split('\n');
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const rec = JSON.parse(trimmed) as TamperAttemptRecord;
          if (rec && rec.id) {
            this.tamperAttempts.push(rec);
          }
        } catch {
          // ignore corrupted tail line
        }
      }
    } catch {
      // ignore read errors
    }
  }

  private appendLineSecure(filePath: string, obj: unknown): boolean {
    if (!this.diskReady) return false;
    try {
      fs.appendFileSync(filePath, `${JSON.stringify(obj)}\n`, { encoding: 'utf8', mode: 0o600 });
      return true;
    } catch {
      return false;
    }
  }

  public isDiskMirrorReady(): boolean {
    return this.diskReady;
  }

  public getKeyLocationInfo(): {
    source: EvidenceKeySource;
    keyId: string;
    fingerprint: string;
    keyFileExists: boolean;
    keyringCount: number;
    stateDirPathRelative: string;
  } {
    return {
      source: this.activePublicKeyMeta.source,
      keyId: this.activePublicKeyMeta.keyId,
      fingerprint: this.activePublicKeyMeta.fingerprint,
      keyFileExists: this.diskReady && fs.existsSync(this.keyPath),
      keyringCount: this.keyring.size,
      stateDirPathRelative: path.basename(this.stateDir),
    };
  }

  public getPublicKeyring(): {
    activeKeyId: string;
    activeKeySource: EvidenceKeySource;
    activeKeyFingerprint: string;
    keys: EvidencePublicKeyRecord[];
  } {
    return {
      activeKeyId: this.activePublicKeyMeta.keyId,
      activeKeySource: this.activePublicKeyMeta.source,
      activeKeyFingerprint: this.activePublicKeyMeta.fingerprint,
      keys: Array.from(this.keyring.values()),
    };
  }

  public getLastIntegrityReport(): EvidenceIntegrityReport | null {
    return this.lastIntegrityReport;
  }

  private computeEventHash(payload: EvidenceEventPayload): string {
    return sha256Hex(canonicalizeJson(payload));
  }

  private signDigest(digestHex: string): string {
    const sig = crypto.sign(null, Buffer.from(digestHex, 'utf8'), this.activePrivateKey);
    return sig.toString('base64');
  }

  private verifyDigestSignature(digestHex: string, signatureB64: string, keyId: string): {
    status: 'valid' | 'invalid' | 'unknown_key';
  } {
    const keyRec = this.keyring.get(keyId);
    if (!keyRec) return { status: 'unknown_key' };
    try {
      const pubKey = crypto.createPublicKey({ key: keyRec.publicKeyPem, format: 'pem' });
      const ok = crypto.verify(
        null,
        Buffer.from(digestHex, 'utf8'),
        pubKey,
        Buffer.from(signatureB64, 'base64')
      );
      return { status: ok ? 'valid' : 'invalid' };
    } catch {
      return { status: 'invalid' };
    }
  }

  private buildCanonicalPayloadFromEvent(ev: EvidenceEvent): EvidenceEventPayload {
    return {
      id: ev.id,
      schemaVersion: ev.schemaVersion,
      seq: ev.seq,
      ownerId: ev.ownerId,
      taskId: ev.taskId,
      ...(ev.idempotencyKey ? { idempotencyKey: ev.idempotencyKey } : {}),
      source: ev.source,
      toolName: ev.toolName,
      operation: ev.operation,
      paramsSanitized: ev.paramsSanitized,
      startedAt: ev.startedAt,
      completedAt: ev.completedAt,
      durationMs: ev.durationMs,
      status: ev.status,
      resultSummary: ev.resultSummary,
      externalRefs: ev.externalRefs,
      ...(ev.errorMessage !== undefined ? { errorMessage: ev.errorMessage } : {}),
      prevHash: ev.prevHash,
      keyId: ev.keyId,
    };
  }

  public recordTamperAttempt(input: {
    ownerId: string;
    targetEventId: string;
    attemptType: TamperAttemptRecord['attemptType'];
    reason: string;
    details?: string;
  }): TamperAttemptRecord {
    const id = `tmp_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const timestamp = new Date().toISOString();
    const base = {
      id,
      schemaVersion: SCHEMA_VERSION,
      timestamp,
      ownerId: String(input.ownerId || '__system__').slice(0, 128),
      targetEventId: String(input.targetEventId || 'unknown').slice(0, 128),
      attemptType: input.attemptType,
      reason: redactStringSecrets(String(input.reason || 'Tentativa de adulteração bloqueada')).slice(0, 400),
      detailsSanitized: redactStringSecrets(String(input.details || '')).slice(0, 800),
      keyId: this.activePublicKeyMeta.keyId,
    };
    const digest = sha256Hex(canonicalizeJson(base));
    const rec: TamperAttemptRecord = {
      ...base,
      signature: this.signDigest(digest),
    };
    this.tamperAttempts.push(rec);
    this.appendLineSecure(this.tamperPath, rec);
    return rec;
  }

  public appendEvent(input: AppendEvidenceInput): EvidenceAppendResult {
    const ownerId = String(input.ownerId || '__system__').trim().slice(0, 128) || '__system__';
    const taskId = String(input.taskId || 'task_default').trim().slice(0, 128) || 'task_default';
    const sanitizedId = input.id ? String(input.id).replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 128) : '';
    const id = sanitizedId || `ev_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const idempotencyKey = input.idempotencyKey
      ? String(input.idempotencyKey).trim().slice(0, 160)
      : undefined;
    const paramsSanitized = sanitizeEvidenceParams(input.params || {});
    const toolName = String(input.toolName || 'unknown_tool').trim().slice(0, 120);
    const operation = String(input.operation || 'operation').trim().slice(0, 160);
    const resultSummary = redactStringSecrets(String(input.resultSummary || '')).slice(0, 1200);
    const externalRefs = Array.isArray(input.externalRefs)
      ? input.externalRefs
          .filter((r): r is string => typeof r === 'string' && /^https?:\/\//i.test(r.trim()))
          .map((r) => r.trim().slice(0, 400))
          .slice(0, 20)
      : [];
    const errorMessage = input.errorMessage
      ? redactStringSecrets(String(input.errorMessage)).slice(0, 600)
      : undefined;

    // Duplicate & idempotency checks (never silently overwrite!)
    const existingById = this.eventsById.get(id);
    if (existingById) {
      const sameOwner = existingById.ownerId === ownerId;
      const sameContent =
        sameOwner &&
        existingById.toolName === toolName &&
        existingById.operation === operation &&
        existingById.status === input.status &&
        existingById.resultSummary === resultSummary &&
        canonicalizeJson(existingById.paramsSanitized) === canonicalizeJson(paramsSanitized);
      if (sameContent) {
        return { event: existingById, duplicate: true };
      }
      this.recordTamperAttempt({
        ownerId,
        targetEventId: id,
        attemptType: 'duplicate_payload_mismatch',
        reason: 'Evento duplicado recebido com conteúdo divergente do registro original.',
        details: `existingOwner=${existingById.ownerId}, incomingOwner=${ownerId}, tool=${toolName}`,
      });
      throw new Error(`Conflito de integridade: evento '${id}' já existe com payload diferente.`);
    }

    if (idempotencyKey) {
      const existingByKey = this.eventsByIdempotency.get(`${ownerId}::${idempotencyKey}`);
      if (existingByKey) {
        return { event: existingByKey, duplicate: true };
      }
    }

    const lastEvent = this.events[this.events.length - 1];
    const seq = lastEvent ? lastEvent.seq + 1 : 1;
    const prevHash = lastEvent ? lastEvent.eventHash : GENESIS_PREV_HASH;
    const nowIso = new Date().toISOString();
    const startedAt = input.startedAt || nowIso;
    const completedAt = input.completedAt || nowIso;
    const durationMs = Math.max(
      0,
      Math.round(
        typeof input.durationMs === 'number'
          ? input.durationMs
          : Math.max(0, Date.parse(completedAt) - Date.parse(startedAt))
      )
    );

    const payload: EvidenceEventPayload = {
      id,
      schemaVersion: SCHEMA_VERSION,
      seq,
      ownerId,
      taskId,
      ...(idempotencyKey ? { idempotencyKey } : {}),
      source: input.source,
      toolName,
      operation,
      paramsSanitized,
      startedAt,
      completedAt,
      durationMs,
      status: input.status,
      resultSummary,
      externalRefs,
      ...(errorMessage !== undefined ? { errorMessage } : {}),
      prevHash,
      keyId: this.activePublicKeyMeta.keyId,
    };

    const eventHash = this.computeEventHash(payload);
    const signature = this.signDigest(eventHash);
    const event: EvidenceEvent = {
      ...payload,
      eventHash,
      signature,
      syncStatus: 'pending_sync',
      createdAt: nowIso,
    };

    this.events.push(event);
    this.eventsById.set(event.id, event);
    if (event.idempotencyKey) {
      this.eventsByIdempotency.set(`${event.ownerId}::${event.idempotencyKey}`, event);
    }
    this.appendLineSecure(this.eventsPath, event);
    return { event, duplicate: false };
  }

  public attemptForbiddenMutation(params: {
    eventId: string;
    ownerId: string;
    action: 'update' | 'delete';
    reason?: string;
  }): { ok: false; blocked: true; tamperRecord: TamperAttemptRecord; message: string } {
    const tamperRecord = this.recordTamperAttempt({
      ownerId: params.ownerId,
      targetEventId: params.eventId,
      attemptType: params.action === 'delete' ? 'forbidden_delete' : 'forbidden_update',
      reason: params.reason || `Tentativa bloqueada de ${params.action === 'delete' ? 'excluir' : 'alterar'} evento append-only.`,
    });
    return {
      ok: false,
      blocked: true,
      tamperRecord,
      message: 'Eventos do Evidence Engine são append-only e não podem ser alterados ou excluídos. Tentativa registrada.',
    };
  }

  public listEvents(params: { ownerId?: string; taskId?: string; limit?: number } = {}): EvidenceEvent[] {
    const safeLimit = Math.max(1, Math.min(MAX_RETURN_EVENTS, Math.round(params.limit ?? 100)));
    const filtered = this.events.filter((ev) => {
      if (params.ownerId && ev.ownerId !== params.ownerId) return false;
      if (params.taskId && ev.taskId !== params.taskId) return false;
      return true;
    });
    return filtered.slice(-safeLimit).reverse();
  }

  public listTamperAttempts(params: { ownerId?: string; limit?: number } = {}): TamperAttemptRecord[] {
    const safeLimit = Math.max(1, Math.min(200, Math.round(params.limit ?? 50)));
    const filtered = params.ownerId
      ? this.tamperAttempts.filter((t) => t.ownerId === params.ownerId || t.ownerId === '__system__')
      : this.tamperAttempts;
    return filtered.slice(-safeLimit).reverse();
  }

  public verifyIntegrity(params: {
    eventsOverride?: EvidenceEvent[];
    recordTamperOnFailure?: boolean;
    ownerId?: string;
  } = {}): EvidenceIntegrityReport {
    const list = params.eventsOverride
      ? [...params.eventsOverride].sort((a, b) => a.seq - b.seq)
      : [...this.events];

    let validSignatures = 0;
    let validChainLinks = 0;
    const brokenLinks: EvidenceIntegrityReport['brokenLinks'] = [];
    const invalidHashEvents: string[] = [];
    const invalidSignatures: string[] = [];
    const unknownKeys: EvidenceIntegrityReport['unknownKeys'] = [];

    for (let i = 0; i < list.length; i++) {
      const ev = list[i];
      const expectedPrevHash = i === 0 ? GENESIS_PREV_HASH : list[i - 1].eventHash;
      if (ev.prevHash === expectedPrevHash) {
        validChainLinks++;
      } else {
        brokenLinks.push({
          eventId: ev.id,
          seq: ev.seq,
          expectedPrevHash,
          actualPrevHash: ev.prevHash,
        });
        if (params.recordTamperOnFailure) {
          this.recordTamperAttempt({
            ownerId: params.ownerId || ev.ownerId,
            targetEventId: ev.id,
            attemptType: 'hash_chain_break',
            reason: `Quebra de cadeia SHA-256 no seq=${ev.seq}.`,
            details: `expectedPrev=${expectedPrevHash.slice(0, 16)}, actualPrev=${String(ev.prevHash).slice(0, 16)}`,
          });
        }
      }

      const recomputedHash = this.computeEventHash(this.buildCanonicalPayloadFromEvent(ev));
      if (recomputedHash !== ev.eventHash) {
        invalidHashEvents.push(ev.id);
        if (params.recordTamperOnFailure) {
          this.recordTamperAttempt({
            ownerId: params.ownerId || ev.ownerId,
            targetEventId: ev.id,
            attemptType: 'hash_chain_break',
            reason: 'Hash SHA-256 recalculado diverge do hash armazenado.',
            details: `stored=${String(ev.eventHash).slice(0, 16)}, recomputed=${recomputedHash.slice(0, 16)}`,
          });
        }
      }

      const sigCheck = this.verifyDigestSignature(ev.eventHash, ev.signature, ev.keyId);
      if (sigCheck.status === 'valid' && recomputedHash === ev.eventHash) {
        validSignatures++;
      } else if (sigCheck.status === 'unknown_key') {
        unknownKeys.push({ eventId: ev.id, keyId: ev.keyId });
        if (params.recordTamperOnFailure) {
          this.recordTamperAttempt({
            ownerId: params.ownerId || ev.ownerId,
            targetEventId: ev.id,
            attemptType: 'unknown_key',
            reason: `Chave pública '${ev.keyId}' não encontrada no keyring.`,
          });
        }
      } else {
        invalidSignatures.push(ev.id);
        if (params.recordTamperOnFailure) {
          this.recordTamperAttempt({
            ownerId: params.ownerId || ev.ownerId,
            targetEventId: ev.id,
            attemptType: 'invalid_signature',
            reason: 'Assinatura Ed25519 inválida para o digest do evento.',
          });
        }
      }
    }

    const ok =
      brokenLinks.length === 0 &&
      invalidHashEvents.length === 0 &&
      invalidSignatures.length === 0 &&
      unknownKeys.length === 0;

    const report: EvidenceIntegrityReport = {
      checkedAt: new Date().toISOString(),
      ok,
      totalEvents: list.length,
      validSignatures,
      validChainLinks,
      brokenLinks,
      invalidHashEvents,
      invalidSignatures,
      unknownKeys,
      tamperAttemptsCount: this.tamperAttempts.length,
      activeKeyId: this.activePublicKeyMeta.keyId,
      activeKeySource: this.activePublicKeyMeta.source,
      activeKeyFingerprint: this.activePublicKeyMeta.fingerprint,
      keyringCount: this.keyring.size,
    };

    if (!params.eventsOverride) {
      this.lastIntegrityReport = report;
    }
    return report;
  }

  public exportBackup(ownerId?: string): EvidenceBackupBundle {
    const events = ownerId ? this.events.filter((e) => e.ownerId === ownerId) : [...this.events];
    const tamperAttempts = ownerId
      ? this.tamperAttempts.filter((t) => t.ownerId === ownerId || t.ownerId === '__system__')
      : [...this.tamperAttempts];
    const base = {
      schemaVersion: SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
      ownerId: ownerId || '__all__',
      activeKeyId: this.activePublicKeyMeta.keyId,
      activeKeyFingerprint: this.activePublicKeyMeta.fingerprint,
      publicKeyring: Array.from(this.keyring.values()),
      events,
      tamperAttempts,
    };
    const bundleSha256 = sha256Hex(canonicalizeJson(base));
    const bundleSignature = this.signDigest(bundleSha256);
    return {
      ...base,
      bundleSha256,
      bundleSignature,
    };
  }

  public verifyBackupBundle(bundle: EvidenceBackupBundle): {
    ok: boolean;
    bundleSignatureValid: boolean;
    bundleHashValid: boolean;
    eventsReport: EvidenceIntegrityReport;
  } {
    const base = {
      schemaVersion: bundle.schemaVersion,
      exportedAt: bundle.exportedAt,
      ownerId: bundle.ownerId,
      activeKeyId: bundle.activeKeyId,
      activeKeyFingerprint: bundle.activeKeyFingerprint,
      publicKeyring: bundle.publicKeyring,
      events: bundle.events,
      tamperAttempts: bundle.tamperAttempts,
    };
    const recomputed = sha256Hex(canonicalizeJson(base));
    const bundleHashValid = recomputed === bundle.bundleSha256;
    const bundleSigCheck = this.verifyDigestSignature(
      bundle.bundleSha256,
      bundle.bundleSignature,
      bundle.activeKeyId
    );
    const eventsReport = this.verifyIntegrity({
      eventsOverride: Array.isArray(bundle.events) ? bundle.events : [],
      recordTamperOnFailure: false,
    });
    return {
      ok: bundleHashValid && bundleSigCheck.status === 'valid' && eventsReport.ok,
      bundleSignatureValid: bundleSigCheck.status === 'valid',
      bundleHashValid,
      eventsReport,
    };
  }

  public recoverEventsFromDisk(): number {
    if (!this.diskReady || !fs.existsSync(this.eventsPath)) return 0;
    const priorIds = new Set(this.events.map((e) => e.id));
    let recovered = 0;
    const lines = fs.readFileSync(this.eventsPath, 'utf8').split('\n');
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const ev = JSON.parse(trimmed) as EvidenceEvent;
        if (!ev?.id || priorIds.has(ev.id)) continue;
        this.events.push(ev);
        this.eventsById.set(ev.id, ev);
        if (ev.idempotencyKey) {
          this.eventsByIdempotency.set(`${ev.ownerId}::${ev.idempotencyKey}`, ev);
        }
        priorIds.add(ev.id);
        recovered++;
      } catch {
        // skip broken line
      }
    }
    this.events.sort((a, b) => a.seq - b.seq);
    return recovered;
  }
}

export const evidenceEngine = new EvidenceEngine();

let integrityTimer: ReturnType<typeof setInterval> | null = null;

export function startEvidenceIntegrityTimer(intervalMs = 15 * 60 * 1000): void {
  if (integrityTimer) return;
  integrityTimer = setInterval(() => {
    try {
      evidenceEngine.verifyIntegrity({ recordTamperOnFailure: true });
    } catch {
      // keep server alive
    }
  }, Math.max(60_000, intervalMs));
  if (typeof integrityTimer.unref === 'function') {
    integrityTimer.unref();
  }
}
