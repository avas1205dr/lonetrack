import type { TrackMetadata } from '../api/types'
import { Stroke } from './Icon'

// ЗАГЛУШКА. Когда на бэкенде появится текст (в модели Track уже есть поле lyrics),
// верни здесь массив строк, и панель покажет их вместо заглушки.
function useLyrics(_track: TrackMetadata): { lines: string[] | null } {
  return { lines: null }
}

export default function Lyrics({ track }: { track: TrackMetadata }) {
  const { lines } = useLyrics(track)
  return (
    <div className="lyrics-pane">
      {lines ? (
        <ol className="lines">{lines.map((l, i) => <li key={i}>{l}</li>)}</ol>
      ) : (
        <div className="lyrics-empty">
          <Stroke><path d="M9 18V6l10-2v12" /><circle cx="6.5" cy="18" r="2.5" /><circle cx="16.5" cy="16" r="2.5" /></Stroke>
          <p>Текст этой песни пока недоступен</p>
          <small>Здесь появятся строки, подсвечивающиеся в такт музыке.</small>
        </div>
      )}
    </div>
  )
}
