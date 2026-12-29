/** A small picture of the map as the player sees it, for the campaign
 *  library (a few KB as JPEG). Nothing when no map is on screen. */
export function mapThumbnail(): string | undefined {
  if (typeof document === 'undefined') return undefined
  const layers = [...document.querySelectorAll<HTMLCanvasElement>('.map-view canvas')]
  const base = layers[0]
  if (!base || !base.width || !base.height) return undefined
  try {
    const w = 256
    const h = Math.min(160, Math.round((w * base.height) / base.width))
    const t = document.createElement('canvas')
    t.width = w
    t.height = h
    const ctx = t.getContext('2d')
    if (!ctx) return undefined
    ctx.fillStyle = '#0d1117'
    ctx.fillRect(0, 0, w, h)
    // Centred on what is in view, at the map's own proportions.
    const scale = Math.max(w / base.width, h / base.height)
    for (const c of layers) if (c.width) ctx.drawImage(c, (w - c.width * scale) / 2, (h - c.height * scale) / 2, c.width * scale, c.height * scale)
    const url = t.toDataURL('image/jpeg', 0.62)
    return url.length < 70_000 ? url : undefined
  } catch {
    return undefined
  }
}
