import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdir, open, realpath, unlink } from 'node:fs/promises'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'
import { CAPTURE_ENDPOINT, captureNameError } from '../src/services/capture.ts'
import { accountsMiddleware } from './accounts.ts'

const MAX_BODY = 40 * 1024 * 1024

class CaptureError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

function jpeg(value: unknown): Buffer {
  if (typeof value !== 'string' || !/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/u.test(value)) {
    throw new CaptureError(400, 'Envie as duas imagens no formato JPEG.')
  }
  const data = Buffer.from(value.slice('data:image/jpeg;base64,'.length), 'base64')
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8 || data[data.length - 2] !== 0xff || data[data.length - 1] !== 0xd9) {
    throw new CaptureError(400, 'Uma das imagens JPEG é inválida.')
  }
  return data
}

export async function writeCapturePair(root: string, payload: unknown): Promise<string[]> {
  if (!payload || typeof payload !== 'object') throw new CaptureError(400, 'Captura inválida.')
  const { name, total, card } = payload as Record<string, unknown>
  if (typeof name !== 'string') throw new CaptureError(400, 'Informe o nome da captura.')
  const validation = captureNameError(name)
  if (validation) throw new CaptureError(400, validation)
  const images = [jpeg(total), jpeg(card)]
  const files = [`${name}_total.jpg`, `${name}_card.jpg`]
  const directory = resolve(root, 'img')
  await mkdir(directory, { recursive: true })
  // Do not follow an img directory redirected outside the project.
  if ((await realpath(directory)).toLowerCase() !== resolve(await realpath(root), 'img').toLowerCase()) {
    throw new CaptureError(400, 'A pasta img deve estar dentro do projeto.')
  }
  const handles: Awaited<ReturnType<typeof open>>[] = []
  try {
    // Reserve BOTH filenames exclusively before writing either image.
    for (const file of files) handles.push(await open(resolve(directory, file), 'wx'))
    for (const [index, handle] of handles.entries()) await handle.writeFile(images[index]!)
  } catch (cause) {
    await Promise.all(handles.map((handle) => handle.close()))
    await Promise.all(handles.map((_, index) => unlink(resolve(directory, files[index]!))))
    if ((cause as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new CaptureError(409, 'Já existe uma imagem com esse nome em img. Escolha outro nome; nenhum arquivo foi substituído.')
    }
    throw cause
  }
  await Promise.all(handles.map((handle) => handle.close()))
  return files.map((file) => `img/${file}`)
}

export function captureMiddleware(root: string) {
  const accounts = accountsMiddleware(root)
  return async (request: IncomingMessage, response: ServerResponse, next: () => void) => {
    if (request.url?.split('?')[0] !== CAPTURE_ENDPOINT) { await accounts(request, response, next); return }
    if (request.url?.split('?')[0] !== CAPTURE_ENDPOINT) { next(); return }
    const reply = (status: number, body: object) => {
      response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      response.end(JSON.stringify(body))
    }
    try {
      if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); throw new CaptureError(405, 'Use POST para salvar uma captura.') }
      const host = request.headers.host
      if (!host || (request.headers.origin && new URL(request.headers.origin).host !== host) || request.headers['sec-fetch-site'] === 'cross-site') {
        throw new CaptureError(403, 'Abra o scanner no próprio servidor local para salvar as imagens.')
      }
      if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw new CaptureError(415, 'Envie a captura como JSON.')
      if (Number(request.headers['content-length']) > MAX_BODY) throw new CaptureError(413, 'As imagens são grandes demais (limite de 40 MB por captura).')
      const chunks: Buffer[] = []
      let length = 0
      for await (const chunk of request) {
        length += chunk.length
        if (length > MAX_BODY) throw new CaptureError(413, 'As imagens são grandes demais (limite de 40 MB por captura).')
        chunks.push(Buffer.from(chunk))
      }
      let payload: unknown
      try { payload = JSON.parse(Buffer.concat(chunks).toString('utf8')) }
      catch { throw new CaptureError(400, 'Captura inválida.') }
      reply(201, { files: await writeCapturePair(root, payload) })
    } catch (cause) {
      reply(cause instanceof CaptureError ? cause.status : 500, {
        error: cause instanceof CaptureError ? cause.message : 'Não foi possível gravar as imagens na pasta img. Confira as permissões e tente novamente.',
      })
    }
  }
}

export function capturesPlugin(): Plugin {
  let root: string
  return {
    name: 'local-camera-captures',
    configResolved(config) { root = process.env.TCG_DATA_ROOT ? resolve(process.env.TCG_DATA_ROOT) : config.root },
    configureServer(server) { server.middlewares.use(captureMiddleware(root)) },
    configurePreviewServer(server) { server.middlewares.use(captureMiddleware(root)) },
  }
}
