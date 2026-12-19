type Sample = { session: number; now: number; position: number; rate: number; duration: number; audible: boolean }

/** Counts one substantial listening session, using both the media clock and wall time. */
export function listenMeter() {
  let session = -1
  let previous: Sample | null = null
  let heard = 0
  let counted = false

  const clear = () => { previous = null }

  return {
    clear,
    sample(event: Sample): boolean {
      if (event.session !== session) {
        session = event.session
        previous = null
        heard = 0
        counted = false
      }
      if (!event.audible || counted || !Number.isFinite(event.position) || event.rate <= 0) { clear(); return false }
      const last = previous
      previous = event
      if (!last || !Number.isFinite(event.now) || event.rate !== last.rate) return false
      const elapsed = (event.now - last.now) / 1000
      const progress = (event.position - last.position) / event.rate
      // Exclude seeks/jumps, replay resets, stalls, and sparse background event gaps.
      if (elapsed <= 0 || elapsed > 3 || progress <= 0 || progress > elapsed + .3) return false
      heard += Math.min(elapsed, progress)
      const required = Number.isFinite(event.duration) && event.duration > 0 ? Math.min(25, Math.max(1, event.duration * .45)) : 25
      if (heard < required) return false
      counted = true
      return true
    },
  }
}
