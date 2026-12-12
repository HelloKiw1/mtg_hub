import type { DeckSummary, StoredDeck } from './decks'
export const ACCOUNT_ENDPOINT = '/api/account'
export interface AccountUser { id: string; username: string }
export interface CollectionItem { id: string; name: string; oracleId?: string; quantity: number }
export interface AccountState {
  user: AccountUser | null
  collection: { version: number; entries: CollectionItem[] }
  decks: DeckSummary[]
  deck?: StoredDeck
}
export class AccountError extends Error {
  constructor(public status: number, message: string) { super(message) }
}
export async function accountRequest(action = 'session', fields: Record<string, unknown> = {}): Promise<AccountState> {
  const response = await fetch(ACCOUNT_ENDPOINT, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...fields }), signal: AbortSignal.timeout(45000),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok) throw new AccountError(response.status, result?.error ?? 'Não foi possível acessar sua conta. Tente novamente.')
  return result as AccountState
}
