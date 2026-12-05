import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const MAX_SHARES = 500;
const MAX_PERSISTED_BYTES = 2 * 1024 * 1024;
const MIN_TTL_MS = 5 * 60_000;
const MAX_TTL_MS = 30 * 24 * 60 * 60_000;
const DEFAULT_SESSION_TTL_MS = 60 * 60_000;
const SHARE_ID_RE = /^video_[A-Za-z0-9_-]{16,128}$/;

const clone = (value) => structuredClone(value);
const sha256 = (value) => crypto.createHash('sha256').update(String(value)).digest('hex');

function constantTimeEqual(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || left.length !== right.length) return false;
  return crypto.timingSafeEqual(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'));
}

function validShare(record) {
  return record && SHARE_ID_RE.test(record.id)
    && typeof record.tokenHash === 'string' && /^[a-f0-9]{64}$/i.test(record.tokenHash)
    && typeof record.videoPath === 'string' && record.videoPath.length > 0
    && typeof record.mimeType === 'string' && /^video\/(?:mp4|webm)$/.test(record.mimeType)
    && Number.isFinite(Date.parse(record.createdAt || '')) && Number.isFinite(Date.parse(record.expiresAt || ''));
}

function publicRecord(record) {
  return {
    id: record.id,
    artifactId: record.artifactId,
    assetId: record.assetId,
    title: record.title,
    mimeType: record.mimeType,
    createdAt: record.createdAt,
    expiresAt: record.expiresAt,
    revokedAt: record.revokedAt || null,
    viewCount: Number(record.viewCount || 0),
  };
}

export function parseByteRange(value, size) {
  if (!Number.isInteger(size) || size < 1 || typeof value !== 'string') return null;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value.trim());
  if (!match || (!match[1] && !match[2])) return null;
  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength < 1) return null;
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= size) return null;
    end = Math.min(end, size - 1);
  }
  return { start, end };
}

export class VideoShareManager {
  constructor({ dataDir, now = () => Date.now(), randomBytes = crypto.randomBytes } = {}) {
    if (typeof dataDir !== 'string' || !dataDir.trim()) throw new TypeError('dataDir is required');
    this.directory = path.resolve(dataDir);
    this.file = path.join(this.directory, 'index.json');
    this.now = now;
    this.randomBytes = randomBytes;
    this.shares = new Map();
    this.sessions = new Map();
    this.persistChain = Promise.resolve();
    this.ready = this._load();
  }

  async _load() {
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    try {
      const stat = await fs.stat(this.file);
      if (stat.size > MAX_PERSISTED_BYTES) throw new Error('Video share index exceeds the 2 MiB safety limit');
      const stored = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (stored?.version !== 1 || !Array.isArray(stored.shares)) throw new Error('Unsupported video share index format');
      for (const record of stored.shares.slice(-MAX_SHARES)) {
        if (validShare(record)) this.shares.set(record.id, { ...record, revokedAt: record.revokedAt || null, viewCount: Number(record.viewCount || 0) });
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') throw new Error('Could not load video shares: ' + error.message);
    }
    this._prune();
  }

  async _persist() {
    this.persistChain = this.persistChain.then(async () => {
      const value = { version: 1, savedAt: new Date(this.now()).toISOString(), shares: [...this.shares.values()].slice(-MAX_SHARES) };
      const encoded = JSON.stringify(value);
      if (Buffer.byteLength(encoded, 'utf8') > MAX_PERSISTED_BYTES) throw new Error('Video share index would exceed the 2 MiB safety limit');
      const temporary = this.file + '.' + process.pid + '.' + crypto.randomUUID() + '.tmp';
      await fs.writeFile(temporary, encoded, { mode: 0o600, flag: 'wx' });
      try { await fs.rename(temporary, this.file); }
      catch (error) { await fs.rm(temporary, { force: true }).catch(() => {}); throw error; }
    });
    return this.persistChain;
  }

  _prune() {
    const now = this.now();
    for (const [id, session] of this.sessions) if (session.expiresAt <= now) this.sessions.delete(id);
  }

  _active(record) {
    return Boolean(record && !record.revokedAt && Date.parse(record.expiresAt) > this.now());
  }

  async create({ artifactId, assetId, title, videoPath, mimeType, ttlMs } = {}) {
    await this.ready;
    if (typeof artifactId !== 'string' || !artifactId.trim()) throw new TypeError('artifactId is required');
    if (typeof assetId !== 'string' || !assetId.trim()) throw new TypeError('assetId is required');
    if (typeof title !== 'string' || !title.trim() || title.length > 500) throw new TypeError('title is required and must be at most 500 characters');
    if (typeof videoPath !== 'string' || !path.isAbsolute(videoPath)) throw new TypeError('videoPath must be an absolute path');
    if (!/^video\/(?:mp4|webm)$/.test(String(mimeType))) throw new TypeError('mimeType must be video/mp4 or video/webm');
    if (!Number.isInteger(ttlMs) || ttlMs < MIN_TTL_MS || ttlMs > MAX_TTL_MS) throw new RangeError('ttlMs must be between 5 minutes and 30 days');
    this._prune();
    if (this.shares.size >= MAX_SHARES) throw new Error('Video share limit reached. Revoke an existing share before creating another.');
    const token = this.randomBytes(32).toString('base64url');
    const now = this.now();
    const record = {
      id: 'video_' + this.randomBytes(18).toString('base64url'),
      artifactId: artifactId.trim(), assetId: assetId.trim(), title: title.trim(), videoPath: path.resolve(videoPath), mimeType,
      tokenHash: sha256(token), createdAt: new Date(now).toISOString(), expiresAt: new Date(now + ttlMs).toISOString(), revokedAt: null, viewCount: 0,
    };
    this.shares.set(record.id, record);
    await this._persist();
    return { share: publicRecord(record), token };
  }

  get(id) {
    const record = this.shares.get(String(id || ''));
    return record ? publicRecord(record) : null;
  }

  list({ limit = 50 } = {}) {
    return [...this.shares.values()].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, Math.max(1, Math.min(200, Number(limit) || 50))).map(publicRecord);
  }

  async createSession(id, token, { ttlMs = DEFAULT_SESSION_TTL_MS } = {}) {
    await this.ready;
    this._prune();
    const record = this.shares.get(String(id || ''));
    if (!this._active(record) || !constantTimeEqual(record.tokenHash, sha256(token || ''))) return null;
    const now = this.now();
    const session = this.randomBytes(32).toString('base64url');
    const expiresAt = Math.min(now + Math.max(60_000, Math.min(DEFAULT_SESSION_TTL_MS, ttlMs)), Date.parse(record.expiresAt));
    this.sessions.set(session, { shareId: record.id, expiresAt });
    record.viewCount = Number(record.viewCount || 0) + 1;
    await this._persist();
    return { session, expiresAt, share: publicRecord(record) };
  }

  sessionShare(id, session) {
    this._prune();
    const stored = this.sessions.get(String(session || ''));
    const record = this.shares.get(String(id || ''));
    if (!stored || stored.shareId !== id || !this._active(record)) return null;
    return { ...publicRecord(record), videoPath: record.videoPath };
  }

  async revoke(id) {
    await this.ready;
    const record = this.shares.get(String(id || ''));
    if (!record) throw new Error('Video share not found');
    if (!record.revokedAt) {
      record.revokedAt = new Date(this.now()).toISOString();
      for (const [session, value] of this.sessions) if (value.shareId === record.id) this.sessions.delete(session);
      await this._persist();
    }
    return publicRecord(record);
  }
}
