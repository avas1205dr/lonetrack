import { Link } from 'react-router-dom'
import { useLibrary } from '../store/library'

export default function Profile() {
  const { name, setName, likes, playlists, plays, seconds, recent } = useLibrary()
  const stats = [
    ['Любимых', likes.length], ['Плейлистов', playlists.length], ['Запусков', plays], ['Минут музыки', Math.round(seconds / 60)],
  ] as const
  return (
    <>
      <div className="me detail-hero glass">
        <div className="avatar blob" data-playing="true" aria-hidden>{name.trim()[0]?.toUpperCase() ?? '♪'}</div>
        <div>
          <h1 className="page-kicker">Мой профиль</h1>
          <input className="name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Имя" maxLength={24} />
          <p className="note">Ваш профиль хранится на этом устройстве</p>
        </div>
      </div>
      <h2 className="sub">Моя музыка</h2>
      <div className="stats profile-stats">
        {stats.map(([label, n]) => <div key={label} className="panel glass stat"><b>{n}</b><small>{label}</small></div>)}
      </div>
      <div className="actions"><Link className="pill glass app-link" to="/library">Открыть библиотеку</Link><Link className="pill glass app-link" to="/settings">Настройки</Link></div>
      {recent.length > 0 && (
        <>
          <h2 className="sub">Недавние поиски</h2>
          <div className="recent">{recent.map((r) => <Link key={r} className="chip glass" to={`/search?q=${encodeURIComponent(r)}`}>{r}</Link>)}</div>
        </>
      )}
    </>
  )
}
