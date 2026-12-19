import { useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { usePlayer } from '../store/player'
import { downloadTrack } from '../lib/download'
import { Stroke } from './Icon'

export default function Download() {
  const { cur, trackId, loading } = usePlayer(useShallow((s) => ({ cur: s.queue[s.index], trackId: s.trackId, loading: s.loading })))
  const [busy, setBusy] = useState(false)
  if (!cur) return null
  return (
    <button className="chip glass" data-busy={busy} disabled={!trackId || loading || busy} aria-label="Скачать трек"
      onClick={() => { setBusy(true); void downloadTrack(trackId!, cur).finally(() => setBusy(false)) }}>
      <Stroke><path d="M12 4v11M7 11l5 5 5-5M5 20h14" /></Stroke> {busy ? 'Скачиваю…' : 'Скачать'}
    </button>
  )
}
