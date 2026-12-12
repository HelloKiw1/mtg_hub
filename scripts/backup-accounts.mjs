// Usage: node scripts/backup-accounts.mjs DATA_ROOT BACKUP_FILE
// SQLite's online backup API includes committed WAL data without stopping the site.
import { DatabaseSync, backup } from 'node:sqlite'
import { mkdir, chmod, open } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
const [dataRoot, destination] = process.argv.slice(2)
if (!dataRoot || !destination) throw new Error('Informe a pasta de dados e o arquivo de backup novo.')
const source = resolve(dataRoot, '.private/accounts.sqlite'), output = resolve(destination)
if (source === output) throw new Error('O backup deve ser um arquivo separado.')
await mkdir(dirname(output), { recursive: true, mode: 0o700 })
// Reserve exclusively so two backup jobs cannot overwrite one another.
const reserved = await open(output, 'wx', 0o600)
await reserved.close()
const db = new DatabaseSync(source, { readOnly: true })
try { await backup(db, output); await chmod(output, 0o600); console.log('Backup concluído.') }
finally { db.close() }
