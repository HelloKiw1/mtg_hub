import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { chmodSync, mkdirSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { ACCOUNT_ENDPOINT } from '../src/services/account.ts'
import type { AccountState, AccountUser, CollectionItem } from '../src/services/account.ts'
import { AccountHttpError } from './accountErrors.ts'
import { DeckStore } from './decks.ts'

const fail = (status: number, message: string): never => { throw new AccountHttpError(status, message) }
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const SESSION_AGE = 30 * 86400_000
const IDLE_AGE = 7 * 86400_000
const publicUser = (row: Record<string, unknown>): AccountUser => ({ id: String(row.id), username: String(row.username) })
function username(value: unknown) {
  if (typeof value !== 'string') return fail(400, 'Informe seu usuário.')
  const normalized = value.trim().toLowerCase()
  if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(normalized)) return fail(400, 'Use de 3 a 32 letras sem acentos, números, ponto, hífen ou sublinhado no usuário.')
  return normalized
}
function password(value: unknown) {
  if (typeof value !== 'string' || [...value].length < 12 || [...value].length > 128) return fail(400, 'A senha deve ter de 12 a 128 caracteres.')
  return value
}
// OWASP scrypt profile with 32 MiB RAM, suitable for the ARM phone server.
// Only one password derivation runs at a time; excess work gets a retry response.
let hashing = false
async function hashPassword(value: string, salt: string): Promise<Buffer> {
  if (hashing) return fail(429, 'Há um login em andamento. Aguarde alguns segundos e tente novamente.')
  hashing = true
  try {
    return await new Promise<Buffer>((done, reject) => scrypt(value, salt, 64,
      { N: 32768, r: 8, p: 3, maxmem: 48 * 1024 * 1024 },
      (error, key) => error ? reject(error) : done(key)))
  } finally { hashing = false }
}

