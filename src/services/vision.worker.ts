import cvModule from '@techstark/opencv-js'
import { rectifyFrame } from './cardVision'
import { CardMotionDetector } from './cardMotion'
import type { PixelFrame } from './cardVision'
import type { Quad } from './liveGeometry'

type Cv = typeof import('@techstark/opencv-js')
interface VisionRequest { id: number; type: 'detect' | 'rectify'; frame: PixelFrame; corners?: Quad; live?: boolean }

async function initialize() {
  const runtime = cvModule as Cv & { then?: unknown }
  let cv: Cv
  if (cvModule instanceof Promise) cv = await cvModule
  else if (typeof runtime.Mat === 'function') cv = runtime
  else { await new Promise<void>((resolve) => { runtime.onRuntimeInitialized = resolve }); cv = runtime }
  const detector = new CardMotionDetector(cv)
  self.onmessage = (event: MessageEvent<VisionRequest>) => {
    const request = event.data
    try {
      if (request.type === 'detect') self.postMessage({ id: request.id, cards: detector.detect(request.frame, request.live) })
      else {
        const frame = rectifyFrame(cv, request.frame, request.corners!)
        self.postMessage({ id: request.id, frame }, { transfer: [frame.data.buffer] })
      }
    } catch { self.postMessage({ id: request.id, error: 'Não foi possível analisar o vídeo. Reinicie a câmera ou envie uma foto.' }) }
  }
  self.postMessage({ ready: true })
}
void initialize().catch(() => self.postMessage({ error: 'Não foi possível carregar o detector de cartas. Confira sua conexão e tente novamente.' }))
