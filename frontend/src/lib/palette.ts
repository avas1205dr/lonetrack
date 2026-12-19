const FALLBACK = 'hsl(8 100% 60%)'
const cache = new Map<string, string>()

function hsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255; g /= 255; b /= 255
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min
  let h = 0
  if (d) {
    h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
    h = (h * 60 + 360) % 360
  }
  return [h, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l]
}

// «Живой» цвет обложки: насыщенные пиксели весят больше, результат делаем ярким для тёмного фона
export async function accentFrom(url?: string | null): Promise<string> {
  if (!url) return FALLBACK
  const hit = cache.get(url)
  if (hit) return hit
  try {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.src = url
    await img.decode()
    const c = document.createElement('canvas')
    c.width = c.height = 24
    const g = c.getContext('2d', { willReadFrequently: true })!
    g.drawImage(img, 0, 0, 24, 24)
    const d = g.getImageData(0, 0, 24, 24).data
    let r = 0, gr = 0, b = 0, w = 0
    for (let i = 0; i < d.length; i += 4) {
      const max = Math.max(d[i], d[i + 1], d[i + 2])
      const sat = (max - Math.min(d[i], d[i + 1], d[i + 2])) / (max || 1)
      const k = sat * sat * (max / 255) + 0.01
      r += d[i] * k; gr += d[i + 1] * k; b += d[i + 2] * k; w += k
    }
    const [h, s, l] = hsl(r / w, gr / w, b / w)
    const out = `hsl(${Math.round(h)} ${s < 0.1 ? 6 : Math.max(75, Math.round(s * 100))}% ${Math.round(Math.min(64, Math.max(54, l * 100)))}%)`
    cache.set(url, out)
    return out
  } catch {
    return FALLBACK
  }
}
