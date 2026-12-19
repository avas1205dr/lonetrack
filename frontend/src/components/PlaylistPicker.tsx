import { useEffect, useRef, useState } from 'react'
import type { TrackMetadata } from '../api/types'
import { keyOf, useLibrary } from '../store/library'
import { Stroke } from './Icon'

// Окно «В плейлист»: отметить существующие плейлисты или создать новый сразу с этим треком
export default function PlaylistPicker({ open, onClose, track }: { open: boolean; onClose: () => void; track: TrackMetadata }) {
  const ref = useRef<HTMLDialogElement>(null)
  const { playlists, addPlaylist, addToPlaylist, removeFromPlaylist } = useLibrary()
  const [name, setName] = useState('')
  const k = keyOf(track)

  useEffect(() => {
    const d = ref.current!
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog ref={ref} className="lyrics glass picker" onClose={onClose} onClick={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div className="lyrics-body">
        <header>
          <span><b>В плейлист</b><small>{track.name}</small></span>
          <button className="icon glass" onClick={onClose} aria-label="Закрыть"><Stroke><path d="M6 6l12 12M18 6L6 18" /></Stroke></button>
        </header>
        <ul className="plist">
          {playlists.map((p) => {
            const has = p.tracks.some((t) => keyOf(t) === k)
            return (
              <li key={p.id}>
                <button className="qrow plrow" data-active={has} onClick={() => (has ? removeFromPlaylist(p.id, k) : addToPlaylist(p.id, track))}>
                  <span><b>{p.name}</b><small>{p.tracks.length} треков</small></span>
                  <em>{has ? '✓' : '+'}</em>
                </button>
              </li>
            )
          })}
          {!playlists.length && <p className="note">Плейлистов пока нет. Создайте первый ниже.</p>}
        </ul>
        <form className="newpl" onSubmit={(e) => { e.preventDefault(); addPlaylist(name, track); setName('') }}>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Новый плейлист" aria-label="Название плейлиста" />
          <button className="pill">Создать и добавить</button>
        </form>
      </div>
    </dialog>
  )
}
