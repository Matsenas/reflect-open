import { useEffect, useState } from 'react'

function currentTimeZone(): string {
  // The offset too: a zone can keep its name and change its rules.
  return `${Intl.DateTimeFormat().resolvedOptions().timeZone} ${new Date().getTimezoneOffset()}`
}

/**
 * The Mac's time zone, looked at again whenever the window comes back and
 * once a minute, so a calendar open across a flight redraws every event at
 * the new local time.
 */
export function useTimeZone(): string {
  const [zone, setZone] = useState(currentTimeZone)
  useEffect(() => {
    const check = (): void => setZone(currentTimeZone())
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    const timer = window.setInterval(check, 60_000)
    return () => {
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
      window.clearInterval(timer)
    }
  }, [])
  return zone
}
