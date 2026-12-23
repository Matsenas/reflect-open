import { useLayoutEffect, useRef, useState, type ReactElement } from 'react'
import type { AxisZone } from './lib/axis-zones.ts'

const FADE = 'linear-gradient(to right, black 65%, transparent)'

/**
 * A zone's flag and short name over its column of hour labels. When the
 * column is too narrow for both, the end fades out instead of being cut.
 */
export function ZoneTag({ zone }: { zone: AxisZone }): ReactElement {
  const ref = useRef<HTMLSpanElement>(null)
  const [overflowing, setOverflowing] = useState(false)
  useLayoutEffect(() => {
    const element = ref.current
    if (element === null) {
      return
    }
    const measure = (): void => {
      setOverflowing(element.scrollWidth > element.clientWidth + 1)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return (
    <span
      ref={ref}
      title={zone.name}
      style={overflowing ? { maskImage: FADE, WebkitMaskImage: FADE } : undefined}
      className={
        overflowing
          ? 'flex min-w-0 flex-1 items-center justify-start gap-1 overflow-hidden whitespace-nowrap'
          : 'flex min-w-0 flex-1 items-center justify-center gap-1 overflow-hidden whitespace-nowrap'
      }
    >
      <span aria-hidden className="text-sm leading-none">
        {zone.flag}
      </span>
      <span className="font-medium">{zone.code}</span>
    </span>
  )
}
