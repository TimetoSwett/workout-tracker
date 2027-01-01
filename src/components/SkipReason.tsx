import { useState } from 'preact/hooks'
import { skipReasonText } from '../skipExercise'

export const SKIP_REASONS = ['Low energy', 'Still sore', 'No time', 'Other'] as const

export function SkipReasonDialog({
  title,
  prompt = 'Why are you skipping?',
  items,
  confirmLabel = 'Skip',
  cancelLabel = 'Cancel',
  onChoose,
  onCancel,
}: {
  title: string
  prompt?: string
  items?: string[]
  confirmLabel?: string
  cancelLabel?: string
  onChoose: (reason: string) => void
  onCancel: () => void
}) {
  const [other, setOther] = useState(false)
  const [text, setText] = useState('')

  return (
    <div class="modal-backdrop" onClick={onCancel}>
      <div class="modal" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        {items && items.length > 0 && (
          <ul class="skip-items">
            {items.map((name, i) => (
              <li key={`${name}-${i}`}>{name}</li>
            ))}
          </ul>
        )}
        <p class="muted small">{prompt}</p>
        <div class="reason-list">
          {SKIP_REASONS.map((reason) => (
            <button
              key={reason}
              class={`btn wide ${other && reason === 'Other' ? 'primary' : ''}`}
              type="button"
              onClick={() => (reason === 'Other' ? setOther(true) : onChoose(reason))}
            >
              {reason}
            </button>
          ))}
        </div>
        {other && (
          <>
            <input
              class="text-input"
              type="text"
              placeholder="Why? (optional)"
              aria-label="Other reason"
              value={text}
              autoFocus
              onInput={(e) => setText((e.target as HTMLInputElement).value)}
            />
            <button class="btn primary wide" type="button" onClick={() => onChoose(skipReasonText('Other', text))}>
              {confirmLabel}
            </button>
          </>
        )}
        <button class="btn ghost wide" type="button" onClick={onCancel}>
          {cancelLabel}
        </button>
      </div>
    </div>
  )
}
