export interface CameraCapture {
  total: HTMLCanvasElement
  card: HTMLCanvasElement
}

export interface CaptureImages {
  total: string
  card: string
}

export const CAPTURE_ENDPOINT = '/api/captures'

// Shared by the browser and local writer: preserve the chosen name, reject paths.
export function captureNameError(name: string): string {
  if (!name || name !== name.trim()) return 'Informe um nome sem espaços no início ou no fim.'
  if (name.length > 100) return 'Use um nome de até 100 caracteres.'
  if (/[<>:"/\\|?*\u0000-\u001f\u007f]/u.test(name) || /[. ]$/u.test(name) || name === '.' || name === '..') {
    return 'Use um nome sem barras ou caracteres como < > : " | ? * e sem ponto no final.'
  }
  if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(name)) return 'Este nome é reservado pelo sistema. Escolha outro.'
  return ''
}

export async function saveCaptureImages(name: string, images: CaptureImages): Promise<string[]> {
  const validation = captureNameError(name)
  if (validation) throw new Error(validation)
  let response: Response
  try {
    response = await fetch(CAPTURE_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, ...images }),
      signal: AbortSignal.timeout(30000),
    })
  } catch {
    throw new Error('Não foi possível salvar. Confira se o servidor local está ativo e tente novamente com o mesmo nome.')
  }
  const result = await response.json().catch(() => null) as { files?: unknown; error?: string } | null
  if (!response.ok) throw new Error(result?.error ?? 'Para salvar em mtg_hub/img, execute o projeto com npm run dev ou npm run preview.')
  if (!Array.isArray(result?.files) || result.files.length !== 2 || !result.files.every((file) => typeof file === 'string')) {
    throw new Error('A gravação local não está disponível. Execute o projeto com npm run dev ou npm run preview.')
  }
  return result.files as string[]
}
