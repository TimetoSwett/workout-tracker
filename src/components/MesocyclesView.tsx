import { useState } from 'preact/hooks'
import type { Mesocycle, MesoPriority, MesoTemplateDay, MesoTemplateExercise } from '../types'
import { MUSCLE_GROUPS } from '../types'
import { getState, saveMesocycle, setHistory, setSettings, uid, upsertMesocycle, useStore } from '../store'
import { parseRpExport } from '../rpImport'
import { mesoPosition, muscleGroupName } from '../mesoEngine'
import { cloneMesoAsTemplate } from '../mesoClone'
import { isLocalDate, localDate } from '../dates'
import { isValidTrainingWeekdays } from '../schedule'
import { loadCoachAdjustments, loadGuesses } from '../targetStore'
import { previewUpcomingDay, upcomingMesoWeeks, type UpcomingMesoDay } from '../upcomingMeso'
import { ExercisePicker } from './ExercisePicker'
import { MESO_GOAL_LABELS, mesoGoalType, type MesoGoalType } from '../mesoGoal'

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

type PriorityType = MesoPriority['type']
const PRIORITY_TYPES: PriorityType[] = ['maintain', 'grow', 'emphasize']

interface Draft {
  id?: string
  name: string
  goal?: string
  goalType: MesoGoalType
  unit: 'lbs' | 'kg'
  weeksPlanned: number
  startDate?: string
  trainingWeekdays?: number[]
  days: MesoTemplateDay[]
  priorities: Record<number, PriorityType>
}

function emptyDay(n: number): MesoTemplateDay {
  return { id: uid(), label: `Day ${n}`, exercises: [] }
}

function draftFromMeso(m: Mesocycle): Draft {
  const priorities: Record<number, PriorityType> = {}
  for (const p of m.priorities) priorities[p.muscleGroupId] = p.type
  return { id: m.id, name: m.name, goal: m.goal, goalType: mesoGoalType(m), unit: m.unit, weeksPlanned: m.weeksPlanned, startDate: m.startDate ?? undefined, trainingWeekdays: m.trainingWeekdays ?? undefined, days: m.days.map((d) => ({ ...d, exercises: [...d.exercises] })), priorities }
}

function parseRepRange(v: string): [number, number] | undefined {
  const m = v.trim().match(/^(\d+)\s*-\s*(\d+)$/)
  if (!m) return undefined
  return [Number(m[1]), Number(m[2])]
}

function repRangeText(r: [number, number] | undefined): string {
  return r ? `${r[0]}-${r[1]}` : ''
}

