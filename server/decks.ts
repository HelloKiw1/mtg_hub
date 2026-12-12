import type { DatabaseSync } from 'node:sqlite'
import { AccountHttpError } from './accountErrors.ts'
import type { DeckItem, DeckSummary, StoredDeck } from '../src/services/decks.ts'
import { deckColors, sameDeckCard } from '../src/services/decks.ts'

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i
const fail = (status: number, message: string): never => { throw new AccountHttpError(status, message) }
export class DeckStore {
  constructor(private db: DatabaseSync, private now: () => number) {
    const version = Number(db.prepare('PRAGMA user_version').get()!.user_version)
    if (version > 2) throw new AccountHttpError(503, 'O banco usa uma versão mais recente. Atualize o servidor antes de continuar.')
    if (version === 2) return
    db.exec('BEGIN IMMEDIATE')
    try { db.exec(`
      CREATE TABLE IF NOT EXISTS decks (
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, id TEXT NOT NULL,
        name TEXT NOT NULL, description TEXT NOT NULL, cover_card_id TEXT, colors TEXT NOT NULL,
        version INTEGER NOT NULL, updated_at TEXT NOT NULL, PRIMARY KEY(user_id,id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS deck_items (
        user_id TEXT NOT NULL, deck_id TEXT NOT NULL, card_id TEXT NOT NULL, card_name TEXT NOT NULL,
        oracle_id TEXT, quantity INTEGER NOT NULL CHECK(quantity BETWEEN 1 AND 999999), colors TEXT NOT NULL,
        PRIMARY KEY(user_id,deck_id,card_id),
        FOREIGN KEY(user_id,deck_id) REFERENCES decks(user_id,id) ON DELETE CASCADE
      ) STRICT;
      PRAGMA user_version=2;`)
      db.exec('COMMIT')
    } catch (error) { db.exec('ROLLBACK'); throw error }
  }
  list(userId: string): DeckSummary[] {
    return this.db.prepare(`SELECT d.id,d.name,d.description,d.cover_card_id AS coverCardId,d.colors,d.version,d.updated_at AS updatedAt,
      (SELECT COALESCE(SUM(quantity),0) FROM deck_items i WHERE i.user_id=d.user_id AND i.deck_id=d.id) AS cardCount,
      (SELECT COUNT(*) FROM deck_items i WHERE i.user_id=d.user_id AND i.deck_id=d.id) AS entryCount
      FROM decks d WHERE d.user_id=? ORDER BY d.updated_at DESC,d.id`).all(userId).map((row) => ({ ...row, colors: JSON.parse(String(row.colors)) })) as unknown as DeckSummary[]
  }
  get(userId: string, id: unknown): StoredDeck {
    if (typeof id !== 'string' || !uuid.test(id)) return fail(400, 'Deck inválido.')
    const deck = this.list(userId).find((item) => item.id === id)
    if (!deck) return fail(404, 'Deck não encontrado nesta conta.')
    const entries = this.db.prepare(`SELECT card_id AS id,card_name AS name,oracle_id AS oracleId,quantity,colors
      FROM deck_items WHERE user_id=? AND deck_id=? ORDER BY rowid`).all(userId, id)
      .map((row) => ({ ...row, colors: JSON.parse(String(row.colors)) })) as unknown as DeckItem[]
    return { ...deck, entries }
  }
  save(userId: string, payload: Record<string, unknown>): StoredDeck {
    if (typeof payload.id !== 'string' || !uuid.test(payload.id) || typeof payload.name !== 'string' ||
      !payload.name.trim() || payload.name.trim().length > 80 || /[\u0000-\u001f]/.test(payload.name) ||
      typeof payload.description !== 'string' || payload.description.length > 2000 || payload.description.includes('\0') ||
      !Number.isSafeInteger(payload.version) || Number(payload.version) < 0 || !Array.isArray(payload.entries) || payload.entries.length > 500) return fail(400, 'Nome, descrição ou cartas do deck inválidos.')
    const entries: DeckItem[] = []
    for (const raw of payload.entries) {
      const item = raw as Record<string, unknown> | null
      if (!item || typeof item.id !== 'string' || !uuid.test(item.id) || typeof item.name !== 'string' ||
        !item.name.trim() || item.name.length > 300 || /[\u0000-\u001f]/.test(item.name) ||
        (item.oracleId != null && (typeof item.oracleId !== 'string' || !uuid.test(item.oracleId))) ||
        !Number.isSafeInteger(item.quantity) || Number(item.quantity) < 1 || Number(item.quantity) > 999999 ||
        !Array.isArray(item.colors) || item.colors.length > 5 || item.colors.some((color) => typeof color !== 'string' || !['W', 'U', 'B', 'R', 'G'].includes(color))) return fail(400, 'Uma das cartas do deck é inválida.')
      const entry: DeckItem = { id: item.id.toLowerCase(), name: item.name.trim(), oracleId: item.oracleId == null ? undefined : String(item.oracleId).toLowerCase(), quantity: Number(item.quantity), colors: [...new Set(item.colors)] as string[] }
      if (entries.some((other) => sameDeckCard(other, entry))) return fail(400, 'Junte as quantidades das cópias da mesma carta em uma linha.')
      entries.push(entry)
    }
    const cover = payload.coverCardId == null ? null : payload.coverCardId
    if (cover !== null && (typeof cover !== 'string' || !entries.some((entry) => entry.id === cover))) return fail(400, 'Escolha uma carta do próprio deck para a capa.')
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const existing = this.db.prepare('SELECT version FROM decks WHERE user_id=? AND id=?').get(userId, payload.id)
      if (existing && existing.version !== payload.version) fail(409, 'Este deck mudou em outra aba ou dispositivo. Reabra o deck para carregar a versão atual.')
      if (!existing && payload.version !== 0) fail(404, 'Deck não encontrado nesta conta.')
      if (!existing && Number(this.db.prepare('SELECT COUNT(*) AS count FROM decks WHERE user_id=?').get(userId)!.count) >= 100) fail(400, 'Você pode criar até 100 decks.')
      this.db.prepare(`INSERT INTO decks VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(user_id,id) DO UPDATE SET
        name=excluded.name,description=excluded.description,cover_card_id=excluded.cover_card_id,
        colors=excluded.colors,version=excluded.version,updated_at=excluded.updated_at`)
        .run(userId, payload.id, payload.name.trim(), payload.description, cover, JSON.stringify(deckColors(entries)), Number(payload.version) + 1, new Date(this.now()).toISOString())
      this.db.prepare('DELETE FROM deck_items WHERE user_id=? AND deck_id=?').run(userId, payload.id)
      const insert = this.db.prepare('INSERT INTO deck_items VALUES (?,?,?,?,?,?,?)')
      for (const entry of entries) insert.run(userId, payload.id, entry.id, entry.name, entry.oracleId ?? null, entry.quantity, JSON.stringify(entry.colors))
      this.db.exec('COMMIT')
    } catch (error) { this.db.exec('ROLLBACK'); throw error }
    return this.get(userId, payload.id)
  }
  delete(userId: string, id: unknown, version: unknown) {
    const deck = this.get(userId, id)
    if (deck.version !== version) return fail(409, 'Este deck mudou em outra aba ou dispositivo. Reabra antes de excluir.')
    const deleted = this.db.prepare('DELETE FROM decks WHERE user_id=? AND id=? AND version=?').run(userId, deck.id, deck.version)
    if (!deleted.changes) fail(409, 'Este deck mudou em outra aba ou dispositivo. Reabra antes de excluir.')
  }
}
