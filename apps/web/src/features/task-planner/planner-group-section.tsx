import { Fragment, type ReactElement } from 'react'
import { useDroppable } from '@dnd-kit/core'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useSessionFlag } from '@/lib/use-session-flag.ts'
import { cn } from '@/lib/utils.ts'
import { GroupColorMenu } from './group-color-menu.tsx'
import type { DropTarget } from './lib/planner-dnd.ts'
import type { PlannerTask } from './lib/planner-task.ts'
import type { PlannerColorId, PlannerGroup } from './lib/task-group.ts'
import { groupColorStyle } from './planner-card-style.ts'
import { usePlanner } from './planner-context.ts'
import { PlannerTaskRow } from './planner-task-row.tsx'

interface PlannerGroupSectionProps {
  group: PlannerGroup
  /**
   * The list's top-level todos; subtodos render under their parent.
   */
  items: readonly PlannerTask[]
  /**
   * The list's open todos, subtodos included.
   */
  count: number
  onColorChange: (group: PlannerGroup, color: PlannerColorId) => void
  onRemove: (group: PlannerGroup) => void
}

/**
 * Where a dragged todo will land: a line in the list's colour with a dot
 * twice its height at the start.
 */
function ListDropIndicator(): ReactElement {
  return (
    <div aria-hidden className="pointer-events-none relative h-0">
      <div className="absolute top-[-1px] right-1 left-1 h-0.5 rounded-full bg-(--group-color)" />
      <div className="absolute top-[-2px] left-0.5 size-1 rounded-full bg-(--group-color)" />
    </div>
  )
}

/**
 * One list in the todo panel: a header with the list's colour ring, name,
 * open count and a collapse toggle after the count, over its todos. The whole section is a drop
 * zone: a todo dropped here joins the list, and comes off the calendar when
 * it was dragged from there.
 */
export function PlannerGroupSection({
  group,
  items,
  count,
  onColorChange,
  onRemove,
}: PlannerGroupSectionProps): ReactElement {
  const data: DropTarget = { kind: 'group', groupId: group.id }
  const { setNodeRef, isOver } = useDroppable({ id: `group:${group.id}`, data })
  const [collapsed, setCollapsed] = useSessionFlag(`reflect.planner.collapsed.${group.id}`, false)
  const Chevron = collapsed ? ChevronRight : ChevronDown
  const { listPreview } = usePlanner()
  const dropIndex = listPreview?.groupId === group.id ? listPreview.index : null
  return (
    <section
      ref={setNodeRef}
      aria-label={group.label}
      data-planner-group={group.id}
      style={groupColorStyle(group.color)}
      className={cn(
        'rounded-lg',
        isOver && 'bg-[color-mix(in_oklab,var(--group-color)_10%,transparent)]',
      )}
    >
      <div className="flex h-9 items-center gap-1 pr-2 pl-1">
        <GroupColorMenu
          group={group}
          onColorChange={(color) => onColorChange(group, color)}
          onRemove={() => onRemove(group)}
        />
        <h3 className="flex min-w-0 items-baseline gap-1.5 pl-1 text-sm font-medium text-text">
          <span className="truncate">{group.label}</span>
          <span className="flex-none font-normal tabular-nums text-text-muted">{count}</span>
        </h3>
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expand ${group.label}` : `Collapse ${group.label}`}
          onClick={() => setCollapsed(!collapsed)}
          className="flex size-5 flex-none items-center justify-center rounded-md text-text-muted outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          <Chevron aria-hidden className="size-3.5" />
        </button>
      </div>
      {collapsed ? null : (
        <div className="flex flex-col pl-1">
          {items.map((item, index) => (
            <Fragment key={item.key}>
              {dropIndex === index ? <ListDropIndicator /> : null}
              <PlannerTaskRow item={item} />
            </Fragment>
          ))}
          {dropIndex !== null && dropIndex >= items.length ? <ListDropIndicator /> : null}
        </div>
      )}
    </section>
  )
}
