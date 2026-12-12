import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer, request } from 'node:http'
import { AccountStore, accountsMiddleware } from './accounts'

describe('accounts and private collections', () => {
  let root: string, store: AccountStore, clock = Date.now()
  let alice: Awaited<ReturnType<AccountStore['authenticate']>>, bob: typeof alice
  const secret = 'aB3!x9'
  const item = { id: '72f9c5e0-cb56-4900-a12a-123456789abc', name: 'Lightning Bolt', quantity: 3 }
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'mtg-accounts-'))
    store = new AccountStore(root, () => clock)
    alice = await store.authenticate('register', { username: 'Alice', password: secret }, 'first')
    bob = await store.authenticate('register', { username: 'bob', password: secret }, 'second')
  }, 60000)
  afterAll(async () => { store?.close(); if (root) await rm(root, { recursive: true, force: true }) })

  it('hashes passwords with separate salts and stores only a digest of the session', async () => {
    const users = store.db.prepare('SELECT * FROM users ORDER BY username').all()
    expect(users[0]!.username).toBe('alice')
    expect(users[0]!.password_hash).not.toBe(secret)
    expect(users[0]!.password_hash).not.toBe(users[1]!.password_hash)
    expect(store.db.prepare('SELECT token_hash FROM sessions').all().map((x) => x.token_hash)).not.toContain(alice.token)
    expect((await readFile(join(root, '.private/accounts.sqlite'))).includes(Buffer.from(secret))).toBe(false)
    expect(JSON.stringify(alice.state)).not.toContain('password')
  })
  it('isolates collections and rejects stale updates without losing the saved quantities', () => {
    const saved = store.replaceCollection(alice.state.user!, { version: 0, entries: [item] })
    expect(saved.collection.version).toBe(1)
    expect(store.state(bob.state.user!).collection.entries).toEqual([])
    expect(() => store.replaceCollection(alice.state.user!, { version: 0, entries: [] })).toThrow(/outra aba/)
    expect(store.state(alice.state.user!).collection.entries[0]!.quantity).toBe(3)
  })
  it('validates IDs, duplicates and quantities before changing a collection', () => {
    for (const entries of [[{ ...item, quantity: -1 }], [{ ...item, id: '../../outside' }], [item, item], [{ ...item, quantity: 1.5 }]]) {
      expect(() => store.replaceCollection(alice.state.user!, { version: 1, entries })).toThrow()
    }
    expect(store.state(alice.state.user!).collection.version).toBe(1)
  })
  it('rejects invalid credentials, rotates sessions on login, and persists after reopening SQLite', async () => {
    await expect(store.authenticate('login', { username: 'alice', password: 'outra senha incorreta' }, 'first')).rejects.toThrow('Usuário ou senha incorretos')
    const loggedIn = await store.authenticate('login', { username: 'alice', password: secret }, 'first', alice.token)
    expect(store.session(alice.token)).toBeNull()
    alice = loggedIn
    store.close(); store = new AccountStore(root, () => clock)
    expect(store.session(alice.token)?.username).toBe('alice')
    expect(store.state(alice.state.user!).collection.entries[0]!.name).toBe(item.name)
  }, 60000)
  it('rejects passwords shorter than six characters for registration and password changes', async () => {
    await expect(store.authenticate('register', { username: 'short', password: 'abc12' }, 'short')).rejects.toMatchObject({ status: 400 })
    await expect(store.changePassword(bob.state.user!, secret, 'abc12')).rejects.toMatchObject({ status: 400 })
    expect(store.session(bob.token)?.username).toBe('bob')
  })
  it('changes passwords to six characters, invalidates existing sessions and supports logout', async () => {
    const changed = await store.changePassword(bob.state.user!, secret, 'xy9!AB')
    expect(store.session(bob.token)).toBeNull()
    expect(store.session(changed.token)?.username).toBe('bob')
    const loggedIn = await store.authenticate('login', { username: 'bob', password: 'xy9!AB' }, 'second', changed.token)
    expect(store.session(loggedIn.token)?.username).toBe('bob')
    store.logout(loggedIn.token)
    expect(store.session(loggedIn.token)).toBeNull()
  }, 60000)
  it('rejects cross-site requests and anonymous collection writes, protects private files and sets secure cookies', async () => {
    const middleware = accountsMiddleware(root, store)
    const server = createServer((req, res) => { void middleware(req, res, () => res.writeHead(404).end()) })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const address = server.address() as { port: number }
    const base = `http://127.0.0.1:${address.port}`
    const post = (payload: object, extra: Record<string, string> = {}) => new Promise<Response>((done, reject) => {
      const req = request(base + '/api/account', {
        method: 'POST', headers: { Host: 'tcg.kw1.com.br', Origin: 'https://tcg.kw1.com.br', 'Content-Type': 'application/json', ...extra },
      }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk) => chunks.push(chunk))
        res.on('end', () => {
          const headers = new Headers()
          for (const [key, value] of Object.entries(res.headers)) if (value) headers.set(key, Array.isArray(value) ? value.join(', ') : value)
          done(new Response(Buffer.concat(chunks), { status: res.statusCode, headers }))
        })
      })
      req.on('error', reject); req.end(JSON.stringify(payload))
    })
    try {
      expect((await post({ action: 'session' }, { Origin: 'https://attacker.test' })).status).toBe(403)
      expect((await post({ action: 'session' }, { Origin: 'http://tcg.kw1.com.br' })).status).toBe(403)
      expect((await post({ action: 'collection', version: 0, entries: [] })).status).toBe(401)
      for (const action of ['deck-get', 'deck-save', 'deck-delete']) expect((await post({ action, id: '00000000-0000-4000-8000-000000000001' })).status).toBe(401)
      const forbidden = await post({ action: 'session' })
      expect(forbidden.headers.get('cache-control')).toBe('no-store')
      expect((await forbidden.json()).user).toBeNull()
      const login = await post({ action: 'login', username: 'alice', password: secret })
      const cookie = login.headers.get('set-cookie')!
      expect(cookie).toContain('__Host-mtg_session=')
      expect(cookie).toContain('HttpOnly'); expect(cookie).toContain('Secure'); expect(cookie).toContain('SameSite=Strict')
      const state = await post({ action: 'session' }, { Cookie: cookie.split(';')[0]! })
      expect((await state.json()).collection.entries[0].name).toBe(item.name)
      expect((await fetch(base + '/.private/accounts.sqlite')).status).toBe(404)
      expect((await fetch(base + '/@fs/C:/project/.private/accounts.sqlite-wal')).status).toBe(404)
      expect((await fetch(base + '/%XX')).status).toBe(400)
    } finally { await new Promise<void>((done) => server.close(() => done())) }
  }, 60000)
  it('enforces persistent attempt limits before spending CPU on a password hash', async () => {
    const attempts = Array.from({ length: 13 }, () => store.authenticate('login', { username: 'blocked', password: secret }, 'blocked'))
    const results = await Promise.allSettled(attempts)
    expect(results.filter((r) => r.status === 'rejected' && r.reason.status === 429).length).toBeGreaterThan(0)
  }, 60000)
  it('expires idle sessions on the server', () => {
    clock += 8 * 86400_000
    expect(store.session(alice.token)).toBeNull()
  })
})
