import { useState, type ReactElement } from 'react'
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react'
import { getUserWeekStart, type WeekStartDay } from '@reflect/core'
import { addDaysToIsoDate, formatDate } from '@reflect/utils'
import { Button } from '@/components/ui/button.tsx'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover.tsx'
import { cn } from '@/lib/utils.ts'

/** The first day of the month `months` after the one `date` is in. */
function monthStart(date: string, months = 0): string {
  const [year = 1970, month = 1] = date.split('-').map(Number)
  const index = year * 12 + (month - 1) + months
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${Math.floor(index / 12)}-${pad((index % 12) + 1)}-01`
}

interface MonthPickerProps {
  /** The first and last day of the week in view. */
  weekStart: string
  weekEnd: string
  today: string
  weekStartDay: WeekStartDay
  /** A day was picked: show its week. */
  onPick: (date: string) => void
}

/**
 * A calendar button that opens a month: the arrows turn months, and a day
 * brings its week into view.
 */
export function MonthPicker({
  weekStart,
  weekEnd,
  today,
  weekStartDay,
  onPick,
}: MonthPickerProps): ReactElement {
  const [open, setOpen] = useState(false)
  const [month, setMonth] = useState(() => monthStart(weekStart))
  const first = getUserWeekStart(month, weekStartDay)
  // Six weeks always fit a month and keep the panel one size.
  const days = Array.from({ length: 42 }, (_, index) => addDaysToIsoDate(first, index))
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) {
          setMonth(monthStart(weekStart))
        }
        setOpen(next)
      }}
    >
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Pick a week"
            title="Pick a week"
            className="window-drag-control flex-none text-text-muted"
          >
            <CalendarDays aria-hidden className="size-4" />
          </Button>
        }
      />
      <PopoverContent align="start" className="w-64 gap-2">
        <div className="flex items-center gap-1">
          <span className="min-w-0 flex-1 truncate pl-1.5 text-sm font-medium">
            {formatDate(month, 'MMMM yyyy')}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Previous month"
            onClick={() => setMonth(monthStart(month, -1))}
            className="text-text-muted"
          >
            <ChevronLeft aria-hidden className="size-4" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Next month"
            onClick={() => setMonth(monthStart(month, 1))}
            className="text-text-muted"
          >
            <ChevronRight aria-hidden className="size-4" />
          </Button>
        </div>
        <div className="grid grid-cols-7 text-center text-2xs text-text-muted">
          {days.slice(0, 7).map((day) => (
            <span key={day} className="py-1">
              {formatDate(day, 'EEEEE')}
            </span>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-y-0.5">
          {days.map((day) => {
            const inWeek = day >= weekStart && day <= weekEnd
            return (
              <button
                key={day}
                type="button"
                aria-label={formatDate(day, 'EEEE d MMMM yyyy')}
                aria-current={day === today ? 'date' : undefined}
                onClick={() => {
                  onPick(day)
                  setOpen(false)
                }}
                className={cn(
                  'flex h-7 items-center justify-center text-xs tabular-nums outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring/50',
                  day.slice(0, 7) === month.slice(0, 7) ? 'text-text' : 'text-text-muted/60',
                  inWeek && 'bg-surface-hover',
                  day === weekStart && 'rounded-l-md',
                  day === weekEnd && 'rounded-r-md',
                  !inWeek && 'rounded-md',
                )}
              >
                <span
                  className={cn(
                    'flex size-6 items-center justify-center rounded-md',
                    day === today && 'bg-surface-inverse font-bold text-text-on-inverse',
                  )}
                >
                  {formatDate(day, 'd')}
                </span>
              </button>
            )
          })}
        </div>
      </PopoverContent>
    </Popover>
  )
}
