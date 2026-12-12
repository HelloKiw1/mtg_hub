import { nextTick } from 'vue'

// Browser integration fixture: real Vue handlers and scan scheduling, synthetic
// camera streams and worker responses. Never requests a physical camera.
export async function runMobileFlow(app, card, picture) {
  const checks = [], streams = [], requests = [], torchRequests = []
  const state = app._instance.setupState
  let allowDetection = false, denyPermission = false, holdRecognition = false, detectionRequests = 0
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  async function until(predicate, message) {
    for (let i = 0; i < 500; i++) { await nextTick(); if (predicate()) return; await wait(10) }
    throw new Error(message + ' ' + JSON.stringify({ busy: state.busy, status: state.status, error: state.error }))
  }
  function assert(value, message) { if (!value) throw new Error(message); checks.push(message) }
  function find(vnode) {
    if (vnode?.component) {
      if (vnode.component.type.__name === 'LiveCamera') return vnode.component
      const match = find(vnode.component.subTree); if (match) return match
    }
    for (const child of Array.isArray(vnode?.children) ? vnode.children : []) { const match = find(child); if (match) return match }
  }
  const cameraInstance = find(app._instance.subTree), camera = cameraInstance.setupState
  const deviceIds = ['rear', 'front', 'wide']
  const canvas = document.createElement('canvas'); canvas.width = 640; canvas.height = 880
  const ctx = canvas.getContext('2d'); ctx.fillStyle = '#536341'; ctx.fillRect(0, 0, 640, 880)
  const renderTimer = setInterval(() => { ctx.fillRect(0, 0, 640, 880) }, 30)
  const media = {
    async getUserMedia(constraints) {
      if (denyPermission) throw new DOMException('Denied by fixture', 'NotAllowedError')
      assert(streams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')), 'Previous hardware released before acquisition')
      const id = constraints.video.deviceId?.exact ?? 'rear'
      requests.push(id)
      const stream = canvas.captureStream(15)
      stream.getVideoTracks()[0].getSettings = () => ({ deviceId: id })
      stream.getVideoTracks()[0].getCapabilities = () => ({ torch: id !== 'front' })
      stream.getVideoTracks()[0].applyConstraints = async constraints => { torchRequests.push({ id, enabled: constraints.advanced?.[0]?.torch }) }
      streams.push(stream)
      return stream
    },
    async enumerateDevices() { return deviceIds.map(deviceId => ({ kind: 'videoinput', deviceId, label: deviceId })) },
  }
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: media })
  const actualWorker = globalThis.Worker, actualFetch = globalThis.fetch
  globalThis.Worker = class {
    constructor(url) {
      this.vision = String(url).includes('vision.worker')
      this.closed = false
      if (this.vision) setTimeout(() => this.deliver({ ready: true }), 0)
    }
    deliver(data) { if (!this.closed) this.onmessage?.({ data }) }
    postMessage(job) {
      if (this.vision) {
        if (job.type === 'detect') detectionRequests++
        const corners = [{ x: .2, y: .12 }, { x: .8, y: .12 }, { x: .8, y: .85 }, { x: .2, y: .85 }]
        const frame = { width: picture.width, height: picture.height, data: picture.getContext('2d').getImageData(0, 0, picture.width, picture.height).data }
        setTimeout(() => this.deliver({ id: job.id, cards: allowDetection ? [{ corners, area: .44, signature: [.1, .2, .4, .3] }] : [], frame }), 0)
      } else {
        if (job.action === 'recognize' && holdRecognition) return
        setTimeout(() => this.deliver({ ...job, status: 'resolve', data: job.action === 'recognize' ? { text: card.name, confidence: 96 } : {} }), job.action === 'recognize' ? 20 : 0)
      }
    }
    terminate() { this.closed = true }
  }
  globalThis.fetch = async (input, options) => String(input).startsWith('https://api.scryfall.com/')
    ? new Response(JSON.stringify({ data: [card] }), { headers: { 'Content-Type': 'application/json' } })
    : actualFetch(input, options)
  try {
    const fileInput = document.querySelector('input[aria-label="Enviar foto de uma carta"]'), originalFileClick = fileInput.click
    let uploadRequested = false
    fileInput.click = () => { uploadRequested = true }
    document.querySelector('.home-upload-button').click()
    assert(uploadRequested, 'Grouped upload action opens the image input')
    fileInput.click = originalFileClick
    document.querySelector('.camera-empty button').click()
    await until(() => camera.active && camera.detectorReady, 'Camera did not start')
    const bounds = document.querySelector('.camera-stage').getBoundingClientRect()
    assert(bounds.top === 0 && bounds.left === 0 && Math.abs(bounds.width - innerWidth) < 1 && Math.abs(bounds.height - innerHeight) < 1, 'Viewfinder fills the viewport')
    assert(document.querySelector('.site-header').getBoundingClientRect().height === 0 && document.querySelector('.details-panel').getBoundingClientRect().height === 0, 'Other panels disappear during capture')
    assert(document.body.classList.contains('mobile-camera-open'), 'Background scrolling is locked')
    assert(!document.querySelector('.flash-camera').disabled, 'Supported rear camera enables the flash control')
    document.querySelector('.flash-camera').click()
    await until(() => camera.torchEnabled, 'Flash did not turn on')
    assert(document.querySelector('.flash-camera').getAttribute('aria-pressed') === 'true' && torchRequests.at(-1).enabled === true, 'Flash applies the track constraint and exposes its on state')
    document.querySelector('.flash-camera').click()
    await until(() => !camera.torchEnabled, 'Flash did not turn off')
    assert(torchRequests.at(-1).enabled === false, 'Flash can be turned off explicitly')
    for (const id of ['front', 'wide']) {
      document.querySelector('.switch-camera').click()
      await until(() => !camera.starting && camera.active && requests.at(-1) === id, 'Camera did not switch to ' + id)
      assert(!camera.torchEnabled && document.querySelector('.flash-camera').disabled === (id === 'front'), 'Switch resets flash and detects support on ' + id)
    }
    assert(requests.slice(0, 3).join(',') === 'rear,front,wide', 'Switch cycles through available device ids')
    document.querySelector('.manual-capture-button').click()
    await until(() => camera.manualSelection, 'Manual selection did not open')
    assert(document.querySelector('.camera-fullscreen') && streams.at(-1).getTracks()[0].readyState === 'ended', 'Manual selection keeps fullscreen and releases hardware')
    document.querySelector('.manual-selection-help button').click()
    await until(() => camera.active && camera.detectorReady, 'Returning from manual selection failed')
    allowDetection = true; holdRecognition = true
    await until(() => state.busy && state.captured, 'Stable card did not trigger automatic capture')
    assert(!camera.active && streams.every(stream => stream.getTracks().every(track => track.readyState === 'ended')), 'Automatic snapshot closes hardware before OCR completes')
    const captureBeforeCancel = state.captured
    assert(document.querySelector('.identification-capture img').src === captureBeforeCancel && document.querySelectorAll('.mtg-loading-mana').length === 5 && !document.querySelector('[role="progressbar"]'), 'Loading keeps the captured image and shows five mana symbols without a progress bar')
    document.querySelector('.identification-cancel button').click(); await nextTick()
    assert(!state.busy && state.captured === captureBeforeCancel && !document.querySelector('.card-identification'), 'Cancel exits identification and preserves the captured image')
    holdRecognition = false
    document.querySelector('.capture-outcome-actions button').click()
    await until(() => state.selected?.id === card.id && !state.busy, 'OCR and lookup fixture did not produce the result')
    const pair = state.capturePair, count = detectionRequests
    assert(!document.querySelector('.camera-fullscreen') && document.querySelector('.scanner-panel').getBoundingClientRect().height === 0, 'Result is shown with the viewfinder hidden')
    assert(!document.body.classList.contains('mobile-camera-open'), 'Result exits camera mode')
    assert(document.documentElement.scrollHeight === innerHeight, 'Result stays within the viewport')
    // ResizeObserver paginates once the new result has completed its layout.
    await wait(80); await nextTick()
    let abilityPages = 0
    while (true) {
      const overflowing = [...document.querySelectorAll('.ability-note-text')].filter(el => el.scrollHeight > el.clientHeight + 2)
      if(overflowing.length) throw new Error('Ability content exceeds its panel: '+JSON.stringify(overflowing.map(el=>({text:el.innerText,height:el.clientHeight,scroll:el.scrollHeight,stage:document.querySelector('.showcase-note-stage').getBoundingClientRect().height}))))
      assert(true, 'Ability page ' + (++abilityPages) + ' fits without scrolling')
      const abilityButton = document.querySelector('button.ability-note')
      const completeText = document.querySelector('.ability-note-text').textContent
      abilityButton.click(); await nextTick()
      const abilityDialog = document.querySelector('.ability-text-dialog[open]'), dialogBounds = abilityDialog?.getBoundingClientRect()
      assert(dialogBounds?.top === 0 && dialogBounds.left === 0 && Math.abs(dialogBounds.height-innerHeight)<1 && Math.abs(dialogBounds.width-innerWidth)<1, 'Ability '+abilityPages+' expands across the viewport')
      assert(abilityDialog.querySelector('.ability-text-content').textContent === completeText, 'Expanded ability '+abilityPages+' preserves its complete text')
      abilityDialog.querySelector('[aria-label="Fechar texto ampliado"]').click(); await nextTick()
      assert(!document.querySelector('.ability-text-dialog[open]') && document.activeElement === abilityButton, 'Closing ability '+abilityPages+' returns to its original panel')
      const next = document.querySelector('[aria-label="Próximas habilidades"]')
      if (next.disabled) break
      if (abilityPages > 100) throw new Error('Ability pagination did not terminate')
      next.click(); await nextTick(); await wait(30)
    }
    document.querySelector('[aria-label="Mais opções da carta"]').click()
    await nextTick()
    assert(document.querySelector('.showcase-options[open]'), 'Result options open')
    document.querySelector('.showcase-options .card-info-button').click()
    await nextTick()
    assert(!document.querySelector('.showcase-options[open]') && document.querySelector('.card-info-dialog'), 'Edition information opens in front of the result')
    document.querySelector('.card-info-close').click(); await nextTick()
    cameraInstance.emit('capture', canvas, canvas)
    await wait(80)
    assert(state.capturePair === pair && state.selected?.id === card.id && detectionRequests === count, 'Late detections cannot replace the result or restart comparisons')
    allowDetection = false
    document.querySelector('.scan-another-button').click()
    await until(() => camera.active && camera.detectorReady, 'Scan another card did not reopen the camera')
    assert(!state.selected && !state.captured && document.querySelector('.camera-fullscreen'), 'Explicit new scan clears the previous result')
    document.querySelector('.manual-capture-button').click()
    await until(() => camera.manualSelection && document.querySelector('.manual-selection-preview')?.naturalWidth, 'Manual preview did not load')
    const preview = document.querySelector('.manual-selection-preview'), box = preview.getBoundingClientRect()
    const scale = Math.min(box.width / preview.naturalWidth, box.height / preview.naturalHeight)
    const width = preview.naturalWidth * scale, height = preview.naturalHeight * scale
    const left = box.left + (box.width - width) / 2, top = box.top + (box.height - height) / 2
    // Synthetic pointer dispatch has no native active pointer to capture.
    preview.setPointerCapture = () => {}
    preview.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 1, clientX: left + width * .2, clientY: top + height * .2 }))
    preview.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 1, clientX: left + width * .8, clientY: top + height * .8 }))
    await nextTick()
    const selection = document.querySelector('.manual-selection-box').getBoundingClientRect()
    assert(Math.abs(selection.top - (top + height * .2)) < 3 && Math.abs(selection.left - (left + width * .2)) < 3, 'Manual outline matches the preview below the fullscreen controls')
    const expectedWidth = Math.round(preview.naturalWidth * .6), expectedHeight = Math.round(preview.naturalHeight * .6)
    preview.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 1, clientX: left + width * .8, clientY: top + height * .8 }))
    await until(() => state.capturePair?.card.width === expectedWidth && !camera.manualSelection, 'Manual crop was not submitted')
    assert(state.capturePair.card.height === expectedHeight && state.capturePair.total.width === 640 && state.capturePair.total.height === 880, 'Manual capture preserves both the selected region and the full sensor image')
    await until(() => state.selected?.id === card.id && !state.busy, 'Manual capture did not reach the result')
    document.querySelector('.scan-another-button').click()
    await until(() => camera.active && camera.detectorReady, 'Camera did not reopen after manual result')
    document.querySelector('.stop-camera').click()
    await until(() => !camera.active && !camera.starting, 'Exit did not close the camera')
    assert(streams.at(-1).getTracks()[0].readyState === 'ended' && !document.body.classList.contains('mobile-camera-open'), 'Exit stops hardware and restores the page')
    state.selected = null; state.captured = canvas.toDataURL(); state.candidates = Array.from({length:11},(_,i)=>({...card,id:'candidate-'+i,name:'Candidate '+i}))
    await nextTick()
    const seen = []
    for(let page=0;page<3;page++) {
      seen.push(...[...document.querySelectorAll('.candidate-image-grid button')].map(el=>el.getAttribute('aria-label')))
      const next = document.querySelector('[aria-label="Próximas sugestões"]')
      if(!next.disabled) { next.click(); await nextTick() }
    }
    assert(seen.length === 11 && new Set(seen).size === 11, 'Every suggested card is reachable through pagination')
    document.querySelector('.candidate-image-grid button:last-child').click(); await nextTick()
    assert(state.selected.id === 'candidate-10', 'A suggested card on the last page can be selected')
    state.accountUser={id:'layout-user',username:'layout'};state.accountLoading=false;
    state.binder = Array.from({length:9},(_,i)=>({card:{...card,id:'binder-'+i},quantity:i+1})); state.activePage='binder'; await nextTick()
    const entries = []
    for(let page=0;page<3;page++) {
      entries.push(...document.querySelectorAll('.binder-card'))
      const next = document.querySelector('[aria-label="Próxima página do fichário"]')
      if(!next.disabled) { next.click(); await nextTick() }
    }
    assert(entries.length === 9, 'Every binder entry is reachable through pagination')
    document.querySelector('.binder-card').click(); await nextTick()
    assert(document.querySelector('.binder-detail-overlay .card-showcase') && document.querySelector('.quantity-stepper'), 'Binder details use the card showcase with quantity controls')
    document.querySelector('[aria-label="Fechar detalhes"]').click(); await nextTick()
    document.querySelector('.mobile-tabbar button').click(); await nextTick()
    denyPermission = true
    document.querySelector('.camera-empty button').click()
    await until(() => state.error && !camera.starting, 'Permission denial did not reach the page')
    assert(!document.querySelector('.camera-fullscreen'), 'Permission denial leaves an accessible page')
    return checks
  } finally {
    camera.stop(); clearInterval(renderTimer)
    streams.forEach(stream => stream.getTracks().forEach(track => track.stop()))
    globalThis.Worker = actualWorker; globalThis.fetch = actualFetch
  }
}