function formatUpcomingDate(iso: string, today: string): string {
  if (iso === today) return 'Today'
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' })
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

interface Props {
  onPlanMeso?: () => void
}

export function MesocyclesView({ onPlanMeso }: Props = {}) {
  const { mesocycles, workouts, settings } = useStore()
  const [draft, setDraft] = useState<Draft | null>(null)
  const [pickerDay, setPickerDay] = useState<number | null>(null)
  const [importMsg, setImportMsg] = useState('')
  const [showMuscleGroups, setShowMuscleGroups] = useState(false)
  const [confirmCloneId, setConfirmCloneId] = useState<string | null>(null)
  const [selectedWeeks, setSelectedWeeks] = useState<Record<string, number>>({})
  const [previewTarget, setPreviewTarget] = useState<{ mesoId: string; day: UpcomingMesoDay } | null>(null)

  const today = localDate()
  const live = [...mesocycles].sort((a, b) => b.createdAt - a.createdAt)
  const hasAny = live.length > 0
  const previewMeso = previewTarget ? (live.find((m) => m.id === previewTarget.mesoId) ?? null) : null

  function startCreate() {
    setDraft({ name: '', goalType: 'hypertrophy', unit: settings.units, weeksPlanned: 5, days: [emptyDay(1)], priorities: {} })
  }

  function startEdit(m: Mesocycle) {
    setDraft(draftFromMeso(m))
  }

  function patchDraft(fn: (d: Draft) => Draft) {
    setDraft((d) => (d ? fn(d) : d))
  }

  function patchDay(dayIdx: number, fn: (day: MesoTemplateDay) => MesoTemplateDay) {
    patchDraft((d) => ({ ...d, days: d.days.map((day, i) => (i === dayIdx ? fn(day) : day)) }))
  }

  function patchExercise(dayIdx: number, exIdx: number, patch: Partial<MesoTemplateExercise>) {
    patchDay(dayIdx, (day) => ({ ...day, exercises: day.exercises.map((ex, j) => (j === exIdx ? { ...ex, ...patch } : ex)) }))
  }

  function saveDraft() {
    if (!draft) return
    const name = draft.name.trim()
    const days = draft.days.filter((d) => d.exercises.length > 0)
    if (!name || days.length === 0) return
    const priorities: MesoPriority[] = Object.entries(draft.priorities)
      .filter(([, type]) => type !== 'maintain')
      .map(([id, type]) => ({ muscleGroupId: Number(id), type }))
    const now = Date.now()
    const { mesocycles: existing } = getState()
    const meso: Mesocycle = {
      id: draft.id ?? uid(),
      name,
      // The editor has no goal text box; keep what the plan already had.
      ...(draft.goal ? { goal: draft.goal } : {}),
      goalType: draft.goalType,
      unit: draft.unit,
      weeksPlanned: Math.max(1, draft.weeksPlanned),
      deloadWeek: Math.max(0, draft.weeksPlanned - 1),
      // null, not omitted: an explicit clear must beat the older record's value when synced
      startDate: draft.startDate && isLocalDate(draft.startDate) ? draft.startDate : null,
      trainingWeekdays: isValidTrainingWeekdays(draft.trainingWeekdays) ? draft.trainingWeekdays : null,
      days,
      priorities,
      status: existing.find((m) => m.id === draft.id)?.status ?? 'active',
      createdAt: existing.find((m) => m.id === draft.id)?.createdAt ?? now,
      updatedAt: now,
      imported: false,
    }
    saveMesocycle(meso)
    setDraft(null)
  }

  function completeMeso(m: Mesocycle) {
    upsertMesocycle({ ...m, status: 'complete', finishedAt: Date.now(), updatedAt: Date.now() })
  }

  function useImportedAsTemplate(m: Mesocycle) {
    saveMesocycle(cloneMesoAsTemplate(m, Date.now(), uid))
    setConfirmCloneId(null)
  }

  function addExercise(name: string) {
    if (pickerDay == null) return
    patchDay(pickerDay, (day) => ({ ...day, exercises: [...day.exercises, { id: uid(), name, sets: 3 }] }))
    setPickerDay(null)
  }

  function importFile(file: File) {
    file.text().then((text) => {
      try {
        const { workouts: importedWorkouts, mesocycles: importedMesos, ambiguousMuscleGroups } = parseRpExport(text)
        const { workouts: existingWorkouts, mesocycles: existingMesos } = getState()
        const importedWIds = new Set(importedWorkouts.map((w) => w.id))
        const importedMIds = new Set(importedMesos.map((m) => m.id))
        const mergedWorkouts = [...existingWorkouts.filter((w) => !importedWIds.has(w.id)), ...importedWorkouts]
        const mergedMesos = [...existingMesos.filter((m) => !importedMIds.has(m.id)), ...importedMesos]
        setHistory(mergedWorkouts, mergedMesos)
        setImportMsg(
          `Imported ${importedWorkouts.length} workouts across ${importedMesos.length} mesocycles. ` +
            `Muscle groups ${ambiguousMuscleGroups.map((id) => muscleGroupName(id, settings.muscleGroupNames)).join(', ')} are best-guess names — rename below if wrong.`,
        )
        setShowMuscleGroups(true)
      } catch (e) {
        setImportMsg(`Import failed: ${e instanceof Error ? e.message : String(e)}`)
      }
    })
  }

  function renameMuscleGroup(id: number, name: string) {
    setSettings({ ...settings, muscleGroupNames: { ...settings.muscleGroupNames, [id]: name } })
  }

  if (draft) {
    return (
      <div class="view cols">
        <h1>{draft.id ? 'Edit mesocycle' : 'New mesocycle'}</h1>
        <div class="card">
          <input
            class="text-input"
            type="text"
            placeholder="Name (e.g. Upper/Lower Hypertrophy)"
            value={draft.name}
            onInput={(e) => patchDraft((d) => ({ ...d, name: (e.target as HTMLInputElement).value }))}
          />
          <div class="setting-row">
            <span>Unit</span>
            <div class="seg">
              <button class={draft.unit === 'lbs' ? 'active' : ''} onClick={() => patchDraft((d) => ({ ...d, unit: 'lbs' }))}>
                lbs
              </button>
              <button class={draft.unit === 'kg' ? 'active' : ''} onClick={() => patchDraft((d) => ({ ...d, unit: 'kg' }))}>
                kg
              </button>
            </div>
          </div>
          <div class="setting-row">
            <span>Meso goal</span>
            <div class="seg">
              {(Object.keys(MESO_GOAL_LABELS) as MesoGoalType[]).map((g) => (
                <button key={g} class={draft.goalType === g ? 'active' : ''} aria-pressed={draft.goalType === g} onClick={() => patchDraft((d) => ({ ...d, goalType: g }))}>
                  {MESO_GOAL_LABELS[g]}
                </button>
              ))}
            </div>
          </div>
          <div class="setting-row">
            <span>Weeks (last week is the deload)</span>
            <input
              class="set-input narrow"
              type="number"
              inputMode="numeric"
              min="1"
              value={draft.weeksPlanned}
              onInput={(e) => {
                const n = parseInt((e.target as HTMLInputElement).value, 10)
                if (Number.isFinite(n) && n >= 1) patchDraft((d) => ({ ...d, weeksPlanned: n }))
              }}
            />
          </div>
          <div class="setting-row">
            <span>Start date</span>
            <input
              class="set-input"
              type="date"
              value={draft.startDate ?? ''}
              onInput={(e) => {
                const v = (e.target as HTMLInputElement).value
                patchDraft((d) => ({ ...d, startDate: v || undefined }))
              }}
            />
          </div>
          <div class="setting-row">
            <span>Training days</span>
            <div class="seg">
              {WEEKDAY_NAMES.map((name, wd) => {
                const on = draft.trainingWeekdays?.includes(wd) ?? false
                return (
                  <button
                    key={wd}
                    class={on ? 'active' : ''}
                    aria-pressed={on}
                    onClick={() =>
                      patchDraft((d) => {
                        const set = new Set(d.trainingWeekdays ?? [])
                        if (!set.delete(wd)) set.add(wd)
                        const next = [...set].sort((a, b) => a - b)
                        return { ...d, trainingWeekdays: next.length ? next : undefined }
                      })
                    }
                  >
                    {name}
                  </button>
                )
              })}
            </div>
          </div>
        </div>

        {draft.days.map((day, dayIdx) => (
          <div key={day.id} class="card">
            <input
              class="text-input"
              type="text"
              value={day.label}
              onInput={(e) => patchDay(dayIdx, (dd) => ({ ...dd, label: (e.target as HTMLInputElement).value }))}
            />
            {day.exercises.map((ex, exIdx) => (
              <div key={ex.id} class="setting-row">
                <span>{ex.name}</span>
                <input
                  class="set-input narrow"
                  type="number"
                  inputMode="numeric"
                  min="1"
                  value={ex.sets}
                  onInput={(e) => {
                    const n = parseInt((e.target as HTMLInputElement).value, 10)
                    if (Number.isFinite(n) && n >= 1) patchExercise(dayIdx, exIdx, { sets: n })
                  }}
                />
                <input
                  class="set-input narrow"
                  type="text"
                  placeholder="reps 8-12"
                  value={repRangeText(ex.repTarget)}
                  onInput={(e) => patchExercise(dayIdx, exIdx, { repTarget: parseRepRange((e.target as HTMLInputElement).value) })}
                />
                <button
                  class="icon-btn danger"
                  onClick={() => patchDay(dayIdx, (dd) => ({ ...dd, exercises: dd.exercises.filter((_, j) => j !== exIdx) }))}
                >
                  ✕
                </button>
              </div>
            ))}
            <button class="btn small ghost wide" onClick={() => setPickerDay(dayIdx)}>
              ＋ Add exercise
            </button>
          </div>
        ))}

        <button class="btn ghost wide" onClick={() => patchDraft((d) => ({ ...d, days: [...d.days, emptyDay(d.days.length + 1)] }))}>
          ＋ Add day
        </button>

        <div class="card">
          <h3>Priorities</h3>
          {MUSCLE_GROUPS.map((g) => (
            <div key={g.id} class="setting-row">
              <span>{muscleGroupName(g.id, settings.muscleGroupNames)}</span>
              <div class="seg">
                {PRIORITY_TYPES.map((t) => (
                  <button
                    key={t}
                    class={(draft.priorities[g.id] ?? 'maintain') === t ? 'active' : ''}
                    onClick={() => patchDraft((d) => ({ ...d, priorities: { ...d.priorities, [g.id]: t } }))}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>

        <div class="btn-row">
          <button class="btn primary wide" onClick={saveDraft}>
            Save
          </button>
          <button class="btn ghost wide" onClick={() => setDraft(null)}>
            Cancel
          </button>
        </div>

        {pickerDay != null && <ExercisePicker onPick={addExercise} onClose={() => setPickerDay(null)} />}
      </div>
    )
  }

  return (
    <div class="view cols">
      <h1>Mesocycles</h1>

      {!hasAny && (
        <div class="card">
          <h3>Get started</h3>
          <p class="muted small">Import your RP Strength history, build a mesocycle from scratch, or have your coach help you plan one.</p>
          <div class="btn-row">
            <label class="btn ghost file-btn">
              Import RP Strength data
              <input
                type="file"
                accept="application/json"
                hidden
                onChange={(e) => {
                  const f = (e.target as HTMLInputElement).files?.[0]
                  if (f) importFile(f)
                }}
              />
            </label>
            <button class="btn primary" onClick={startCreate}>
              New mesocycle
            </button>
          </div>
          {onPlanMeso && (
            <button class="btn ghost wide" style={{ marginTop: 8 }} onClick={onPlanMeso}>
              🧠 Plan next meso with your coach
            </button>
          )}
        </div>
      )}

      {importMsg && <div class="card">{importMsg}</div>}

      {hasAny && (
        <button class="btn wide" onClick={startCreate}>
          ＋ New mesocycle
        </button>
      )}

      {hasAny && onPlanMeso && (
        <button class="btn ghost wide" onClick={onPlanMeso}>
          🧠 Plan next meso with your coach
        </button>
      )}

      {live.map((m) => {
        const pos = !m.imported && m.status === 'active' ? mesoPosition(m, workouts) : null
        const weeks = pos ? upcomingMesoWeeks(m, workouts, today) : []
        const activeWeek = weeks.find((w) => w.weekIndex === selectedWeeks[m.id]) ?? weeks[0] ?? null
        return (
          <div key={m.id} class="card">
            <div class="workout-title">
              {m.name} <span class="muted small">{m.imported ? '· imported' : m.status === 'active' ? '· active' : '· complete'}</span>
            </div>
            {pos && (
              <div class="muted small">
                Week {pos.weekIndex + 1}/{m.weeksPlanned} — {m.days[pos.dayIndex]?.label ?? 'Day'}
                {pos.isDeload ? ' (deload)' : ''}
              </div>
            )}
            <div class="muted small">{m.days.length} day template · {m.weeksPlanned} weeks</div>
            {pos && weeks.length > 0 && (
              <div class="upcoming-section">
                <div class="seg week-tabs" role="tablist" aria-label="Upcoming weeks">
                  {weeks.map((w) => {
                    const selected = activeWeek?.weekIndex === w.weekIndex
                    return (
                      <button
                        key={w.weekIndex}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        class={selected ? 'active' : ''}
                        onClick={() => setSelectedWeeks((s) => ({ ...s, [m.id]: w.weekIndex }))}
                      >
                        Wk {w.weekIndex + 1}
                        {w.isDeload ? ' · Deload' : ''}
                      </button>
                    )
                  })}
                </div>
                {activeWeek && (
                  <div class="upcoming-day-list">
                    {activeWeek.days.map((day) => (
                      <button
                        key={day.slot}
                        type="button"
                        class="template-row upcoming-day-row"
                        onClick={() => setPreviewTarget({ mesoId: m.id, day })}
                      >
                        <span class="upcoming-day-head">
                          <span class="template-name">{day.label}</span>
                          <span class="upcoming-badges">
                            {day.isNext && <span class="badge accent">Next</span>}
                            {day.isDeload && <span class="badge deload">Deload</span>}
                          </span>
                        </span>
                        <span class="template-meta">
                          {day.exerciseCount} {day.exerciseCount === 1 ? 'exercise' : 'exercises'}
                          {day.date ? ` · ${formatUpcomingDate(day.date, today)}` : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {pos && weeks.length === 0 && (
              <div class="muted small" style={{ marginTop: 8 }}>
                All planned Meso days completed.
              </div>
            )}
            {!m.imported && (
              <div class="btn-row">
                <button class="btn small ghost" onClick={() => startEdit(m)}>
                  Edit template
                </button>
                {m.status === 'active' && (
                  <button class="btn small danger" onClick={() => completeMeso(m)}>
                    Mark complete
                  </button>
                )}
              </div>
            )}
            {m.imported && (
              confirmCloneId === m.id ? (
                <div class="btn-row">
                  <p class="muted small">
                    Copies this structure into a new plan and starts progression over. The imported meso is not changed.
                    A plan you already have active is marked complete.
                  </p>
                  <button class="btn small primary" onClick={() => useImportedAsTemplate(m)}>
                    Use it
                  </button>
                  <button class="btn small ghost" onClick={() => setConfirmCloneId(null)}>
                    Cancel
                  </button>
                </div>
              ) : (
                <div class="btn-row">
                  <button class="btn small ghost" onClick={() => setConfirmCloneId(m.id)}>
                    Use as template
                  </button>
                </div>
              )
            )}
          </div>
        )
      })}

      <div class="card">
        <button class="btn ghost wide" onClick={() => setShowMuscleGroups(!showMuscleGroups)}>
          {showMuscleGroups ? 'Hide' : 'Muscle group names'}
        </button>
        {showMuscleGroups && (
          <>
            {hasAny && (
              <label class="btn ghost file-btn wide" style={{ marginTop: 8 }}>
                Import RP Strength data
                <input
                  type="file"
                  accept="application/json"
                  hidden
                  onChange={(e) => {
                    const f = (e.target as HTMLInputElement).files?.[0]
                    if (f) importFile(f)
                  }}
                />
              </label>
            )}
            {MUSCLE_GROUPS.map((g) => (
              <div key={g.id} class="setting-row">
                <span class={g.inferred ? 'muted' : ''}>
                  {g.id}. {g.inferred ? 'unconfirmed' : g.name}
                </span>
                <input
                  class="text-input"
                  style={{ marginBottom: 0 }}
                  type="text"
                  placeholder={g.name}
                  value={settings.muscleGroupNames?.[g.id] ?? ''}
                  onInput={(e) => renameMuscleGroup(g.id, (e.target as HTMLInputElement).value)}
                />
              </div>
            ))}
          </>
        )}
      </div>

      {previewMeso && previewTarget && (() => {
        const { day, exercises } = previewUpcomingDay({
          meso: previewMeso,
          day: previewTarget.day,
          workouts,
          unit: settings.units,
          storedBaselines: loadGuesses(),
          coachAdjustments: loadCoachAdjustments(),
        })
        return (
          <div class="modal-backdrop" onClick={() => setPreviewTarget(null)}>
            <div
              class="modal"
              role="dialog"
              aria-modal="true"
              aria-label={`Upcoming ${day.label}`}
              onClick={(e) => e.stopPropagation()}
            >
              <div class="history-head">
                <div>
                  <h3>{day.label}</h3>
                  <div class="muted small">
                    Week {day.weekIndex + 1}/{previewMeso.weeksPlanned}
                    {day.isDeload ? ' · Deload' : ''}
                    {day.isNext ? ' · Next meso day' : ''}
                    {day.date ? ` · ${formatUpcomingDate(day.date, today)}` : ''}
                  </div>
                </div>
                <button class="text-btn" type="button" onClick={() => setPreviewTarget(null)}>
                  Close
                </button>
              </div>
              {day.isDeload && (
                <p class="muted small upcoming-deload-banner">
                  Deload week — lighter load and no top sets.
                </p>
              )}
              {exercises.length === 0 ? (
                <p class="muted">No exercises planned for this Meso day.</p>
              ) : (
                <ul class="upcoming-ex-list">
                  {exercises.map((ex) => {
                    const muscle = ex.muscleGroupId != null ? muscleGroupName(ex.muscleGroupId, settings.muscleGroupNames) : null
                    const targetText = formatTarget(ex.target, settings.units)
                    const baselineText = formatTarget(ex.baselineTarget, settings.units)
                    const topText = formatTarget(ex.topSet, settings.units)
                    return (
                      <li key={ex.id} class="upcoming-ex-item">
                        <div class="upcoming-ex-head">
                          <span class="exercise-name">
                            {ex.name}
                            {ex.coachAdjustment && (
                              <span
                                class="coach-dot upcoming-coach-dot"
                                title="Coach adjustment"
                                aria-label="Coach adjustment"
                              />
                            )}
                          </span>
                          {muscle && <span class="muted small">{muscle}</span>}
                        </div>
                        {topText && (
                          <div class="upcoming-ex-target muted small">
                            Top set · {topText}
                          </div>
                        )}
                        <div class="upcoming-ex-target">
                          {ex.topSet
                            ? `${ex.workSets} ${ex.workSets === 1 ? 'work set' : 'work sets'}`
                            : `${ex.sets} ${ex.sets === 1 ? 'set' : 'sets'}`}
                          {' · '}
                          {targetText
                            ? targetText
                            : ex.repRange
                              ? `${ex.repRange[0]}–${ex.repRange[1]} reps`
                              : <span class="muted">No target yet</span>}
                        </div>
                        {ex.coachAdjustment && (
                          <div class="coach-note-box upcoming-coach-note">
                            <div class="coach-note-text">{ex.coachAdjustment.note}</div>
                            {baselineText && (
                              <div class="muted small">Baseline target: {baselineText}</div>
                            )}
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
              <p class="muted small">Read-only preview — targets reflect what the app would suggest today.</p>
            </div>
          </div>
        )
      })()}
    </div>
  )
}
