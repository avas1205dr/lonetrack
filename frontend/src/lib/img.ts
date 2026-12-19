type ImageSource = string | null | undefined

function artworkUrl(src: string) {
  try {
    const url = new URL(src)
    return url.protocol === 'https:' ? url : null
  } catch { return null }
}

// Only rewrite documented provider variants; do not generate URLs on other hosts.
export function thumb(src: ImageSource, px = 400) {
  if (!src) return src
  const url = artworkUrl(src)
  if (!url || !/(?:^|\.)(?:googleusercontent\.com|ggpht\.com)$/i.test(url.hostname)) return src
  const size = Math.max(64, Math.min(1200, Math.round(px)))
  return src.replace(/=w\d+-h\d+(?=[-?#]|$)/, `=w${size}-h${size}`)
}

export function coverCandidates(src: ImageSource, size: number, fullscreen: boolean) {
  if (!src) return []
  if (!fullscreen) return [...new Set([thumb(src, size) ?? src, src])]
  const url = artworkUrl(src)
  let large = thumb(src, 600) ?? src
  if (url && /^i\d+\.sndcdn\.com$/i.test(url.hostname) && /-t500x500\.(?:png|jpe?g|webp)$/i.test(url.pathname)) {
    url.pathname = url.pathname.replace(/-t500x500(?=\.)/i, '-t1080x1080')
    large = url.href
  }
  // Prefer the same artwork rendition already used by the search card if the large one fails.
  return [...new Set([large, thumb(src, 400) ?? src, src, thumb(src, 120) ?? src])]
}
