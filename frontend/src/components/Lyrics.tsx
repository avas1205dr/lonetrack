import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { TrackMetadata } from '../api/types'
import { getChoice, lyricsFingerprint, lookupLyrics, resetChoices, savedLyrics, searchLyrics, setChoice, titleOnlyLyrics, widerLyrics } from '../api/lyrics'
import { cleanTrackTitle, uploadedRecording, versions } from '../lib/musicMatch'
import { createLyricFollow } from '../lib/lyricFollow'
import { songLineAt, type LyricsBody } from '../lib/lrc'
import { seek } from '../lib/audio'
import { fmt } from '../lib/time'
import { usePlayer } from '../store/player'

const storageKey = 'lonetrack-lyrics-feedback'
type Feedback = { yes?: number; no: number[] }

function readFeedback(key: string): Feedback {
  try {
    const value = JSON.parse(localStorage.getItem(storageKey) ?? '{}')?.[key]
    return { yes: Number.isSafeInteger(value?.yes) ? value.yes : undefined, no: Array.isArray(value?.no) ? value.no.filter(Number.isSafeInteger).slice(-30) : [] }
  } catch { return { no: [] } }
}

function TimedLyrics({ body }: { body: Extract<LyricsBody, { kind: 'synced' }> }) {
  const [following, setFollowing] = useState(true)
  const pane = useRef<HTMLDivElement>(null)
  const [motion] = useState(createLyricFollow)
  const followEnabled = useRef(true)
  const finger = useRef<number | null>(null)
  const active = usePlayer((s) => songLineAt(body.lines, s.time))
  const canSeek = usePlayer((s) => !s.loading && s.trackId !== null)

  const centerLine = useCallback((index: number) => {
    const view = pane.current
    const row = view?.querySelector<HTMLElement>(`[data-line="${index}"]`)
    if (!view) return
    const target = row ? view.scrollTop + row.getBoundingClientRect().top - view.getBoundingClientRect().top -
      Math.max(0, (view.clientHeight - row.offsetHeight) / 2) : 0
    motion.move(view, target, matchMedia('(prefers-reduced-motion: reduce)').matches)
  }, [motion])

  useEffect(() => { if (following && followEnabled.current) centerLine(active) }, [active, following, centerLine])
  useEffect(() => () => motion.stop(), [motion])
  const pause = () => { followEnabled.current = false; motion.stop(); setFollowing(false) }
  const resume = () => { followEnabled.current = true; setFollowing(true); centerLine(active) }
  const goTo = (at: number) => {
    if (!canSeek) return
    const end = usePlayer.getState().queue[usePlayer.getState().index]?.duration_seconds
    seek(end && end > 0 ? Math.min(at, Math.max(0, end - 0.1)) : at)
    followEnabled.current = true
    setFollowing(true)
    centerLine(songLineAt(body.lines, usePlayer.getState().time))
  }

  function scrollKeys(event: KeyboardEvent<HTMLDivElement>) {
    const view = pane.current
    if (!view || event.altKey || event.ctrlKey || event.metaKey || (event.code === 'Space' && event.target !== view)) return
    const delta = ({ ArrowDown: 48, ArrowUp: -48, PageDown: view.clientHeight * .85, PageUp: -view.clientHeight * .85,
      Home: -view.scrollHeight, End: view.scrollHeight, Space: view.clientHeight * (event.shiftKey ? -.85 : .85) })[event.code]
    if (delta === undefined) return
    event.preventDefault()
    event.stopPropagation()
    pause()
    view.scrollTop += delta
  }

  return <>
    {!following && <div className="lyric-follow">
      <button className="chip glass" onClick={resume}>К текущей строке</button>
    </div>}
    <div className="lyric-scroll lyric-sync" data-follow={following} ref={pane} tabIndex={0} role="region" aria-label="Синхронизированный текст"
      onWheel={pause} onKeyDown={scrollKeys}
      onTouchStart={(event) => { event.stopPropagation(); finger.current = event.touches[0]?.clientY ?? null }}
      onTouchMove={(event) => {
        if (finger.current !== null && Math.abs(event.touches[0].clientY - finger.current) > 5) pause()
      }}
      onTouchEnd={(event) => { event.stopPropagation(); finger.current = null }} onTouchCancel={() => { finger.current = null }}
      onPointerDown={(event) => {
        if (event.pointerType === 'mouse' && event.target === event.currentTarget) pause()
      }}>
      <ol className="lyric-lines">
        {body.lines.map(({ at, text }, index) => <li key={at}>
          <button type="button" className="lyric-line" data-line={index} data-distance={Math.abs(index - active) <= 2 ? 'near' : 'far'} aria-current={index === active ? 'true' : undefined}
            disabled={!canSeek} onClick={() => goTo(at)} title={`Перемотать на ${fmt(at)}`}>
            <span>{text}</span>
          </button>
        </li>)}
      </ol>
    </div>
  </>
}

