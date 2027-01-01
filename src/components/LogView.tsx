import { useEffect, useMemo, useRef, useState } from 'preact/hooks'
import type { ActiveWorkout, LoggedExercise, LoggedSet, Workout } from '../types'
import { ConversionInProgressError, finishWorkout, getState, saveMesocycle, setActive as storeSetActive, uid, upsertWorkout, useStore } from '../store'
import { DEFAULT_QUICK_WORKOUT_NAME, isQuickWorkout, startQuickWorkout } from '../quickWorkout'
import { swapInPlan } from '../planSwap'
import { sync } from '../sync'
import { dropboxConfigured } from '../dropbox'
import { buildSkippedWorkout, generateWorkoutExercises, mesoPosition, muscleGroupName } from '../mesoEngine'
import {
  JOINT_PAIN_OPTIONS,
  PUMP_OPTIONS,
  SORENESS_OPTIONS,
  WORKLOAD_OPTIONS,
  phaseAnswered,
  phaseReached,
  phaseSummary,
  phaseUntouched,
  type CheckinPhase,
} from '../checkin'
import { Checkin } from './Checkin'
import { emptyPlannedExercises, prepareWorkoutForFinish, skipExercise, unskipExercise } from '../skipExercise'
import { SkipReasonDialog } from './SkipReason'
import { ExercisePicker, emptyExercise } from './ExercisePicker'
import { LogCalendar } from './LogCalendar'
import { NextDays } from './NextDays'
import { RestTimer } from './RestTimer'
import { armRestAlert, type AlertOutcome } from '../restAlert'
import { restDone, subscribeRestDone } from '../restWatch'
import { localDate, localDateDaysAgo } from '../dates'
import { isCompletedSet, isScoringWorkout } from '../records'
import { dayMarkers } from '../calendar'
import { exerciseHistory, weightsFilledForward, allSetsDone, adjustedRepsTarget, parseNumberDraft, shownDraft, shownReps, shownWeight } from '../setEntry'
import { activeCoachAdjustment, applyCoachAdjustments, guessNextTargets, mergeGuesses, revertExerciseToBaseline } from '../predictions'
import { clearCoachAdjustment, clearCoachAdjustments, loadCoachAdjustments, loadGuesses, saveGuesses } from '../targetStore'
import { refineGuesses } from '../coachPredict'

const PHASES: CheckinPhase[] = ['start', 'end']
const checkinKey = (exId: string, phase: CheckinPhase) => `${exId}:${phase}`

/** The one channel that always arrives. A chime can be blocked by autoplay policy and a buzz
 *  can be swallowed by the platform, so when neither got through the timer status says so instead of
 *  implying the rest quietly ended on its own. */
function restDoneStatus(o: AlertOutcome): string {
  if (o.sound === 'played') return 'Rest done 💪'
  if (o.vibration === 'sent') return 'Rest done 💪 — buzz only, no sound here'
  return 'Rest done 💪 — no sound or buzz on this device'
}

