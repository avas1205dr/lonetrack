import { NavLink } from 'react-router-dom'
import type { ReactNode } from 'react'
import { Stroke } from './Icon'

const ITEMS: { to: string; label: string; icon: ReactNode }[] = [
  { to: '/', label: 'Главная', icon: <path d="M3 11l9-7 9 7M5 10v10h14V10M10 20v-6h4v6" /> },
  { to: '/search', label: 'Поиск', icon: <><circle cx="11" cy="11" r="6" /><path d="M16 16l4 4" /></> },
  { to: '/library', label: 'Библиотека', icon: <><circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="2.5" /></> },
  { to: '/profile', label: 'Профиль', icon: <><circle cx="12" cy="8" r="4" /><path d="M4 20c1-4 4-6 8-6s7 2 8 6" /></> },
  { to: '/settings', label: 'Настройки', icon: <><path d="M4 7h10M18 7h2M4 17h2M10 17h10" /><circle cx="16" cy="7" r="2" /><circle cx="8" cy="17" r="2" /></> },
]

// На компьютере это левая панель, на телефоне нижняя вкладочная панель
export default function Nav() {
  return (
    <nav className="nav glass" aria-label="Разделы">
      {ITEMS.map((i) => (
        <NavLink key={i.to} to={i.to} end className="nav-link">
          <Stroke>{i.icon}</Stroke>
          <span>{i.label}</span>
        </NavLink>
      ))}
    </nav>
  )
}
