import { useEffect, useRef, useState } from 'react'
import { useShallow } from 'zustand/react/shallow'
import {
  BAND_LABELS, ECHO, PRESETS, SURROUND, applyPreset, cycleEcho, cycleSurround, removePreset, resetSound,
  nextPresetName, savePreset, setBand, setOpen, setPreamp, setSpeedPreset, useSound,
} from '../store/sound'
import { Stroke } from './Icon'

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v))

// Вертикальный ползунок полосы (-12…+12 дБ): тяни или стрелки ↑ ↓
function Band({ label, value, disabled, onChange }: { label: string; value: number; disabled: boolean; onChange: (v: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const THUMB = 48
  const fromY = (y: number) => {
    const r = ref.current!.getBoundingClientRect()
    onChange(Math.round(clamp((1 - (y - r.top - THUMB / 2) / (r.height - THUMB)) * 24 - 12, -12, 12)))
  }
  return (
    <div className="band" data-disabled={disabled}>
      <div ref={ref} className="band-track" role="slider" tabIndex={disabled ? -1 : 0} aria-label={`${label} Гц`} aria-valuemin={-12} aria-valuemax={12} aria-valuenow={value}
        onPointerDown={(e) => { if (disabled) return; e.currentTarget.setPointerCapture(e.pointerId); fromY(e.clientY) }}
        onPointerMove={(e) => { if (!disabled && e.buttons) fromY(e.clientY) }}
        onKeyDown={(e) => { if (e.key === 'ArrowUp') onChange(Math.min(12, value + 1)); if (e.key === 'ArrowDown') onChange(Math.max(-12, value - 1)) }}>
        <i style={{ bottom: `calc((100% - ${THUMB}px) * ${(value + 12) / 24})` }} />
      </div>
      <small>{label}</small>
    </div>
  )
}

// Горизонтальный ползунок «Усиление»
function Gain({ value, disabled }: { value: number; disabled: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  const fromX = (x: number) => { const r = ref.current!.getBoundingClientRect(); setPreamp(Math.round(clamp(((x - r.left) / r.width) * 24 - 12, -12, 12))) }
  return (
    <div ref={ref} className="gain" role="slider" tabIndex={disabled ? -1 : 0} aria-label="Усиление" aria-valuemin={-12} aria-valuemax={12} aria-valuenow={value} data-disabled={disabled}
      onPointerDown={(e) => { if (disabled) return; e.currentTarget.setPointerCapture(e.pointerId); fromX(e.clientX) }}
      onPointerMove={(e) => { if (!disabled && e.buttons) fromX(e.clientX) }}
      onKeyDown={(e) => { if (e.key === 'ArrowRight') setPreamp(Math.min(12, value + 1)); if (e.key === 'ArrowLeft') setPreamp(Math.max(-12, value - 1)) }}>
      <i style={{ width: `${((value + 12) / 24) * 100}%` }} />
      <span>Усиление</span><b>{value > 0 ? '+' : ''}{value} дБ</b>
    </div>
  )
}

export default function SoundPanel() {
  const s = useSound(useShallow((x) => ({
    open: x.open, enabled: x.enabled, bands: x.bands, preamp: x.preamp, preset: x.preset, saved: x.saved,
    rate: x.rate, pitch: x.pitch, speedPreset: x.speedPreset, surround: x.surround, echo: x.echo, available: x.available,
  })))
  const [naming, setNaming] = useState(false)
  const [name, setName] = useState('')
  useEffect(() => {
    if (!s.open) return
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    addEventListener('keydown', esc)
    return () => removeEventListener('keydown', esc)
  }, [s.open])
  if (!s.open) return null
  const off = s.available === false // без CORS эквалайзер и эффекты недоступны, скорость работает всегда
  const dis = off || !s.enabled

  return (
    <>
      <div className="sp-backdrop" onPointerDown={() => setOpen(false)} />
      <aside className="sp glass" role="dialog" aria-label="Звук">
        <header>
          <b>Звук</b>
          <button className="icon glass" onClick={() => setOpen(false)} aria-label="Закрыть"><Stroke><path d="M6 6l12 12M18 6L6 18" /></Stroke></button>
        </header>

        <h3>Скорость</h3>
        <div className="chips-row">
          {['Slowed', 'Default', 'Speed', 'Своя'].map((n) => (
            <button key={n} className="chip glass" data-on={s.speedPreset === n} onClick={() => setSpeedPreset(n)}>{n}</button>
          ))}
        </div>
        {s.speedPreset === 'Своя' && (
          <div className="custom-speed">
            <input type="range" min={0.5} max={2} step={0.05} value={s.rate} aria-label="Скорость" style={{ '--p': (s.rate - 0.5) / 1.5 } as React.CSSProperties}
              onChange={(e) => useSound.setState({ rate: Number(e.target.value) })} />
            <b>{s.rate.toFixed(2)}×</b>
            <button className="chip glass" data-on={s.pitch} onClick={() => useSound.setState({ pitch: !s.pitch })}>Менять тональность</button>
          </div>
        )}

        <div className="sp-head">
          <h3>Эквалайзер</h3>
          <span>
            <button className="chip ghost" onClick={resetSound}>Сбросить</button>
            <button role="switch" aria-checked={s.enabled} aria-label="Эквалайзер" className="switch" data-on={s.enabled} onClick={() => useSound.setState({ enabled: !s.enabled })}><i /></button>
          </span>
        </div>
        {off && <p className="note">Эквалайзер недоступен: сервер файлов не разрешает обработку звука (CORS). Скорость работает.</p>}
        <div className="chips-row">
          {[...Object.keys(PRESETS), ...s.saved.map((x) => x.name)].map((n) => (
            <span key={n} className="chip glass preset" data-on={s.preset === n}>
              <button onClick={() => applyPreset(n)} disabled={dis}>{n}</button>
              {s.saved.some((x) => x.name === n) && <button className="x" aria-label="Удалить пресет" onClick={() => removePreset(n)}>×</button>}
            </span>
          ))}
        </div>
        <div className="bands">
          {BAND_LABELS.map((l, i) => <Band key={l} label={l} value={s.bands[i]} disabled={dis} onChange={(v) => setBand(i, v)} />)}
        </div>
        <Gain value={s.preamp} disabled={dis} />

        <h3>Пространство</h3>
        <button className="rowval" disabled={dis} onClick={cycleSurround}><span>Звук по кругу</span><b>{SURROUND[s.surround][0]}</b></button>
        <button className="rowval" disabled={dis} onClick={cycleEcho}><span>Эхо</span><b>{ECHO[s.echo][0]}</b></button>
        {naming && !dis ? (
          <form className="rowval save naming" onSubmit={(e) => { e.preventDefault(); savePreset(name); setNaming(false); setName('') }}>
            <input autoFocus value={name} maxLength={20} placeholder={nextPresetName(s.saved)} aria-label="Название пресета"
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setNaming(false) } }} />
            <button className="pill">Сохранить</button>
          </form>
        ) : (
          <button className="rowval save" disabled={dis} onClick={() => setNaming(true)}>
            <Stroke><path d="M7 4h10v16l-5-4-5 4z" /></Stroke><span>Запомнить как пресет</span>
          </button>
        )}
      </aside>
    </>
  )
}