function Results({ track, trackKey }: { track: TrackMetadata; trackKey: string }) {
  const [feedback, setFeedback] = useState(() => readFeedback(trackKey))
  const key = [trackKey, track.name, track.artist_name, track.album_name, track.duration_seconds]
  const client = useQueryClient()
  const choiceKey = ['lyrics-choice', trackKey]
  const choice = useQuery({ queryKey: choiceKey, queryFn: ({ signal }) => getChoice(track, signal), retry: false, refetchOnWindowFocus: false })
  const storedId = choice.data?.record_id ?? null
  const rejected = new Set([...feedback.no, ...(choice.data?.rejected ?? [])])
  const saved = useQuery({ queryKey: ['lyrics-saved', trackKey, storedId], queryFn: ({ signal }) => savedLyrics(storedId!, track, signal),
    enabled: storedId !== null, retry: false, staleTime: 30 * 60_000, refetchOnWindowFocus: false })
  const maySearch = storedId === null && (choice.isSuccess || choice.isError)
  const change = useMutation({ mutationFn: (command: { id: number; reject: boolean } | null) => command
    ? setChoice(track, command.id, command.reject) : resetChoices(track), onSuccess: (value) => client.setQueryData(choiceKey, value) })
  const credit = uploadedRecording(track.name)
  const hasMetadata = Boolean(track.name.trim() && (credit?.artist || track.artist_name.trim()))
  const cleanTitle = cleanTrackTitle(credit?.title ?? track.name)
  const hasCleanVariant = !!cleanTitle && cleanTitle !== (credit?.title ?? track.name).trim() && !versions(track.name).split(',').some((tag) => ['slowed', 'speed', 'reverb'].includes(tag))
  const search = useQuery({ queryKey: ['lyrics-search', ...key], queryFn: ({ signal }) => searchLyrics(track, signal),
    enabled: hasMetadata && maySearch, staleTime: 30 * 60_000, gcTime: 30 * 60_000, retry: false, refetchOnWindowFocus: false })
  const hasFreshLocal = (search.data ?? []).some((item) => !rejected.has(item.id))
  const relaxed = useQuery({ queryKey: ['lyrics-relaxed', ...key], queryFn: ({ signal }) => searchLyrics(track, signal, true),
    enabled: hasMetadata && maySearch && search.isSuccess && !hasFreshLocal && hasCleanVariant, staleTime: 30 * 60_000,
    gcTime: 30 * 60_000, retry: false, refetchOnWindowFocus: false })
  const variants = [...(search.data ?? [])]
  for (const candidate of relaxed.data ?? []) {
    if (!variants.some((item) => item.id === candidate.id || lyricsFingerprint(item) === lyricsFingerprint(candidate))) variants.push(candidate)
  }
  const eligible = variants.filter((item) => !rejected.has(item.id))
  const fallback = useQuery({ queryKey: ['lyrics-exact', ...key], queryFn: ({ signal }) => lookupLyrics(track, signal),
    enabled: hasMetadata && maySearch && search.isSuccess && (relaxed.isSuccess || !hasCleanVariant) && eligible.length === 0, staleTime: 30 * 60_000, gcTime: 30 * 60_000,
    retry: false, refetchOnWindowFocus: false })
  const alternate = fallback.data && !rejected.has(fallback.data.id) &&
    !variants.some((item) => lyricsFingerprint(item) === lyricsFingerprint(fallback.data!)) ? fallback.data : null
  const wider = useQuery({ queryKey: ['lyrics-wider', ...key], queryFn: ({ signal }) => widerLyrics(track, signal),
    enabled: hasMetadata && maySearch && fallback.isSuccess && !eligible.length && !alternate, retry: false,
    staleTime: 30 * 60_000, gcTime: 30 * 60_000, refetchOnWindowFocus: false })
  const additional = wider.data?.find((item) => !rejected.has(item.id) &&
    !variants.some((known) => known.id === item.id || lyricsFingerprint(known) === lyricsFingerprint(item)))
  const approximate = useQuery({ queryKey: ['lyrics-title-only', ...key], queryFn: ({ signal }) => titleOnlyLyrics(track, signal),
    enabled: maySearch && !!track.name.trim() && (!hasMetadata || wider.isSuccess || wider.isError || search.isError || relaxed.isError || fallback.isError) &&
      !eligible.length && !alternate && !additional, retry: false, staleTime: 30 * 60_000, gcTime: 30 * 60_000, refetchOnWindowFocus: false })
  const titleMatch = approximate.data?.find((item) => !rejected.has(item.id) &&
    ![...variants, ...(wider.data ?? [])].some((known) => known.id === item.id || lyricsFingerprint(known) === lyricsFingerprint(item)))
  const current = storedId !== null ? saved.data : eligible.find((item) => item.id === feedback.yes) ?? eligible[0] ?? alternate ?? additional ?? titleMatch
  const busy = choice.isPending || (storedId !== null ? saved.isFetching : hasMetadata &&
    (search.isFetching || (!current && (relaxed.isFetching || fallback.isFetching || wider.isFetching || approximate.isFetching)))) || (!current && approximate.isFetching)
  const error = storedId !== null ? saved.error : search.error ?? (!current && !eligible.length ? relaxed.error ?? fallback.error ?? approximate.error ?? (approximate.isSuccess ? null : wider.error) : null)
  const confirmed = storedId !== null && current?.id === storedId
  const [actionError, setActionError] = useState('')
  const changeChoice = async (command: { id: number; reject: boolean } | null) => {
    setActionError('')
    if (command && !command.reject && current) client.setQueryData(['lyrics-saved', trackKey, command.id], current)
    try {
      await change.mutateAsync(command)
      if (!command) update({ no: [] })
    } catch { setActionError('Не удалось сохранить выбор. Попробуйте ещё раз.') }
  }

  const update = (value: Feedback) => {
    setFeedback(value)
    try {
      const current = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
      const entries = Object.entries(current && typeof current === 'object' ? current : {}).filter(([key]) => key !== trackKey).slice(-99)
      localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries([...entries, [trackKey, value]])))
    } catch { /* feedback still works for the open player */ }
  }

  return <section className="lyrics-pane lyric-results" aria-label="Текст песни">
    {busy && !current && <p className="note" role="status">{storedId !== null ? 'Загружаю выбранный текст…' : wider.isFetching ? 'Проверяю другие варианты записи…' : 'Ищу текст песни…'}</p>}
    {error && !current && <div><p className="note" role="status">{error.message}</p><button className="chip glass" onClick={() => {
      if (storedId !== null) void saved.refetch()
      else if (search.isError) void search.refetch()
      else if (relaxed.isError) void relaxed.refetch()
      else if (approximate.isError) void approximate.refetch()
      else if (wider.isError) void wider.refetch()
      else void fallback.refetch()
    }}>Повторить поиск</button></div>}
    {!busy && !error && !current && <div>
      <p className="note" role="status">{!hasMetadata ? 'Для поиска нужны название и исполнитель.' : rejected.size ? 'Доступные варианты уже отклонены или новых совпадений нет.' : 'Для этой записи текст не найден.'}</p>
      {rejected.size > 0 && storedId === null && <button className="chip glass" disabled={change.isPending} onClick={() => void changeChoice(null)}>Сбросить оценки и показать варианты</button>}
    </div>}
    {actionError && <p className="note" role="status">{actionError}</p>}
    {storedId !== null && !current && !busy && <button className="chip ghost" disabled={change.isPending} onClick={() => void changeChoice({ id: storedId, reject: true })}>Текст не совпадает</button>}
    {current && <article className="lyric-candidate">
      {current.baseWords && <p className="note" role="status">Текст оригинала, без синхронизации с этой версией.</p>}
      {current.uncertain && !confirmed && <p className="note" role="status">Возможное совпадение по названию и длительности: {current.artistName}. Проверьте текст перед подтверждением.</p>}
      {current.body.kind === 'synced' ? <TimedLyrics key={current.id} body={current.body} /> :
        <div key={current.id} className="lyric-scroll lyric-plain" tabIndex={0} role="region" aria-label="Текст без таймкодов" onTouchStart={(event) => event.stopPropagation()} onTouchEnd={(event) => event.stopPropagation()} onKeyDown={(event) => {
          if (['Space', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.code)) event.stopPropagation()
        }}>{current.body.text}</div>}
      <div className="lyrics-feedback" aria-label="Оценка текста">
        {!confirmed && <button className="chip glass" disabled={change.isPending} onClick={() => void changeChoice({ id: current.id, reject: false })}>{change.isPending ? 'Сохраняю…' : 'Совпадает'}</button>}
        <button className={confirmed ? 'chip ghost' : 'chip glass'} disabled={change.isPending} onClick={() => {
          if (confirmed) void changeChoice({ id: current.id, reject: true })
          else update({ ...feedback, yes: undefined, no: [...feedback.no, current.id] })
        }}>{confirmed ? 'Текст не совпадает' : 'Не тот текст'}</button>
      </div>
    </article>}
  </section>
}

export default function Lyrics({ track }: { track: TrackMetadata }) {
  const key = `${track.source}:${track.external_id}`
  return <Results key={key} track={track} trackKey={key} />
}
