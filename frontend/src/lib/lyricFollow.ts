/** Keep the app and document fixed; move only the lyric viewport. */
export function createLyricFollow() {
  let frame: number | null = null
  let destination: number | null = null

  function stop() {
    if (frame !== null) cancelAnimationFrame(frame)
    frame = null
    destination = null
  }

  return {
    stop,
    move(view: HTMLElement, top: number, reduced: boolean) {
      const target = Math.max(0, Math.min(top, view.scrollHeight - view.clientHeight))
      if (frame !== null && destination !== null && Math.abs(destination - target) < 1 && !reduced) return
      stop()
      const from = view.scrollTop
      if (reduced || Math.abs(target - from) < 2) {
        view.scrollTop = target
        return
      }
      destination = target
      const start = performance.now()
      const step = (now: number) => {
        const part = Math.max(0, Math.min(1, (now - start) / 270))
        const eased = 1 - (1 - part) ** 2.8
        view.scrollTop = from + (target - from) * eased
        if (part < 1) frame = requestAnimationFrame(step)
        else { frame = null; destination = null }
      }
      frame = requestAnimationFrame(step)
    },
  }
}
