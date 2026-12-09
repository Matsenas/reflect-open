import { useState, type ReactElement } from 'react'
import { addDaysToIsoDate } from '@reflect/utils'
import { Button } from '@/components/ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.tsx'
import { cn } from '@/lib/utils.ts'
import {
  repeatLabel,
  WEEKDAYS,
  weekdayName,
  weekdayOf,
  type RepeatEnd,
  type RepeatFrequency,
  type RepeatRule,
  type Weekday,
} from './lib/google-event-edit.ts'

const FREQUENCIES: readonly { value: RepeatFrequency | null; label: string }[] = [
  { value: null, label: 'Never' },
  { value: 'DAILY', label: 'Daily' },
  { value: 'WEEKLY', label: 'Weekly' },
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'YEARLY', label: 'Yearly' },
]

const UNITS: Record<RepeatFrequency, string> = {
  DAILY: 'day',
  WEEKLY: 'week',
  MONTHLY: 'month',
  YEARLY: 'year',
}

interface RepeatDialogProps {
  rule: RepeatRule | null
  /** The event's first day, for the weekday a weekly rule starts on. */
  startDate: string
  onDone: (rule: RepeatRule | null) => void
  onCancel: () => void
}

const CHOICE_CLASS_NAME =
  'rounded-md px-2 py-1 text-xs font-medium outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:bg-accent aria-pressed:text-text-on-brand'

/**
 * Sets how an event repeats: how often, every how many, on which weekdays,
 * and until when. Mounted only while it is open.
 */
export function RepeatDialog({
  rule,
  startDate,
  onDone,
  onCancel,
}: RepeatDialogProps): ReactElement {
  const [frequency, setFrequency] = useState<RepeatFrequency | null>(rule?.frequency ?? null)
  const [every, setEvery] = useState(rule?.interval ?? 1)
  // A custom rule is kept as it is unless the user changes something here.
  const [touched, setTouched] = useState(false)
  const [weekdays, setWeekdays] = useState<readonly Weekday[]>(() => {
    return rule !== null && rule.weekdays.length > 0 ? rule.weekdays : [weekdayOf(startDate)]
  })
  const [end, setEnd] = useState<RepeatEnd>(rule?.end ?? { kind: 'never' })
  const next: RepeatRule | null =
    frequency === null
      ? null
      : {
          frequency,
          interval: Math.max(1, Math.floor(every) || 1),
          weekdays: frequency === 'WEEKLY' ? weekdays : [],
          end,
          raw: null,
        }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onCancel()
        }
      }}
    >
      <DialogContent showCloseButton={false} className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Repeat</DialogTitle>
          <DialogDescription>
            {rule?.raw === null || rule === null
              ? repeatLabel(next)
              : 'This event repeats by a custom rule. Changing it here replaces the rule.'}
          </DialogDescription>
        </DialogHeader>
        <div
          className="flex flex-col gap-4"
          onClickCapture={() => setTouched(true)}
          onChangeCapture={() => setTouched(true)}
        >
          <div className="flex flex-wrap gap-1" role="group" aria-label="Frequency">
            {FREQUENCIES.map((option) => (
              <button
                key={option.label}
                type="button"
                aria-pressed={frequency === option.value}
                onClick={() => setFrequency(option.value)}
                className={CHOICE_CLASS_NAME}
              >
                {option.label}
              </button>
            ))}
          </div>
          {frequency === null ? null : (
            <div className="flex flex-col gap-3 text-sm">
              <label className="flex items-center gap-2">
                Every
                <input
                  type="number"
                  min={1}
                  max={99}
                  value={every}
                  onChange={(event) => setEvery(Number(event.target.value))}
                  className="w-14 rounded-md border border-border bg-surface px-2 py-1 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                />
                <span>{`${UNITS[frequency]}${every === 1 ? '' : 's'}`}</span>
              </label>
              {frequency === 'WEEKLY' ? (
                <div className="flex gap-1" role="group" aria-label="Weekdays">
                  {WEEKDAYS.map((day) => {
                    const on = weekdays.includes(day)
                    return (
                      <button
                        key={day}
                        type="button"
                        aria-pressed={on}
                        aria-label={weekdayName(day)}
                        onClick={() => {
                          const changed = on
                            ? weekdays.filter((item) => item !== day)
                            : [...weekdays, day]
                          setWeekdays(changed.length === 0 ? weekdays : changed)
                        }}
                        className={cn(CHOICE_CLASS_NAME, 'w-8 px-0')}
                      >
                        {weekdayName(day).slice(0, 2)}
                      </button>
                    )
                  })}
                </div>
              ) : null}
              <div className="flex flex-col gap-1.5">
                <span className="text-xs text-text-muted">Ends</span>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="repeat-end"
                    checked={end.kind === 'never'}
                    onChange={() => setEnd({ kind: 'never' })}
                  />
                  Never
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="repeat-end"
                    checked={end.kind === 'until'}
                    onChange={() => {
                      setEnd({ kind: 'until', date: addDaysToIsoDate(startDate, 90) })
                    }}
                  />
                  On
                  <input
                    type="date"
                    disabled={end.kind !== 'until'}
                    value={end.kind === 'until' ? end.date : ''}
                    min={startDate}
                    onChange={(event) => {
                      if (event.target.value !== '') {
                        setEnd({ kind: 'until', date: event.target.value })
                      }
                    }}
                    className="rounded-md border border-border bg-surface px-2 py-0.5 text-sm outline-none disabled:opacity-50"
                  />
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="repeat-end"
                    checked={end.kind === 'count'}
                    onChange={() => setEnd({ kind: 'count', count: 10 })}
                  />
                  After
                  <input
                    type="number"
                    min={1}
                    max={999}
                    disabled={end.kind !== 'count'}
                    value={end.kind === 'count' ? end.count : 10}
                    onChange={(event) => {
                      setEnd({ kind: 'count', count: Math.max(1, Number(event.target.value) || 1) })
                    }}
                    className="w-16 rounded-md border border-border bg-surface px-2 py-0.5 text-sm outline-none disabled:opacity-50"
                  />
                  times
                </label>
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" onClick={() => onDone(touched ? next : rule)}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
