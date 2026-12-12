type CameraDevices = Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices'>

/** Owns the hardware stream; stale permission requests must never reopen it. */
export class CameraSource {
  devices: MediaDeviceInfo[] = []
  deviceId = ''
  private preferredId = ''
  private generation = 0
  private stream: MediaStream | null = null
  private torch = false

  constructor(private readonly media: CameraDevices) {}

  stop() {
    ++this.generation
    this.torch = false
    this.stream?.getTracks().forEach((track) => track.stop())
    this.stream = null
  }

  get torchSupported(): boolean {
    try {
      const track = this.stream?.getVideoTracks()[0]
      return Boolean((track?.getCapabilities?.() as MediaTrackCapabilities & { torch?: boolean } | undefined)?.torch)
    } catch { return false }
  }

  get torchEnabled(): boolean { return this.torch }

  async setTorch(enabled: boolean): Promise<boolean> {
    const track = this.stream?.getVideoTracks()[0]
    const generation = this.generation
    if (!track || !this.torchSupported) return false
    try {
      await track.applyConstraints({ advanced: [{ torch: enabled } as MediaTrackConstraintSet] })
    } catch (cause) {
      if (generation !== this.generation) return false
      throw cause
    }
    if (generation !== this.generation || track.readyState === 'ended') return false
    this.torch = enabled
    return true
  }

  selectNext(): boolean {
    if (this.devices.length < 2) return false
    const index = this.devices.findIndex((device) => device.deviceId === this.deviceId)
    this.preferredId = this.devices[(index + 1) % this.devices.length]!.deviceId
    return true
  }

  async open(): Promise<MediaStream | null> {
    // Mobile browsers often require the old camera to be released before switching.
    this.stop()
    const generation = this.generation
    const acquire = () => this.media.getUserMedia({
      audio: false,
      video: {
        ...(this.preferredId ? { deviceId: { exact: this.preferredId } } : { facingMode: { ideal: 'environment' } }),
        width: { ideal: 1920 }, height: { ideal: 1080 },
      },
    })
    let acquired: MediaStream
    try { acquired = await acquire() }
    catch (cause) {
      // Device ids can change when a camera is unplugged or permissions change.
      if (generation !== this.generation) return null
      if (!this.preferredId || !(cause instanceof Error) || !['NotFoundError', 'OverconstrainedError'].includes(cause.name)) throw cause
      this.preferredId = ''
      acquired = await acquire()
    }
    if (generation !== this.generation) {
      acquired.getTracks().forEach((track) => track.stop())
      return null
    }
    this.stream = acquired
    this.deviceId = acquired.getVideoTracks()[0]?.getSettings().deviceId || this.preferredId
    this.preferredId = this.deviceId
    // Enumerate after permission so the browser can reveal the other cameras.
    let devices: MediaDeviceInfo[] = []
    try { devices = await this.media.enumerateDevices() } catch { /* Capture can work even when enumeration is unavailable. */ }
    if (generation !== this.generation) return null
    this.devices = devices.filter((device, index) => device.kind === 'videoinput' && device.deviceId &&
      devices.findIndex((other) => other.kind === 'videoinput' && other.deviceId === device.deviceId) === index)
    return acquired
  }
}
