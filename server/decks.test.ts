import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { AccountStore } from './accounts'

describe('deck database and additive migration', () => {
  let root: string, store: AccountStore
  const user = { id: 'account-a', username: 'alice' }, other = { id: 'account-b', username: 'bob' }
  const id = '00000000-0000-4000-8000-000000000001'
  const entry = { id: '72f9c5e0-cb56-4900-a12a-123456789abc', name: 'Lightning Bolt', oracleId: '00000000-0000-4000-8000-000000000003', quantity: 4, colors: ['R'] }
  const draft = { id, name: 'Burn', description: 'Planejamento\nSem possuir as cartas', coverCardId: entry.id, entries: [entry], version: 0 }
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'mtg-deck-test-'))
    // Start with the actual pre-decks schema so migration must preserve user data.
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(root, '.private'))
    const db = new DatabaseSync(join(root, '.private/accounts.sqlite'))
    db.exec(`CREATE TABLE users(id TEXT PRIMARY KEY,username TEXT UNIQUE,password_hash TEXT,password_salt TEXT,created_at INTEGER,collection_version INTEGER DEFAULT 0);
      CREATE TABLE collection_items(user_id TEXT,card_id TEXT,card_name TEXT,oracle_id TEXT,quantity INTEGER,PRIMARY KEY(user_id,card_id));
      INSERT INTO users VALUES ('account-a','alice','existing-hash','existing-salt',1,7);
      INSERT INTO users VALUES ('account-b','bob','other-hash','other-salt',1,0);
      INSERT INTO collection_items VALUES ('account-a','72f9c5e0-cb56-4900-a12a-123456789abc','Lightning Bolt',NULL,2);
      PRAGMA user_version=1;`)
    db.close(); store = new AccountStore(root)
  })
  afterAll(async () => { store?.close(); if (root) await rm(root, { recursive: true, force: true }) })
  it('preserves existing accounts, password hashes, quantities and collection versions', () => {
    expect(store.state(user).collection).toMatchObject({ version: 7, entries: [{ name: entry.name, quantity: 2 }] })
    expect(store.db.prepare('SELECT password_hash FROM users WHERE id=?').get(user.id)!.password_hash).toBe('existing-hash')
    expect(store.db.prepare('PRAGMA user_version').get()!.user_version).toBe(2)
  })
  it('creates a deck containing unowned cards and keeps it private to its owner', () => {
    const saved = store.decks.save(user.id, draft)
    expect(saved).toMatchObject({ version: 1, cardCount: 4, colors: ['R'], entries: [entry] })
    expect(store.decks.list(other.id)).toEqual([])
    expect(() => store.decks.get(other.id, id)).toThrow('Deck não encontrado')
    expect(store.state(user).collection.entries[0]!.quantity).toBe(2)
  })
  it('rejects stale writes and preserves the original deck', () => {
    expect(() => store.decks.save(user.id, { ...draft, name: 'stale' })).toThrow('outra aba')
    expect(store.decks.get(user.id, id).name).toBe('Burn')
  })
  it('validates membership of the cover, card identity, quantities and colors atomically', () => {
    for (const changes of [{ coverCardId: '00000000-0000-4000-8000-000000000099' }, { entries: [entry, entry] }, { entries: [{ ...entry, quantity: 0 }] }, { entries: [{ ...entry, id: '../../file' }] }, { entries: [{ ...entry, colors: ['X'] }] }]) {
      expect(() => store.decks.save(user.id, { ...draft, version: 1, ...changes })).toThrow()
    }
    expect(store.decks.get(user.id, id).version).toBe(1)
  })
  it('updates metadata, cover and mana colors without modifying the collection', () => {
    const saved = store.decks.save(user.id, { ...draft, version: 1, name: 'Fogo e água', entries: [{ ...entry, quantity: 8, colors: ['U', 'R'] }] })
    expect(saved).toMatchObject({ version: 2, name: 'Fogo e água', colors: ['U', 'R'], cardCount: 8 })
    expect(store.state(user).collection.version).toBe(7)
  })
  it('survives reopening the database and deletes only the selected owned deck', () => {
    store.close(); store = new AccountStore(root)
    expect(store.decks.get(user.id, id).cardCount).toBe(8)
    expect(() => store.decks.delete(other.id, id, 2)).toThrow()
    expect(() => store.decks.delete(user.id, id, 1)).toThrow('outra aba')
    store.decks.delete(user.id, id, 2)
    expect(store.decks.list(user.id)).toEqual([])
    expect(store.db.prepare('SELECT COUNT(*) AS count FROM deck_items').get()!.count).toBe(0)
    expect(store.state(user).collection.entries[0]!.quantity).toBe(2)
  })
})
