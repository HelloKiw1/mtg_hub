// Installed at /root/tcg/server.mjs. Keep persistent data outside all releases.
import { createServer } from 'node:http'
import { readFileSync, mkdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
const base = '/root/tcg'
const release = process.env.TCG_RELEASE || `${base}/current`
const revision = readFileSync(`${release}/REVISION`, 'utf8').trim()
const { captureMiddleware } = await import(pathToFileURL(`${release}/capture.mjs`).href)
mkdirSync(`${base}/data/img`, { recursive: true })
const api = captureMiddleware(`${base}/data`)
let active = 0
const server = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Cache-Control', 'no-store')
  const path = request.url?.split('?')[0]
  const host = request.headers.host?.split(':')[0]
  if (!['tcg.kw1.com.br', 'localhost', '127.0.0.1'].includes(host)) { response.writeHead(421).end(); return }
  if (path === '/health') {
    response.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ status: 'ok', revision })); return
  }
  if (!['/api/captures', '/api/account'].includes(path)) { response.writeHead(404).end(); return }
  if (active >= 4) {
    response.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '10' })
      .end(JSON.stringify({ error: 'Servidor ocupado. Aguarde alguns segundos e tente novamente.' })); return
  }
  active++
  try { await api(request, response, () => response.writeHead(404).end()) }
  catch { if (!response.headersSent) response.writeHead(500); response.end() }
  finally { active-- }
})
server.requestTimeout = 60000
server.headersTimeout = 15000
server.listen(Number(process.env.TCG_PORT || 5051), '127.0.0.1', () => console.log(`TCG API ready ${revision}`))
for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    server.close(() => process.exit(0))
    setTimeout(() => { server.closeAllConnections(); process.exit(0) }, 10000).unref()
  })
}