export function LogView() {
  const { active, settings, workouts, mesocycles } = useStore()
  const [picker, setPicker] = useState<'add' | number | null>(null)
  const [historyId, setHistoryId] = useState<string | null>(null)
  const [skipPrompt, setSkipPrompt] = useState<null | { kind: 'day' } | { kind: 'exercise'; id: string } | { kind: 'finish' }>(null)
  const weightBefore = useRef<number | null>(null)
  // Text being typed in a weight field, keyed by exercise and set, so "12." survives until the next digit.
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const setDraft = (key: string, text: string | undefined) =>
    setDrafts((d) => {
      const next = { ...d }
      if (text == null) delete next[key]
      else next[key] = text
      return next
    })
  const [tick, setTick] = useState(0)
  const [toast, setToast] = useState('')
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  const [checkinDismissed, setCheckinDismissed] = useState<Record<string, true>>({})
  const [checkinOpen, setCheckinOpen] = useState<string | null>(null)
  const [coachNoteOpen, setCoachNoteOpen] = useState<string | null>(null)
  const [coachVersion, setCoachVersion] = useState(0)
  const [weightAsk, setWeightAsk] = useState<null | { exIdx: number; setIdx: number; name: string }>(null)
  const [weightDraft, setWeightDraft] = useState('')
  const [weightError, setWeightError] = useState('')

  const activeMeso = mesocycles.find((m) => m.status === 'active' && !m.imported) ?? null
  const activeMesoForWorkout = active?.mesoId
    ? (mesocycles.find((m) => m.id === active.mesoId && !m.deleted) ?? null)
    : null
  const baselineTargets = useMemo(() => {
    if (!activeMesoForWorkout) return {}
    const live = guessNextTargets({ workouts, finished: null, meso: activeMesoForWorkout, unit: settings.units })
    return mergeGuesses(live, loadGuesses())
  }, [activeMesoForWorkout, workouts, settings.units, active?.id])
  const coachAdjustments = useMemo(() => {
    void coachVersion
    return loadCoachAdjustments()
  }, [active?.id, coachVersion])

  // A dismissed check-in stays dismissed only while its phase still applies. Unchecking every
  // set re-arms the soreness question; unchecking or adding a set re-arms the pump one.
  useEffect(() => {
    if (!active) return
    const reached = (key: string) => {
      const [id, phase] = [key.slice(0, key.lastIndexOf(':')), key.slice(key.lastIndexOf(':') + 1) as CheckinPhase]
      const ex = active.exercises.find((e) => e.id === id)
      return !!ex && phaseReached(ex, phase)
    }
    setCheckinDismissed((d) => {
      const stale = Object.keys(d).filter((k) => !reached(k))
      if (!stale.length) return d
      const next = { ...d }
      for (const k of stale) delete next[k]
      return next
    })
    if (checkinOpen && !reached(checkinOpen)) setCheckinOpen(null)
  }, [active, checkinOpen])

  useEffect(() => {
    const iv = setInterval(() => setTick((n) => n + 1), 1000)
    return () => clearInterval(iv)
  }, [])

  const restLeft = useMemo(() => {
    void tick
    if (!active?.restEndsAt) return 0
    return Math.max(0, Math.ceil((active.restEndsAt - Date.now()) / 1000))
  }, [active, tick])

  /** The expiry itself — the alert, and clearing the stored deadline — belongs to
   *  `restWatch`, which keeps running while this view is unmounted. All this does is paint
   *  the outcome of the last rest that ran out, which is still worth reading on return from
   *  another tab, especially when neither the chime nor the buzz could be delivered.
   *
   *  `subscribeRestDone` delivers whatever is already recorded as it attaches, which covers a
   *  rest that runs out between this render and this effect — the ordinary case when the app
   *  opens on a deadline that has only just passed. */
  const [done, setDone] = useState(restDone())
  useEffect(() => subscribeRestDone(() => setDone(restDone())), [])
  const restStatus = done ? restDoneStatus(done.outcome) : ''

  const elapsed = useMemo(() => {
    void tick
    if (!active) return 0
    return Math.floor((Date.now() - active.startedAt) / 60000)
  }, [active, tick])

  /** One timer, not one per toast, so a new message gets its full display time. */
  const toastTimer = useRef(0)
  function showToast(message: string) {
    setToast(message)
    clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 2500) as unknown as number
  }

  /** Active-workout edits are refused while a unit conversion runs; say so instead of dropping them silently. */
  function setActive(next: ActiveWorkout | null) {
    try {
      storeSetActive(next)
    } catch (e) {
      if (!(e instanceof ConversionInProgressError)) throw e
      showToast(`Change not saved: ${e.message}`)
    }
  }

  /** Reads the live store rather than the render-time `active`. Two patches in one
   *  handler both build from the same snapshot otherwise, and the second silently
   *  discards the first — `active` only refreshes on the next render. */
  function patch(fn: (a: ActiveWorkout) => ActiveWorkout) {
    const cur = getState().active
    if (!cur) return
    setActive(fn(cur))
  }

  function startQuick() {
    setActive(startQuickWorkout(uid(), localDate(), Date.now()))
  }

  function pickExercise(name: string, keep: boolean) {
    if (picker === 'add') {
      patch((a) => ({ ...a, exercises: [...a.exercises, emptyExercise(name)] }))
    } else if (typeof picker === 'number') {
      const idx = picker
      // A swap changes which lift occupies this slot, nothing else: anything already
      // logged into it, its note, and its prescription all stay. Replacing the whole
      // exercise silently threw away completed sets with no undo.
      // "Keep in plan" also replaces the slot in the mesocycle for its remaining weeks.
      // The slot gets a new id, and today's exercise moves to it, so today counts as
      // the first session of the new exercise and the old one's history stays apart.
      const current = active?.exercises[idx]
      const meso = current?.templateExerciseId && active?.mesoId
        ? (mesocycles.find((m) => m.id === active.mesoId && !m.deleted) ?? null)
        : null
      const newSlotId = uid()
      const planned = keep && meso && current?.templateExerciseId
        ? swapInPlan(meso, current.templateExerciseId, name, newSlotId, Date.now())
        : null
      if (planned) saveMesocycle(planned)
      patch((a) => ({
        ...a,
        exercises: a.exercises.map((e, i) =>
          i !== idx ? e : planned ? { ...e, name, templateExerciseId: newSlotId } : { ...e, name },
        ),
      }))
    }
    setPicker(null)
  }

  function patchSet(exIdx: number, setIdx: number, s: Partial<LoggedSet>) {
    patch((a) => {
      const exercises = a.exercises.map((ex, i) =>
        i !== exIdx
          ? ex
          : { ...ex, sets: ex.sets.map((set, j) => (j !== setIdx ? set : { ...set, ...s })) },
      )
      return { ...a, exercises }
    })
  }

  /** The field already holds the typed weight. Spreading it waits until the edit is
   *  committed (blur or Enter), and a cleared field stays on this set alone. */
  function commitWeight(exIdx: number, setIdx: number) {
    const previous = weightBefore.current
    patch((a) => {
      const ex = a.exercises[exIdx]
      if (!ex) return a
      const sets = weightsFilledForward(ex.sets, setIdx, previous)
      if (sets === ex.sets) return a
      return { ...a, exercises: a.exercises.map((e, i) => (i === exIdx ? { ...e, sets } : e)) }
    })
  }

  /** One top set per exercise: marking a set clears the label from any other set. */
  function toggleTopSet(exIdx: number, setIdx: number) {
    patch((a) => ({
      ...a,
      exercises: a.exercises.map((ex, i) => {
        if (i !== exIdx) return ex
        const makeTop = ex.sets[setIdx]?.kind !== 'top'
        return {
          ...ex,
          sets: ex.sets.map((s, j) => {
            const { kind: _kind, ...rest } = s
            return j === setIdx && makeTop ? { ...rest, kind: 'top' as const } : rest
          }),
        }
      }),
    }))
  }

  function patchExercise(exIdx: number, e: Partial<LoggedExercise>) {
    patch((a) => ({ ...a, exercises: a.exercises.map((ex, i) => (i !== exIdx ? ex : { ...ex, ...e })) }))
  }

  function removeSet(exIdx: number, setIdx: number) {
    const ex = getState().active?.exercises[exIdx]
    if (!ex) return
    const sets = ex.sets.filter((_, j) => j !== setIdx)
    patch((a) => ({
      ...a,
      exercises: a.exercises.map((item, i) => (i !== exIdx ? item : { ...item, sets })),
    }))
    if (allSetsDone({ ...ex, sets })) setCheckinOpen(checkinKey(ex.id, 'end'))
  }

  /** Marking done and starting the rest timer are one write: as two they raced, and
   *  the timer patch overwrote the `done` flag with the pre-tap value. */
  function markSetDone(exIdx: number, setIdx: number, done: boolean, weight?: number) {
    const exercise = getState().active?.exercises[exIdx]
    if (!exercise?.sets[setIdx]) return
    if (done) armRestAlert()
    // Target reps are only a placeholder until the set is checked, so checking it writes
    // that number down. Typed reps are kept as they are.
    const fill = (s: LoggedSet): LoggedSet => {
      const reps = done && s.reps == null ? shownReps(s) : null
      return { ...s, done, ...(weight != null ? { weight } : {}), ...(reps != null ? { reps } : {}) }
    }
    const sets = exercise.sets.map((s, j) => (j === setIdx ? fill(s) : s))
    patch((a) => ({
      ...a,
      exercises: a.exercises.map((ex, i) => (i !== exIdx ? ex : { ...ex, sets })),
      ...(done ? { restEndsAt: Date.now() + settings.restSeconds * 1000, restTotal: settings.restSeconds } : null),
    }))
    if (!done) return
    // The last set outranks the first when they are the same tap: pump and workload are the
    // questions about the whole exercise.
    if (allSetsDone({ ...exercise, sets })) setCheckinOpen(checkinKey(exercise.id, 'end'))
    else if (!exercise.sets.some((s) => s.done) && !phaseAnswered(exercise, 'start')) {
      setCheckinOpen(checkinKey(exercise.id, 'start'))
    }
  }

  function completeSet(exIdx: number, setIdx: number) {
    const exercise = getState().active?.exercises[exIdx]
    const set = exercise?.sets[setIdx]
    if (!exercise || !set) return
    const done = !set.done
    if (!done) {
      markSetDone(exIdx, setIdx, false)
      return
    }
    const shown = shownWeight(set)
    if (shown == null) {
      setWeightAsk({ exIdx, setIdx, name: exercise.name })
      setWeightDraft('')
      setWeightError('')
      return
    }
    // A typed weight is already stored. A suggested weight is only a placeholder until
    // the set is checked, so checking it writes that number down.
    markSetDone(exIdx, setIdx, true, set.weight == null ? shown : undefined)
  }

  function confirmAskedWeight() {
    if (!weightAsk) return
    const n = parseNumberDraft(weightDraft)
    if (n == null) {
      setWeightError('Enter a weight')
      return
    }
    markSetDone(weightAsk.exIdx, weightAsk.setIdx, true, n)
    setWeightAsk(null)
  }

  function undoCoachAdjustment(
    exIdx: number,
    name: string,
    baseline: { weight: number | null; reps: number | null } | null,
  ) {
    clearCoachAdjustment(name)
    setCoachVersion((v) => v + 1)
    setCoachNoteOpen((cur) => (cur === getState().active?.exercises[exIdx]?.id ? null : cur))
    patch((a) => ({
      ...a,
      exercises: a.exercises.map((e, i) => (i === exIdx ? revertExerciseToBaseline(e, baseline) : e)),
    }))
  }

  async function saveFinished(finished: Workout) {
    // The active workout is cleared only after the history write is committed; on failure it stays.
    const err = await finishWorkout(finished)
    if (err) {
      showToast(`Workout not saved: ${err}`)
      return
    }
    setConfirmDiscard(false)
    showToast(finished.status === 'skipped' ? 'Day skipped' : 'Workout saved ✓')
    if (dropboxConfigured(settings)) sync()
    if (finished.status === 'skipped') return
    const state = getState()
    const meso = finished.mesoId ? (state.mesocycles.find((m) => m.id === finished.mesoId && !m.deleted) ?? null) : null
    // Staleness: clear any old Coach adjustment for exercises just performed before writing
    // the new Baseline target and (optionally) asking the coach to refine it.
    const performedNames = finished.exercises
      .filter((ex) => !ex.skipReason && ex.sets.some(isCompletedSet))
      .map((ex) => ex.name)
    clearCoachAdjustments(performedNames)
    // A Quick workout has no meso, but its exercises still get next-time guesses.
    const guesses = guessNextTargets({ workouts: state.workouts, finished, meso, unit: settings.units })
    saveGuesses(guesses)
    if (settings.ai?.apiKey) void refineGuesses(settings.ai, state.workouts, finished, meso, settings.units, guesses)
  }

  function commitFinish(base: ActiveWorkout, skipEmptyReason?: string) {
    const finished = prepareWorkoutForFinish(base, Date.now(), skipEmptyReason)
    if (!finished) {
      setActive(null)
      setConfirmDiscard(false)
      showToast('Nothing logged — workout discarded')
      return
    }
    void saveFinished(finished)
  }

  function finish() {
    if (!active) return
    if (emptyPlannedExercises(active).length > 0) {
      setSkipPrompt({ kind: 'finish' })
      return
    }
    commitFinish(active)
  }

  function skipMesoDay(reason: string) {
    if (!activeMeso || getState().active) return
    const pos = mesoPosition(activeMeso, getState().workouts)
    const day = activeMeso.days[pos.dayIndex]
    if (!day) return
    upsertWorkout(buildSkippedWorkout(activeMeso, pos, Date.now(), uid(), reason))
    showToast('Day skipped')
    if (dropboxConfigured(settings)) sync()
  }

  function applySkip(reason: string) {
    const prompt = skipPrompt
    setSkipPrompt(null)
    if (!prompt) return
    if (prompt.kind === 'day') {
      skipMesoDay(reason)
      return
    }
    if (prompt.kind === 'finish') {
      const cur = getState().active
      if (cur) commitFinish(cur, reason)
      return
    }
    patch((a) => ({
      ...a,
      exercises: a.exercises.map((ex) => (ex.id === prompt.id ? skipExercise(ex, reason) : ex)),
    }))
  }

  function startMesoWorkout() {
    if (!activeMeso) return
    const pos = mesoPosition(activeMeso, workouts)
    const live = guessNextTargets({ workouts, finished: null, meso: activeMeso, unit: settings.units })
    const baseline = mergeGuesses(live, loadGuesses())
    const effective = applyCoachAdjustments(baseline, loadCoachAdjustments())
    const exercises = generateWorkoutExercises(activeMeso, pos, workouts, effective)
    setActive({
      id: uid(),
      date: localDate(),
      startedAt: Date.now(),
      name: activeMeso.days[pos.dayIndex]?.label ?? activeMeso.name,
      exercises,
      mesoId: activeMeso.id,
      mesoWeek: pos.weekIndex,
      mesoDayPosition: pos.dayIndex,
    })
  }

  if (!active) {
    return (
      <div class="view cols">
        <h1>Ready to train?</h1>
        {activeMeso && (
          <div class="card">
            <h3>{activeMeso.name}</h3>
            {(() => {
              const pos = mesoPosition(activeMeso, workouts)
              const day = activeMeso.days[pos.dayIndex]
              return (
                <>
                  <div class="muted small">
                    Week {pos.weekIndex + 1}/{activeMeso.weeksPlanned} — {day?.label ?? 'Day'}
                    {pos.isDeload ? ' (deload)' : ''}
                  </div>
                  <button class="btn primary big" onClick={startMesoWorkout}>
                    Start {day?.label ?? 'workout'}
                  </button>
                  {day && (
                    <button class="btn ghost" type="button" onClick={() => setSkipPrompt({ kind: 'day' })}>
                      Skip day
                    </button>
                  )}
                </>
              )
            })()}
          </div>
        )}
        <button class={`btn big wide ${activeMeso ? 'ghost' : 'primary'}`} onClick={startQuick}>
          Start quick workout
        </button>
        <NextDays meso={activeMeso} workouts={workouts} />
        <LogCalendar
          workouts={workouts}
          units={settings.units}
          dropbox={dropboxConfigured(settings)}
          meso={activeMeso}
          onStartPlanned={startMesoWorkout}
        />
        {workouts.length > 0 && (
          <div class="card stat-row">
            <div>
              <div class="stat-num">{workouts.filter(isScoringWorkout).length}</div>
              <div class="stat-label">workouts logged</div>
            </div>
            <div>
              <div class="stat-num">{[...dayMarkers(workouts, { from: localDateDaysAgo(7) }).values()].reduce((n, m) => n + m.done, 0)}</div>
              <div class="stat-label">this week</div>
            </div>
          </div>
        )}
        {toast && <div class="toast">{toast}</div>}
        {skipPrompt?.kind === 'day' && (
          <SkipReasonDialog
            title={
              activeMeso
                ? `Skip ${activeMeso.days[mesoPosition(activeMeso, workouts).dayIndex]?.label ?? 'day'}?`
                : 'Skip day?'
            }
            onChoose={applySkip}
            onCancel={() => setSkipPrompt(null)}
          />
        )}
      </div>
    )
  }

  return (
    <div class="active-log">
      {/* Rendered unconditionally: `restLeft` is already 0 when no rest is running, and the
          strip keeps its height in that state so starting or ending rest moves nothing. */}
      <RestTimer
        secondsLeft={restLeft}
        status={restStatus}
        total={active.restTotal ?? settings.restSeconds}
        onAdd={(s) =>
          patch((a) => ({ ...a, restEndsAt: (a.restEndsAt ?? Date.now()) + s * 1000, restTotal: (a.restTotal ?? 0) + s }))
        }
        onStop={() => patch((a) => ({ ...a, restEndsAt: undefined, restTotal: undefined }))}
      />
    <div class="view log-scroll">
      <div class="log-header">
        <div>
          {isQuickWorkout(active) ? (
            <input
              class="log-title-input"
              type="text"
              aria-label="Quick workout name"
              placeholder={DEFAULT_QUICK_WORKOUT_NAME}
              value={active.name ?? ''}
              onInput={(e) => patch((a) => ({ ...a, name: (e.target as HTMLInputElement).value }))}
            />
          ) : (
            <div class="log-title">{active.name ?? 'Workout'}</div>
          )}
          <div class="log-sub">
            {active.date} · {elapsed} min elapsed
          </div>
        </div>
        <button class="btn primary" onClick={finish}>
          Finish
        </button>
      </div>
      <LogCalendar workouts={workouts} units={settings.units} activeId={active.id} dropbox={dropboxConfigured(settings)} meso={activeMeso} />

      {active.exercises.map((ex, exIdx) => {
        const key = ex.name.trim().toLowerCase()
        const baseline = baselineTargets[key] ?? null
        const coachAdj = activeCoachAdjustment(ex, baseline, coachAdjustments[key])
        return (
        <div key={ex.id} class="card exercise-card">
          <div class="exercise-head">
            <span class="exercise-name">
              {ex.name}
              {coachAdj && (
                <button
                  type="button"
                  class={`coach-dot-btn ${coachNoteOpen === ex.id ? 'open' : ''}`}
                  aria-expanded={coachNoteOpen === ex.id}
                  aria-label={`Coach adjustment for ${ex.name}`}
                  title="Coach adjustment — tap to see Coach note"
                  onClick={() => setCoachNoteOpen((cur) => (cur === ex.id ? null : ex.id))}
                >
                  <span class="coach-dot" aria-hidden="true" />
                </button>
              )}
            </span>
            <div class="btn-row" style={{ margin: 0 }}>
              <button
                class="text-btn"
                type="button"
                aria-label={`History for ${ex.name}`}
                onClick={() => setHistoryId(ex.id)}
              >
                History
              </button>
              {ex.skipReason ? (
                <button
                  class="text-btn"
                  type="button"
                  onClick={() =>
                    patch((a) => ({
                      ...a,
                      exercises: a.exercises.map((e) => (e.id === ex.id ? unskipExercise(e) : e)),
                    }))
                  }
                >
                  Undo
                </button>
              ) : (
                <button
                  class="text-btn"
                  type="button"
                  aria-label={`Skip ${ex.name}`}
                  onClick={() => setSkipPrompt({ kind: 'exercise', id: ex.id })}
                >
                  Skip
                </button>
              )}
              <button class="icon-btn" title="Swap exercise" onClick={() => setPicker(exIdx)}>
                ⇄
              </button>
              <button
                class="icon-btn danger"
                title="Remove exercise"
                onClick={() => patch((a) => ({ ...a, exercises: a.exercises.filter((_, i) => i !== exIdx) }))}
              >
                ✕
              </button>
            </div>
          </div>
          {coachAdj && coachNoteOpen === ex.id && (
            <div class="coach-note-box" role="region" aria-label={`Coach note for ${ex.name}`}>
              <div class="coach-note-text">{coachAdj.note}</div>
              <div class="coach-note-foot">
                <span class="muted small">
                  {formatTarget(baseline, settings.units)
                    ? `Baseline: ${formatTarget(baseline, settings.units)}`
                    : 'No baseline target'}
                </span>
                <button
                  class="text-btn"
                  type="button"
                  onClick={() => undoCoachAdjustment(exIdx, ex.name, baseline)}
                >
                  Undo
                </button>
              </div>
            </div>
          )}
          {ex.skipReason ? (
            <p class="muted">Skipped · {ex.skipReason}</p>
          ) : (
          <div class="set-grid">
            <div class="set-row set-labels">
              <span>SET</span>
              <span>{settings.units}</span>
              <span>REPS</span>
              <span />
              <span />
            </div>
            {ex.sets.map((s, setIdx) => (
              <div key={setIdx} class={`set-row ${s.done ? 'done' : ''}`}>
                <button
                  type="button"
                  class={`set-num ${s.kind === 'top' ? 'top' : ''}`}
                  aria-pressed={s.kind === 'top'}
                  aria-label={s.kind === 'top' ? `Set ${setIdx + 1} is a top set. Tap to make it a work set` : `Set ${setIdx + 1}. Tap to mark as a top set`}
                  title={s.kind === 'top' ? 'Top set (heavy warm-up, not counted in volume). Tap to make it a work set' : 'Tap to mark as a top set (heavy warm-up)'}
                  onClick={() => toggleTopSet(exIdx, setIdx)}
                >
                  {s.kind === 'top' ? 'T' : setIdx + 1}
                </button>
                <input
                  class="set-input"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder={s.weightTarget != null ? String(s.weightTarget) : undefined}
                  value={shownDraft(drafts[`w${exIdx}-${setIdx}`], s.weight)}
                  onFocus={() => { weightBefore.current = s.weight }}
                  onInput={(e) => {
                    const text = (e.target as HTMLInputElement).value
                    setDraft(`w${exIdx}-${setIdx}`, text)
                    patchSet(exIdx, setIdx, { weight: parseNumberDraft(text) })
                  }}
                  onBlur={() => { setDraft(`w${exIdx}-${setIdx}`, undefined); commitWeight(exIdx, setIdx) }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.currentTarget as HTMLInputElement).blur()
                  }}
                />
                <input
                  class="set-input"
                  type="number"
                  inputMode="numeric"
                  min="0"
                  placeholder={(() => {
                    const r = adjustedRepsTarget(s)
                    return r != null ? String(r) : undefined
                  })()}
                  value={s.reps ?? ''}
                  onInput={(e) => patchSet(exIdx, setIdx, { reps: parseNumberDraft((e.target as HTMLInputElement).value) })}
                />
                <button
                  class={`icon-btn ${s.done ? 'success' : ''}`}
                  title={s.done ? 'Un-complete' : 'Complete set'}
                  onClick={() => completeSet(exIdx, setIdx)}
                >
                  ✓
                </button>
                <button
                  class="icon-btn sm"
                  title={`Remove set ${setIdx + 1}`}
                  aria-label={`Remove set ${setIdx + 1}`}
                  onClick={() => removeSet(exIdx, setIdx)}
                >
                  ✕
                </button>
              </div>
            ))}
            <button
              class="btn small ghost wide"
              onClick={() =>
                patch((a) => ({
                  ...a,
                  exercises: a.exercises.map((e, i) =>
                    i === exIdx ? { ...e, sets: [...e.sets, { weight: lastWeight(ex), reps: null, done: false }] } : e,
                  ),
                }))
              }
            >
              ＋ Add set
            </button>
          </div>
          )}
          {PHASES.map((phase) => {
            if (!phaseReached(ex, phase)) return null
            const key = checkinKey(ex.id, phase)
            const isOpen = (p: CheckinPhase) =>
              checkinOpen === checkinKey(ex.id, p) || (phaseUntouched(ex, p) && !checkinDismissed[checkinKey(ex.id, p)])
            // A one-set exercise reaches both phases on the same tap. Ask them one after the other.
            if (phase === 'end' && phaseReached(ex, 'start') && isOpen('start')) return null
            if (isOpen(phase)) {
              const muscle = ex.muscleGroupId != null ? muscleGroupName(ex.muscleGroupId, settings.muscleGroupNames) : null
              const close = () => {
                setCheckinDismissed((d) => ({ ...d, [key]: true }))
                setCheckinOpen(null)
              }
              const answer = (field: 'soreness' | 'jointPain' | 'pump' | 'workload', value: number) => {
                const next = { ...ex, [field]: value }
                patchExercise(exIdx, { [field]: value })
                // Both answers in: the card has nothing left to ask, so it folds away.
                if (phaseAnswered(next, phase)) setCheckinOpen(null)
                else setCheckinOpen(key)
              }
              return phase === 'start' ? (
                <Checkin
                  key={key}
                  title={`Before you go on · ${ex.name}`}
                  questions={[
                    {
                      key: 'soreness',
                      prompt: `How sore did ${muscle ? `your ${muscle.toLowerCase()}` : 'this muscle'} get since your last session?`,
                      options: SORENESS_OPTIONS,
                      value: ex.soreness,
                    },
                    { key: 'jointPain', prompt: 'Any joint pain?', options: JOINT_PAIN_OPTIONS, value: ex.jointPain },
                  ]}
                  onAnswer={(field, v) => answer(field as 'soreness' | 'jointPain', v)}
                  onDone={close}
                />
              ) : (
                <Checkin
                  key={key}
                  title={`How did ${ex.name} go?`}
                  questions={[
                    { key: 'pump', prompt: 'How was your pump?', options: PUMP_OPTIONS, value: ex.pump },
                    { key: 'workload', prompt: 'How was the workload?', options: WORKLOAD_OPTIONS, value: ex.workload },
                  ]}
                  onAnswer={(field, v) => answer(field as 'pump' | 'workload', v)}
                  onDone={close}
                />
              )
            }
            return (
              <p key={key} class="muted small">
                {phaseSummary(ex, phase) ?? 'Not rated'}{' '}
                <button class="text-btn" type="button" onClick={() => setCheckinOpen(key)}>
                  Change
                </button>
              </p>
            )
          })}
          {!ex.skipReason && (
          <input
            class={`note-input ${ex.notes ? 'filled' : ''}`}
            type="text"
            placeholder="Note…"
            value={ex.notes ?? ''}
            onInput={(e) => patchExercise(exIdx, { notes: (e.target as HTMLInputElement).value || undefined })}
          />
          )}
        </div>
        )
      })}

      <button class="btn wide" onClick={() => setPicker('add')}>
        ＋ Add exercise
      </button>

      <div class="log-actions">
        {confirmDiscard ? (
          <>
            <span class="confirm-text">Discard workout?</span>
            <button
              class="btn danger"
              onClick={() => {
                setActive(null)
                setConfirmDiscard(false)
              }}
            >
              Yes, discard
            </button>
            <button class="btn ghost" onClick={() => setConfirmDiscard(false)}>
              No
            </button>
          </>
        ) : (
          <button class="btn ghost danger-text" onClick={() => setConfirmDiscard(true)}>
            Discard
          </button>
        )}
      </div>
    </div>
      {picker != null && (
        <ExercisePicker
          onPick={pickExercise}
          onClose={() => setPicker(null)}
          swapping={
            typeof picker === 'number' && active?.mesoId && active.exercises[picker]?.templateExerciseId
              ? active.exercises[picker].name
              : undefined
          }
        />
      )}
      {historyId != null && active.exercises.some((ex) => ex.id === historyId) && (
        <ExerciseHistory
          name={active.exercises.find((ex) => ex.id === historyId)!.name}
          sessions={exerciseHistory(
            workouts,
            active.exercises.find((ex) => ex.id === historyId)!,
            active.id,
          )}
          unit={settings.units}
          onClose={() => setHistoryId(null)}
        />
      )}
      {toast && <div class="toast">{toast}</div>}
      {skipPrompt?.kind === 'exercise' && (
        <SkipReasonDialog
          title={`Skip ${active.exercises.find((ex) => ex.id === skipPrompt.id)?.name ?? 'exercise'}?`}
          onChoose={applySkip}
          onCancel={() => setSkipPrompt(null)}
        />
      )}
      {skipPrompt?.kind === 'finish' && (() => {
        const empty = emptyPlannedExercises(active)
        if (empty.length === 0) return null
        const single = empty.length === 1
        return (
          <SkipReasonDialog
            title={single ? '1 exercise left empty' : `${empty.length} exercises left empty`}
            items={empty.map((ex) => ex.name)}
            prompt={single ? 'Pick a reason to skip it and finish, or go back.' : 'Pick one reason to skip them and finish, or go back.'}
            confirmLabel={single ? 'Skip and finish' : 'Skip them and finish'}
            cancelLabel="Go back"
            onChoose={applySkip}
            onCancel={() => setSkipPrompt(null)}
          />
        )
      })()}
      {weightAsk && (
        <div class="modal-backdrop" onClick={() => setWeightAsk(null)}>
          <div class="modal" role="dialog" aria-modal="true" aria-label="Enter weight" onClick={(e) => e.stopPropagation()}>
            <h3>{weightAsk.name}</h3>
            <p class="muted small">Set {weightAsk.setIdx + 1} has no weight. What did you lift?</p>
            <div class="setting-row">
              <input
                class="set-input"
                type="text"
                inputMode="decimal"
                autoFocus
                aria-label={`Weight in ${settings.units}`}
                value={weightDraft}
                onInput={(e) => setWeightDraft((e.target as HTMLInputElement).value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') confirmAskedWeight()
                }}
              />
              <span class="muted">{settings.units}</span>
            </div>
            {weightError && <p class="muted small">{weightError}</p>}
            <div class="btn-row">
              <button class="btn primary" type="button" onClick={confirmAskedWeight}>
                Use this weight
              </button>
              <button class="btn ghost" type="button" onClick={() => setWeightAsk(null)}>
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

function formatTarget(
  target: { weight: number | null; reps: number | null } | null | undefined,
  unit: string,
): string | null {
  if (!target) return null
  const load = target.weight != null ? `${target.weight} ${unit}` : null
  const reps = target.reps != null ? `${target.reps} ${target.reps === 1 ? 'rep' : 'reps'}` : null
  if (load && reps) return `${load} × ${reps}`
  return load ?? reps
}

function formatHistorySet(weight: number | null, reps: number | null, unit: string): string {
  const load = weight == null ? null : `${weight} ${unit}`
  const repsText = reps == null ? null : `${reps} ${reps === 1 ? 'rep' : 'reps'}`
  if (load && repsText) return `${load} × ${repsText}`
  return load ?? repsText ?? 'Completed'
}

function ExerciseHistory({
  name,
  sessions,
  unit,
  onClose,
}: {
  name: string
  sessions: ReturnType<typeof exerciseHistory>
  unit: string
  onClose: () => void
}) {
  return (
    <div class="modal-backdrop" onClick={onClose}>
      <div
        class="modal"
        role="dialog"
        aria-modal="true"
        aria-label={`History for ${name}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div class="history-head">
          <h3>{name}</h3>
          <button class="text-btn" type="button" onClick={onClose}>
            Close
          </button>
        </div>
        {sessions.length === 0 ? (
          <p class="muted">No completed sets for this exercise yet.</p>
        ) : (
          <ul class="history-sessions">
            {sessions.map((sess, i) => (
              <li key={`${sess.workoutId}-${i}`}>
                <div class="history-date">{sess.date}</div>
                <ol>
                  {sess.sets.map((s, j) => (
                    <li key={j}>
                      {s.top ? 'Top set · ' : ''}
                      {formatHistorySet(s.weight, s.reps, unit)}
                    </li>
                  ))}
                </ol>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function lastWeight(ex: LoggedExercise): number | null {
  for (let i = ex.sets.length - 1; i >= 0; i--) if (ex.sets[i].weight != null) return ex.sets[i].weight
  return null
}
