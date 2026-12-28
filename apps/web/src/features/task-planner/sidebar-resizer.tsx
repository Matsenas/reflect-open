import { useState, type ReactElement } from 'react'
import { cn } from '@/lib/utils.ts'
import { clampSidebarWidth } from './use-planner-settings.ts'

interface SidebarResizerProps {
  /** The list's width as laid out now. */
  width: () => number
  /** While dragging: the width to show. */
  onResize: (width: number) => void
  /** On release: the width to keep. Null after a double click, for the default. */
  onCommit: (width: number | null) => void
}

/**
 * The todo list's right edge, dragged to make the list wider or narrower,
 * within limits. A double click puts back the default width.
 */
export function SidebarResizer({ width, onResize, onCommit }: SidebarResizerProps): ReactElement {
  const [drag, setDrag] = useState<{ startX: number; startWidth: number; width: number } | null>(
    null,
  )
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize todo list"
      title="Drag to resize, double-click to reset"
      onPointerDown={(down) => {
        if (down.button !== 0) {
          return
        }
        down.preventDefault()
        down.currentTarget.setPointerCapture(down.pointerId)
        const startWidth = width()
        setDrag({ startX: down.clientX, startWidth, width: startWidth })
      }}
      onPointerMove={(move) => {
        if (drag === null) {
          return
        }
        const next = clampSidebarWidth(
          drag.startWidth + move.clientX - drag.startX,
          window.innerWidth,
        )
        setDrag({ ...drag, width: next })
        onResize(next)
      }}
      onPointerUp={() => {
        if (drag !== null && drag.width !== drag.startWidth) {
          onCommit(drag.width)
        }
        setDrag(null)
      }}
      onPointerCancel={() => setDrag(null)}
      onDoubleClick={() => onCommit(null)}
      className="group absolute inset-y-0 -right-1.5 z-20 flex w-3 cursor-col-resize justify-center"
    >
      <span
        aria-hidden
        className={cn(
          'w-0.5 bg-transparent transition-colors group-hover:bg-border-strong',
          drag !== null && 'bg-accent group-hover:bg-accent',
        )}
      />
    </div>
  )
}
