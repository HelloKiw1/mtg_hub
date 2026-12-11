export function polygonArea(points) {
  return Math.abs(points.reduce((sum, p, i) => { const q = points[(i + 1) % points.length]; return sum + p.x * q.y - q.x * p.y }, 0)) / 2
}

export function polygonIou(a, b) {
  // Both inputs are convex and ordered TL → TR → BR → BL (image coordinates).
  if (a.length < 3 || b.length < 3) return 0
  let result = a.map((p) => ({ ...p }))
  for (let i = 0; i < b.length && result.length; i++) {
    const p = b[i], q = b[(i + 1) % b.length]
    const inside = (r) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x) >= -1e-8
    const cross = (from, to) => {
      const dx = to.x - from.x, dy = to.y - from.y
      const ex = q.x - p.x, ey = q.y - p.y
      const divisor = dx * ey - dy * ex
      if (Math.abs(divisor) < 1e-10) return to
      const t = ((p.x - from.x) * ey - (p.y - from.y) * ex) / divisor
      return { x: from.x + t * dx, y: from.y + t * dy }
    }
    const input = result
    result = []
    let previous = input[input.length - 1]
    for (const current of input) {
      if (inside(current)) { if (!inside(previous)) result.push(cross(previous, current)); result.push(current) }
      else if (inside(previous)) result.push(cross(previous, current))
      previous = current
    }
  }
  const intersection = polygonArea(result)
  return intersection / Math.max(1e-12, polygonArea(a) + polygonArea(b) - intersection)
}
