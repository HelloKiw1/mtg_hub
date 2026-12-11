import type { SKRSContext2D } from '@napi-rs/canvas'

export interface PrintedCardOptions { art?: number[]; exposure?: number; lowContrast?: boolean; interior?: boolean }

/** Synthetic printed front, with title, art, type, rules and corner detail. */
export function paintPrintedCard(ctx: SKRSContext2D, x: number, y: number, width: number, height: number, options: PrintedCardOptions = {}) {
  const { art = [70, 100, 65], exposure = 0, lowContrast = false, interior = true } = options
  const rgb = (values: number[]) => `rgb(${values.map((value) => Math.max(0, Math.min(255, value + exposure))).join(',')})`
  ctx.save(); ctx.translate(x, y); ctx.scale(width / 180, height / 252)
  ctx.fillStyle = rgb(lowContrast ? [50, 55, 50] : [75, 75, 65]); ctx.fillRect(0, 0, 180, 252)
  ctx.fillStyle = rgb([218, 215, 208]); ctx.fillRect(7, 7, 166, 237)
  ctx.fillStyle = rgb([35, 38, 32]); ctx.font = 'bold 12px sans-serif'; ctx.fillText('TEST CARD', 13, 24)
  for (const mx of [145, 160]) { ctx.beginPath(); ctx.arc(mx, 18, 5, 0, Math.PI * 2); ctx.stroke() }
  ctx.fillStyle = rgb([30, 32, 30]); ctx.fillRect(9, 31, 162, 109)
  ctx.fillStyle = rgb(art); ctx.fillRect(12, 34, 156, 103)
  if (interior) for (let ay = 37; ay < 135; ay += 6) for (let ax = 15; ax < 166; ax += 6) {
    const hash = Math.imul(ax + 13, 73856093) ^ Math.imul(ay + 17, 19349663)
    ctx.fillStyle = rgb(art.map((value) => value + (hash % 3) * 13)); ctx.fillRect(ax, ay, 3, 3)
  }
  ctx.fillStyle = rgb([35, 38, 32]); ctx.fillRect(9, 143, 162, 2)
  ctx.font = '11px sans-serif'; ctx.fillText('Creature - Test', 13, 157)
  ctx.fillRect(9, 162, 162, 2)
  ctx.font = '10px sans-serif'
  for (let row = 0; row < 5; row++) ctx.fillText(row % 2 ? 'Draw a card. Test ability.' : 'Flying. Example rules text.', 13, 178 + row * 11)
  ctx.font = 'bold 9px sans-serif'; ctx.fillText('001 TEST * ABC', 10, 239); ctx.fillText('2/3', 148, 239)
  ctx.restore()
}

export const impostorKinds = ['paper', 'phone', 'photo', 'book', 'text-page', 'stripes', 'texture'] as const
export type ImpostorKind = typeof impostorKinds[number]

/** Rectangular distractors deliberately sharing the card's physical aspect. */
export function paintImpostor(ctx: SKRSContext2D, kind: ImpostorKind, x: number, y: number, width: number, height: number) {
  ctx.save(); ctx.translate(x, y); ctx.scale(width / 180, height / 252)
  ctx.fillStyle = '#d9d5c9'; ctx.fillRect(0, 0, 180, 252)
  if (kind === 'phone') {
    ctx.fillStyle = '#16191f'; ctx.fillRect(0, 0, 180, 252)
    ctx.fillStyle = '#588ca3'; ctx.fillRect(8, 18, 164, 214)
    for (let n = 0; n < 12; n++) { ctx.fillStyle = ['#ebcc84', '#b3b6de', '#de9caa'][n % 3]!; ctx.fillRect(20 + n % 3 * 50, 35 + Math.floor(n / 3) * 45, 26, 26) }
  } else if (kind === 'photo') {
    ctx.fillStyle = '#70abc9'; ctx.fillRect(8, 8, 164, 236)
    ctx.fillStyle = '#efd889'; ctx.beginPath(); ctx.arc(130, 48, 19, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#53736b'; ctx.beginPath(); ctx.moveTo(8, 170); ctx.lineTo(61, 70); ctx.lineTo(124, 166); ctx.lineTo(172, 99); ctx.lineTo(172, 244); ctx.lineTo(8, 244); ctx.fill()
    ctx.fillStyle = '#2b5941'; ctx.fillRect(8, 186, 164, 58)
    ctx.fillStyle = '#eee5c5'; ctx.font = '12px sans-serif'; ctx.fillText('SUMMER PHOTO', 30, 228)
  } else if (kind === 'texture') {
    for (let py = 8; py < 244; py += 5) for (let px = 8; px < 172; px += 5) {
      const hash = (Math.imul(px + 13, 73856093) ^ Math.imul(py + 17, 19349663)) >>> 0
      ctx.fillStyle = `rgb(${hash % 220},${(hash >>> 8) % 220},${(hash >>> 16) % 220})`; ctx.fillRect(px, py, 5, 5)
    }
  } else if (kind === 'book') {
    ctx.fillStyle = '#844535'; ctx.fillRect(0, 0, 180, 252)
    ctx.fillStyle = '#eee0bb'; ctx.font = 'bold 20px sans-serif'; ctx.fillText('MY BOOK', 20, 65)
    ctx.font = '12px sans-serif'; ctx.fillText('A rectangular object', 20, 195)
  } else if (kind === 'text-page') {
    ctx.fillStyle = '#242620'; ctx.font = 'bold 12px sans-serif'; ctx.fillText('DOCUMENT TITLE', 12, 24)
    ctx.font = '10px sans-serif'
    for (let row = 0; row < 18; row++) ctx.fillText('This is ordinary printed text.', 10, 42 + row * 11)
  } else if (kind === 'stripes') {
    ctx.fillStyle = '#344e38'; for (let row = 15; row < 240; row += 17) ctx.fillRect(8, row, 164, 6)
  }
  ctx.restore()
}
