import { useState } from 'react'
import { useSettings } from '../store/settings'
import { useLibrary } from '../store/library'

const COLORS = ['hsl(8 100% 60%)', 'hsl(330 95% 62%)', 'hsl(265 95% 66%)', 'hsl(200 100% 56%)', 'hsl(155 90% 48%)', 'hsl(40 100% 56%)']

function Switch({ on, onChange, label, hint }: { on: boolean; onChange: (v: boolean) => void; label: string; hint: string }) {
  return (
    <div className="setting">
      <span><b>{label}</b><small>{hint}</small></span>
      <button role="switch" aria-checked={on} aria-label={label} className="switch" data-on={on} onClick={() => onChange(!on)}><i /></button>
    </div>
  )
}

export default function Settings() {
  const s = useSettings()
  const clearRecent = useLibrary((l) => l.clearRecent)
  const recentCount = useLibrary((l) => l.recent.length)
  const [sure, setSure] = useState(false)
  return (
    <>
      <h1 className="title">Настройки</h1>
      <p className="note">Настройте внешний вид и управление плеером.</p>
      <h2 className="sub">Оформление</h2>
      <div className="panel glass settings">
        <Switch on={s.motion} onChange={(motion) => s.set({ motion })} label="Анимация фона" hint="Дымные шары. Отключите, если тормозит." />
        <Switch on={s.glow} onChange={(glow) => s.set({ glow })} label="Свечение обложки" hint="Яркий ореол вокруг обложки." />
        <Switch on={s.dynamic} onChange={(dynamic) => s.set({ dynamic })} label="Цвета по обложке" hint="Интерфейс подстраивается под играющий трек." />
        {!s.dynamic && (
          <div className="setting">
            <span><b>Цвет акцента</b><small>Используется, когда цвета по обложке выключены.</small></span>
            <div className="swatches">
              {COLORS.map((c) => <button key={c} className="swatch" data-on={s.accent === c} style={{ background: c }} aria-label={c} onClick={() => s.set({ accent: c })} />)}
            </div>
          </div>
        )}
      </div>
      <h2 className="sub">Плеер</h2>
      <div className="panel glass settings">
        <Switch on={s.wave} onChange={(wave) => s.set({ wave })} label="График на полосе перемотки" hint="Когда выключен, вместо графика отображается обычная полоса." />
        <div className="setting"><span><b>Где найти «Волну»</b><small>В меню трека «⋯» выберите «Волна по треку». Когда очередь закончится, плеер подберёт продолжение сам.</small></span></div>
      </div>
      <h2 className="sub">Данные на устройстве</h2>
      <div className="panel glass settings">
        <div className="setting">
          <span><b>История поиска</b><small>Недавние запросы на странице поиска.</small></span>
          <button className="pill glass" disabled={!recentCount} onClick={clearRecent}>Очистить</button>
        </div>
        <div className="setting">
          <span><b>Сбросить всё</b><small>Любимые, плейлисты, оценки текстов и настройки на этом устройстве.</small></span>
          <button className="pill ghost" onClick={() => { if (sure) { for (const key of ['lonetrack-library', 'lonetrack-settings', 'lonetrack-sound', 'lonetrack-lyrics-feedback', 'lonetrack-disliked']) localStorage.removeItem(key); location.reload() } else setSure(true) }}>
            {sure ? 'Точно сбросить?' : 'Сбросить'}
          </button>
        </div>
      </div>
      <p className="note">Горячие клавиши: пробел играет и ставит на паузу, ← → перематывают на 5 секунд, N и P переключают треки.</p>
    </>
  )
}
