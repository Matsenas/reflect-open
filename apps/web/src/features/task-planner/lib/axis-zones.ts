/**
 * A time zone the calendar's hour axis is labelled in.
 */
export interface AxisZone {
  /** The short name over its column. */
  readonly code: string
  readonly timeZone: string
  readonly flag: string
  readonly name: string
}

/** The axis shows US Eastern and Estonian time side by side, always. */
export const AXIS_ZONES: readonly AxisZone[] = [
  { code: 'MD', timeZone: 'America/New_York', flag: '🇺🇸', name: 'US Eastern time' },
  { code: 'EE', timeZone: 'Europe/Tallinn', flag: '🇪🇪', name: 'Estonian time' },
]

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatterFor(timeZone: string, timeFormat: '12h' | '24h'): Intl.DateTimeFormat {
  const key = `${timeZone}|${timeFormat}`
  let formatter = formatters.get(key)
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour: timeFormat === '24h' ? '2-digit' : 'numeric',
      minute: '2-digit',
      hourCycle: timeFormat === '24h' ? 'h23' : 'h12',
    })
    formatters.set(key, formatter)
  }
  return formatter
}

/**
 * The wall-clock time of `instant` in `timeZone`, as the axis labels it:
 * `09:00`, or `9 AM` with whole hours shortened.
 */
export function zoneTimeLabel(
  instant: number,
  timeZone: string,
  timeFormat: '12h' | '24h',
): string {
  const parts = formatterFor(timeZone, timeFormat).formatToParts(instant)
  const part = (type: Intl.DateTimeFormatPartTypes): string => {
    return parts.find((entry) => entry.type === type)?.value ?? ''
  }
  if (timeFormat === '24h') {
    return `${part('hour')}:${part('minute')}`
  }
  const minute = part('minute')
  const suffix = part('dayPeriod').toUpperCase()
  return minute === '00' ? `${part('hour')} ${suffix}` : `${part('hour')}:${minute} ${suffix}`
}
