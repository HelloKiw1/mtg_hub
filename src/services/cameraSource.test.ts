import { describe, expect, it, vi } from 'vitest'
import { CameraSource } from './cameraSource'

function device(deviceId: string, kind: MediaDeviceKind = 'videoinput') {
  return { deviceId, kind, label: deviceId, groupId: '', toJSON: () => ({}) } as MediaDeviceInfo
}
function stream(deviceId: string) {
  const track = { stop: vi.fn(), getSettings: () => ({ deviceId }) }
  return { track, value: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((done) => { resolve = done })
  return { promise, resolve }
}

function torchStream(supported = true) {
  const track = { stop: vi.fn(), readyState: 'live', getSettings: () => ({ deviceId: 'rear' }), getCapabilities: () => ({ torch: supported }), applyConstraints: vi.fn().mockResolvedValue(undefined) }
  return { track, value: { getTracks: () => [track], getVideoTracks: () => [track] } as unknown as MediaStream }
}

describe('camera hardware ownership', () => {
  it('prefers the rear camera, then cycles through actual cameras after releasing the previous stream', async () => {
    const rear = stream('rear'), front = stream('front'), wide = stream('wide')
    const media = {
      getUserMedia: vi.fn().mockResolvedValueOnce(rear.value).mockImplementationOnce(() => {
        expect(rear.track.stop).toHaveBeenCalledOnce()
        return Promise.resolve(front.value)
      }).mockResolvedValueOnce(wide.value).mockResolvedValueOnce(rear.value),
      enumerateDevices: vi.fn().mockResolvedValue([device('rear'), device('microphone', 'audioinput'), device('front'), device('wide'), device('rear')]),
    }
    const camera = new CameraSource(media)
    await camera.open()
    expect(media.getUserMedia.mock.calls[0]![0]).toMatchObject({ audio: false, video: { facingMode: { ideal: 'environment' } } })
    expect(camera.devices.map((entry) => entry.deviceId)).toEqual(['rear', 'front', 'wide'])
    expect(camera.selectNext()).toBe(true)
    await camera.open()
    expect(media.getUserMedia.mock.calls[1]![0]).toMatchObject({ video: { deviceId: { exact: 'front' } } })
    camera.selectNext(); await camera.open()
    expect(camera.deviceId).toBe('wide')
    camera.selectNext(); await camera.open()
    expect(camera.deviceId).toBe('rear')
    camera.stop()
  })

  it('stops a stream arriving after the user leaves while permission is pending', async () => {
    const pending = deferred<MediaStream>(), rear = stream('rear')
    const media = { getUserMedia: vi.fn(() => pending.promise), enumerateDevices: vi.fn() }
    const camera = new CameraSource(media), opening = camera.open()
    camera.stop()
    pending.resolve(rear.value)
    expect(await opening).toBeNull()
    expect(rear.track.stop).toHaveBeenCalledOnce()
    expect(media.enumerateDevices).not.toHaveBeenCalled()
  })

  it('remembers a requested camera even if track settings do not reveal its id', async () => {
    const media = {
      getUserMedia: vi.fn().mockImplementation(async () => stream('').value),
      enumerateDevices: vi.fn().mockResolvedValue([device('rear'), device('front')]),
    }
    const camera = new CameraSource(media)
    await camera.open()
    camera.selectNext(); await camera.open()
    expect(camera.deviceId).toBe('rear')
    camera.selectNext(); await camera.open()
    expect(media.getUserMedia.mock.calls[2]![0]).toMatchObject({ video: { deviceId: { exact: 'front' } } })
    expect(camera.deviceId).toBe('front')
    camera.stop()
  })

  it('releases hardware when the camera closes during device enumeration', async () => {
    const list = deferred<MediaDeviceInfo[]>(), rear = stream('rear')
    const camera = new CameraSource({ getUserMedia: vi.fn().mockResolvedValue(rear.value), enumerateDevices: () => list.promise })
    const opening = camera.open()
    await Promise.resolve()
    camera.stop()
    list.resolve([device('rear')])
    expect(await opening).toBeNull()
    expect(rear.track.stop).toHaveBeenCalledOnce()
  })

  it('uses the default rear preference again if the chosen device no longer exists', async () => {
    const rear = stream('rear'), replacement = stream('replacement')
    const media = {
      getUserMedia: vi.fn().mockResolvedValueOnce(rear.value).mockRejectedValueOnce(new DOMException('Removed', 'NotFoundError')).mockResolvedValueOnce(replacement.value),
      enumerateDevices: vi.fn().mockResolvedValue([device('rear'), device('front')]),
    }
    const camera = new CameraSource(media)
    await camera.open(); camera.selectNext(); await camera.open()
    expect(media.getUserMedia.mock.calls[2]![0]).toMatchObject({ video: { facingMode: { ideal: 'environment' } } })
    expect(camera.deviceId).toBe('replacement')
    camera.stop()
  })

  it('does not repeat a denied permission request', async () => {
    const media = { getUserMedia: vi.fn().mockRejectedValue(new DOMException('Denied', 'NotAllowedError')), enumerateDevices: vi.fn() }
    await expect(new CameraSource(media).open()).rejects.toMatchObject({ name: 'NotAllowedError' })
    expect(media.getUserMedia).toHaveBeenCalledOnce()
  })

  it('keeps capture usable if device enumeration fails and offers no invalid switch', async () => {
    const rear = stream('rear')
    const camera = new CameraSource({ getUserMedia: vi.fn().mockResolvedValue(rear.value), enumerateDevices: vi.fn().mockRejectedValue(new Error('Unavailable')) })
    expect(await camera.open()).toBe(rear.value)
    expect(camera.selectNext()).toBe(false)
    camera.stop()
    expect(rear.track.stop).toHaveBeenCalledOnce()
  })

  it('enables and disables the torch only when the current track supports it', async () => {
    const rear = torchStream()
    const camera = new CameraSource({ getUserMedia: vi.fn().mockResolvedValue(rear.value), enumerateDevices: vi.fn().mockResolvedValue([]) })
    await camera.open()
    expect(camera.torchSupported).toBe(true)
    expect(await camera.setTorch(true)).toBe(true)
    expect(camera.torchEnabled).toBe(true)
    expect(rear.track.applyConstraints).toHaveBeenLastCalledWith({ advanced: [{ torch: true }] })
    await camera.setTorch(false)
    expect(camera.torchEnabled).toBe(false)
    camera.stop()
  })

  it('does not pretend an unsupported camera has flash', async () => {
    const front = torchStream(false)
    const camera = new CameraSource({ getUserMedia: vi.fn().mockResolvedValue(front.value), enumerateDevices: vi.fn().mockResolvedValue([]) })
    await camera.open()
    expect(camera.torchSupported).toBe(false)
    expect(await camera.setTorch(true)).toBe(false)
    expect(front.track.applyConstraints).not.toHaveBeenCalled()
    camera.stop()
  })

  it('keeps the flash state unchanged when the browser rejects its constraints', async () => {
    const rear = torchStream()
    rear.track.applyConstraints.mockRejectedValueOnce(new Error('Not supported'))
    const camera = new CameraSource({ getUserMedia: vi.fn().mockResolvedValue(rear.value), enumerateDevices: vi.fn().mockResolvedValue([]) })
    await camera.open()
    await expect(camera.setTorch(true)).rejects.toThrow('Not supported')
    expect(camera.torchEnabled).toBe(false)
    camera.stop()
  })

  it('ignores a torch request completing after the camera has stopped', async () => {
    const rear = torchStream(), pending = deferred<void>()
    rear.track.applyConstraints.mockReturnValueOnce(pending.promise)
    const camera = new CameraSource({ getUserMedia: vi.fn().mockResolvedValue(rear.value), enumerateDevices: vi.fn().mockResolvedValue([]) })
    await camera.open()
    const setting = camera.setTorch(true)
    camera.stop()
    pending.resolve()
    expect(await setting).toBe(false)
    expect(camera.torchEnabled).toBe(false)
    expect(camera.torchSupported).toBe(false)
    expect(rear.track.stop).toHaveBeenCalledOnce()
  })
})
