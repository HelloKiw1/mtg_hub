import type { CardDetection, Quad } from './liveGeometry'
import type { PixelFrame } from './cardVision'

interface VisionResponse { ready?: boolean; id?: number; cards?: CardDetection[]; frame?: PixelFrame; error?: string }

export class VisionClient {
  private worker = new Worker(new URL('./vision.worker.ts', import.meta.url), { type: 'module' })
  private sequence = 0
  private pending = new Map<number, { resolve: (result: VisionResponse) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>()
  private initialized: Promise<void>
  private rejectInitialization!: (error: Error) => void
  private startupTimer: ReturnType<typeof setTimeout>
  private failure: Error | null = null

  constructor() {
    this.initialized = new Promise((resolve, reject) => {
      this.rejectInitialization = reject
      this.worker.onmessage = ({ data }: MessageEvent<VisionResponse>) => {
        if (data.ready) { clearTimeout(this.startupTimer); resolve(); return }
        if (data.id !== undefined) {
          const job = this.pending.get(data.id)
          if (!job) return
          clearTimeout(job.timer)
          this.pending.delete(data.id)
          if (data.error) job.reject(new Error(data.error))
          else job.resolve(data)
        } else if (data.error) this.fail(new Error(data.error))
      }
      this.worker.onerror = () => this.fail(new Error('O detector de cartas foi interrompido. Reinicie a câmera para tentar novamente.'))
    })
    this.startupTimer = setTimeout(() => this.fail(new Error('O detector demorou para iniciar. Tente novamente ou envie uma foto.')), 45000)
    // A stop during camera permission should not create an unhandled rejection.
    void this.initialized.catch(() => {})
  }

  ready() { return this.initialized }

  private fail(error: Error) {
    this.failure = error
    clearTimeout(this.startupTimer)
    this.rejectInitialization(error)
    for (const job of this.pending.values()) { clearTimeout(job.timer); job.reject(error) }
    this.pending.clear()
  }

  private async request(type: 'detect' | 'rectify', frame: PixelFrame, corners?: Quad, live = false): Promise<VisionResponse> {
    await this.initialized
    if (this.failure) throw this.failure
    const id = ++this.sequence
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error('A análise do vídeo demorou demais. Reinicie a câmera.')) }, 10000)
      this.pending.set(id, { resolve, reject, timer })
      this.worker.postMessage({ id, type, frame, corners, live }, [frame.data.buffer])
    })
  }

  async detect(frame: PixelFrame, live = false) { return (await this.request('detect', frame, undefined, live)).cards! }
  async rectify(frame: PixelFrame, corners: Quad) { return (await this.request('rectify', frame, corners)).frame! }
  close() { this.fail(new Error('Detector encerrado.')); this.worker.terminate() }
}
