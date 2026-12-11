import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { captureMiddleware, writeCapturePair } from './captures'

const total = 'data:image/jpeg;base64,/9gBA//Z'
const card = 'data:image/jpeg;base64,/9gEBf/Z'
let root: string
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'mtg-captures-test-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe('local capture storage', () => {
  it('writes the full image and selected card as distinct JPEGs with one chosen name', async () => {
    expect(await writeCapturePair(root, { name: 'Elfo mão 01', total, card })).toEqual(['img/Elfo mão 01_total.jpg', 'img/Elfo mão 01_card.jpg'])
    expect(await readFile(join(root, 'img/Elfo mão 01_total.jpg'))).toEqual(Buffer.from(total.split(',')[1]!, 'base64'))
    expect(await readFile(join(root, 'img/Elfo mão 01_card.jpg'))).toEqual(Buffer.from(card.split(',')[1]!, 'base64'))
  })

  it.each(['total', 'card'])('preserves an existing %s file and leaves no half pair', async (suffix) => {
    await mkdir(join(root, 'img'))
    const file = `teste_${suffix}.jpg`
    await writeFile(join(root, 'img', file), 'original')
    await expect(writeCapturePair(root, { name: 'teste', total, card })).rejects.toMatchObject({ status: 409 })
    expect(await readdir(join(root, 'img'))).toEqual([file])
    expect(await readFile(join(root, 'img', file), 'utf8')).toBe('original')
  })

  it('serializes competing saves through exclusive filenames without mixing images', async () => {
    const outcomes = await Promise.allSettled([
      writeCapturePair(root, { name: 'mesmo', total, card }),
      writeCapturePair(root, { name: 'mesmo', total: card, card: total }),
    ])
    expect(outcomes.filter((result) => result.status === 'fulfilled')).toHaveLength(1)
    const savedTotal = await readFile(join(root, 'img/mesmo_total.jpg'))
    const savedCard = await readFile(join(root, 'img/mesmo_card.jpg'))
    expect(savedTotal.equals(savedCard)).toBe(false)
    expect(await readdir(join(root, 'img'))).toHaveLength(2)
  })

  it.each(['', '../escape', 'a/b', 'a\\b', 'nome.', 'nome ', 'CON', 'NUL.jpg', 'x'.repeat(101)])('rejects unsafe names: %s', async (name) => {
    await expect(writeCapturePair(root, { name, total, card })).rejects.toMatchObject({ status: 400 })
    expect(await readdir(root)).toEqual([])
  })

  it.each([undefined, 'data:image/png;base64,AAAA', 'data:image/jpeg;base64,AAAA'])('rejects missing or corrupt images before creating files', async (invalid) => {
    await expect(writeCapturePair(root, { name: 'teste', total, card: invalid })).rejects.toMatchObject({ status: 400 })
    expect(await readdir(root)).toEqual([])
  })
})

it('serves the save endpoint, rejects other origins and reports collisions through HTTP', async () => {
  const middleware = captureMiddleware(root)
  const server = createServer((request, response) => { void middleware(request, response, () => { response.writeHead(404); response.end() }) })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as { port: number }
  const origin = `http://127.0.0.1:${address.port}`
  const send = (headers = {}) => fetch(`${origin}/api/captures`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin, ...headers },
    body: JSON.stringify({ name: 'http', total, card }),
  })
  try {
    expect((await send({ Origin: 'https://unrelated.example' })).status).toBe(403)
    expect((await send({ 'Content-Type': 'text/plain' })).status).toBe(415)
    expect((await fetch(`${origin}/api/captures`)).status).toBe(405)
    const saved = await send()
    expect(saved.status).toBe(201)
    expect(await saved.json()).toEqual({ files: ['img/http_total.jpg', 'img/http_card.jpg'] })
    expect((await send()).status).toBe(409)
    expect((await fetch(`${origin}/other`)).status).toBe(404)
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  }
})