export class AccountStore {
  readonly db: DatabaseSync
  readonly decks: DeckStore
  constructor(root: string, private now = () => Date.now()) {
    const directory = resolve(root, '.private')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    chmodSync(directory, 0o700)
    const file = resolve(directory, 'accounts.sqlite')
    this.db = new DatabaseSync(file)
    chmodSync(file, 0o600)
    this.db.exec(`PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL, created_at INTEGER NOT NULL, collection_version INTEGER NOT NULL DEFAULT 0
      ) STRICT;
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL, last_seen INTEGER NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
      CREATE TABLE IF NOT EXISTS collection_items (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, card_id TEXT NOT NULL,
        card_name TEXT NOT NULL, oracle_id TEXT, quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 999999),
        PRIMARY KEY(user_id,card_id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS auth_limits (key TEXT PRIMARY KEY, count INTEGER NOT NULL, until_at INTEGER NOT NULL) STRICT;
      `)
    try { this.decks = new DeckStore(this.db, this.now) }
    catch (error) { this.db.close(); throw error }
  }
  close() { this.db.close() }
  private limit(key: string, maximum: number, duration: number) {
    const now = this.now()
    this.db.prepare('DELETE FROM auth_limits WHERE until_at <= ?').run(now)
    const hashed = digest(key)
    this.db.prepare(`INSERT INTO auth_limits VALUES (?,1,?) ON CONFLICT(key) DO UPDATE SET count=count+1`).run(hashed, now + duration)
    const row = this.db.prepare('SELECT count FROM auth_limits WHERE key=?').get(hashed)!
    if (Number(row.count) > maximum) fail(429, 'Muitas tentativas. Aguarde alguns minutos antes de tentar novamente.')
  }
  session(token: string): AccountUser | null {
    const now = this.now()
    this.db.prepare('DELETE FROM sessions WHERE expires_at<=? OR last_seen<=?').run(now, now - IDLE_AGE)
    if (!/^[a-f0-9]{64}$/.test(token)) return null
    const row = this.db.prepare(`SELECT u.id,u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`).get(digest(token))
    if (!row) return null
    this.db.prepare('UPDATE sessions SET last_seen=? WHERE token_hash=?').run(now, digest(token))
    return publicUser(row)
  }
  private issue(user: AccountUser, previous: string) {
    this.logout(previous)
    const token = randomBytes(32).toString('hex')
    const now = this.now()
    this.db.prepare('INSERT INTO sessions VALUES (?,?,?,?)').run(digest(token), user.id, now + SESSION_AGE, now)
    this.db.prepare(`DELETE FROM sessions WHERE user_id=? AND token_hash NOT IN
      (SELECT token_hash FROM sessions WHERE user_id=? ORDER BY last_seen DESC, rowid DESC LIMIT 10)`).run(user.id, user.id)
    return { token, state: this.state(user) }
  }
  async authenticate(action: 'register' | 'login', payload: Record<string, unknown>, client: string, previous = '') {
    const name = username(payload.username), secret = password(payload.password)
    this.limit('account:' + name, 12, 15 * 60000)
    this.limit('client:' + client, 40, 15 * 60000)
    if (action === 'register') this.limit('register:' + client, 5, 3600000)
    const existing = this.db.prepare('SELECT * FROM users WHERE username=?').get(name)
    const salt = action === 'login' && existing ? String(existing.password_salt) : randomBytes(16).toString('hex')
    const key = await hashPassword(secret, salt)
    if (action === 'login') {
      if (!existing || !timingSafeEqual(key, Buffer.from(String(existing.password_hash), 'hex'))) return fail(401, 'Usuário ou senha incorretos.')
      return this.issue(publicUser(existing), previous)
    }
    if (existing) return fail(409, 'Este usuário já está em uso. Escolha outro.')
    const user = { id: randomUUID(), username: name }
    this.db.prepare('INSERT INTO users(id,username,password_hash,password_salt,created_at) VALUES (?,?,?,?,?)')
      .run(user.id, name, key.toString('hex'), salt, this.now())
    return this.issue(user, previous)
  }
  logout(token: string) { this.db.prepare('DELETE FROM sessions WHERE token_hash=?').run(digest(token)) }
  state(user: AccountUser | null): AccountState {
    if (!user) return { user: null, collection: { version: 0, entries: [] }, decks: [] }
    const version = Number(this.db.prepare('SELECT collection_version FROM users WHERE id=?').get(user.id)!.collection_version)
    const entries = this.db.prepare('SELECT card_id AS id,card_name AS name,oracle_id AS oracleId,quantity FROM collection_items WHERE user_id=? ORDER BY card_name,card_id').all(user.id) as unknown as CollectionItem[]
    return { user, collection: { version, entries }, decks: this.decks.list(user.id) }
  }
  replaceCollection(user: AccountUser, payload: Record<string, unknown>): AccountState {
    if (!Number.isSafeInteger(payload.version) || !Array.isArray(payload.entries) || payload.entries.length > 10000) return fail(400, 'Fichário inválido ou com mais de 10 mil cartas diferentes.')
    const ids = new Set<string>()
    const entries = payload.entries.map((item: unknown): CollectionItem => {
      if (!item || typeof item !== 'object') return fail(400, 'Carta inválida.')
      const value = item as Record<string, unknown>
      if (typeof value.id !== 'string' || !uuid.test(value.id) || ids.has(value.id.toLowerCase()) ||
        typeof value.name !== 'string' || !value.name.trim() || value.name.length > 300 || /[\u0000-\u001f]/.test(value.name) ||
        (value.oracleId != null && (typeof value.oracleId !== 'string' || !uuid.test(value.oracleId))) ||
        !Number.isSafeInteger(value.quantity) || Number(value.quantity) < 1 || Number(value.quantity) > 999999) return fail(400, 'ID, nome ou quantidade da carta inválidos.')
      ids.add(value.id.toLowerCase())
      return { id: value.id.toLowerCase(), name: value.name.trim(), quantity: Number(value.quantity), oracleId: value.oracleId as string | undefined }
    })
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const row = this.db.prepare('UPDATE users SET collection_version=collection_version+1 WHERE id=? AND collection_version=?').run(user.id, Number(payload.version))
      if (!row.changes) fail(409, 'O fichário mudou em outra aba ou dispositivo. Recarregue a coleção antes de salvar novamente.')
      this.db.prepare('DELETE FROM collection_items WHERE user_id=?').run(user.id)
      const insert = this.db.prepare('INSERT INTO collection_items VALUES (?,?,?,?,?)')
      for (const item of entries) insert.run(user.id, item.id, item.name, item.oracleId ?? null, item.quantity)
      this.db.exec('COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
    return this.state(user)
  }
  async changePassword(user: AccountUser, current: unknown, next: unknown) {
    this.limit('password:' + user.id, 8, 15 * 60000)
    const old = password(current), updated = password(next)
    const row = this.db.prepare('SELECT password_hash,password_salt FROM users WHERE id=?').get(user.id)!
    const key = await hashPassword(old, String(row.password_salt))
    if (!timingSafeEqual(key, Buffer.from(String(row.password_hash), 'hex'))) fail(401, 'A senha atual está incorreta.')
    const salt = randomBytes(16).toString('hex'), hash = await hashPassword(updated, salt)
    this.db.exec('BEGIN IMMEDIATE')
    try {
      this.db.prepare('UPDATE users SET password_hash=?,password_salt=? WHERE id=?').run(hash.toString('hex'), salt, user.id)
      this.db.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id)
      this.db.exec('COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
    return this.issue(user, '')
  }
}

export function accountsMiddleware(root: string, existingStore?: AccountStore) {
  let store = existingStore
  return async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    // Vite serves project files in development. Never expose the private database, WAL, or backups.
    let path: string
    try { path = decodeURIComponent((request.url ?? '').split('?')[0]!).replaceAll('\\', '/') }
    catch { response.writeHead(400).end(); return }
    if (path.split('/').some((part) => part.toLowerCase() === '.private')) { response.writeHead(404).end(); return }
    if (path !== ACCOUNT_ENDPOINT) { next(); return }
    response.setHeader('Cache-Control', 'no-store')
    response.setHeader('X-Content-Type-Options', 'nosniff')
    const reply = (status: number, value: object) => { response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); response.end(JSON.stringify(value)) }
    try {
      if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); return fail(405, 'Use POST.') }
      const host = request.headers.host
      let origin: URL
      try { origin = new URL(request.headers.origin ?? '') } catch { return fail(403, 'Abra sua conta pelo próprio site.') }
      const local = host?.startsWith('127.0.0.1:') || host?.startsWith('localhost:') || host === 'localhost' || host === '127.0.0.1'
      if (!host || origin.host !== host || (!local && origin.protocol !== 'https:') || request.headers['sec-fetch-site'] === 'cross-site') return fail(403, 'Abra sua conta pelo próprio site.')
      if (request.headers['content-type']?.split(';')[0] !== 'application/json') return fail(415, 'Envie os dados como JSON.')
      const maximum = 4 * 1024 * 1024
      if (Number(request.headers['content-length']) > maximum) return fail(413, 'Dados grandes demais.')
      let size = 0
      const chunks: Buffer[] = []
      for await (const chunk of request) {
        size += chunk.length
        if (size > maximum) return fail(413, 'Dados grandes demais.')
        chunks.push(Buffer.from(chunk))
      }
      let payload: Record<string, unknown>
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString('utf8'))
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error()
      } catch { return fail(400, 'Dados inválidos.') }
      store ??= new AccountStore(root)
      const cookieName = local ? 'mtg_session' : '__Host-mtg_session'
      const token = (request.headers.cookie ?? '').split(';').map((part) => part.trim()).find((part) => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1) ?? ''
      const setCookie = (value: string) => response.setHeader('Set-Cookie', `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${value ? SESSION_AGE / 1000 : 0}${local ? '' : '; Secure'}`)
      if (payload.action === 'register' || payload.action === 'login') {
        // Proxy supplies this header; the Node port is bound to loopback only.
        const client = String(request.headers['x-real-ip'] ?? request.socket.remoteAddress ?? 'local')
        const result = await store.authenticate(payload.action, payload, client, token)
        setCookie(result.token); reply(payload.action === 'register' ? 201 : 200, result.state); return
      }
      if (payload.action === 'logout') { store.logout(token); setCookie(''); reply(200, store.state(null)); return }
      const user = store.session(token)
      if (payload.action === 'session') { reply(200, store.state(user)); return }
      if (!user) return fail(401, 'Sua sessão terminou. Entre novamente para acessar seu fichário.')
      if (payload.action === 'collection') { reply(200, store.replaceCollection(user, payload)); return }
      if (payload.action === 'deck-get') { reply(200, { ...store.state(user), deck: store.decks.get(user.id, payload.id) }); return }
      if (payload.action === 'deck-save') {
        const deck = store.decks.save(user.id, payload)
        reply(200, { ...store.state(user), deck }); return
      }
      if (payload.action === 'deck-delete') {
        store.decks.delete(user.id, payload.id, payload.version); reply(200, store.state(user)); return
      }
      if (payload.action === 'password') {
        const result = await store.changePassword(user, payload.currentPassword, payload.password)
        setCookie(result.token); reply(200, result.state); return
      }
      fail(400, 'Ação desconhecida.')
    } catch (error) {
      if (error instanceof AccountHttpError && error.status === 429) response.setHeader('Retry-After', '60')
      reply(error instanceof AccountHttpError ? error.status : 500,
        { error: error instanceof AccountHttpError ? error.message : 'Não foi possível acessar sua conta. Tente novamente.' })
    }
  }
}
