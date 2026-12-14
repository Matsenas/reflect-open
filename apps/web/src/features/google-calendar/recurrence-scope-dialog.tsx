import { useState, type ReactElement } from 'react'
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
import type { EditScope } from './lib/google-event-edit.ts'

const SCOPE_LABELS: Record<EditScope, string> = {
  this: 'This event',
  following: 'This and following events',
  all: 'All events',
}

interface RecurrenceScopeDialogProps {
  /** What the dialog confirms: saving changes or deleting. */
  action: 'save' | 'delete'
  /** The scopes to offer, in order; the first is chosen to start with. */
  scopes: readonly EditScope[]
  onConfirm: (scope: EditScope) => void
  onCancel: () => void
}

/**
 * Asks which occurrences of a recurring event a save or a delete is for.
 * Mounted only while it is asked.
 */
export function RecurrenceScopeDialog({
  action,
  scopes,
  onConfirm,
  onCancel,
}: RecurrenceScopeDialogProps): ReactElement {
  const [scope, setScope] = useState<EditScope>(scopes[0] ?? 'this')
  const deleting = action === 'delete'
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onCancel()
        }
      }}
    >
      <DialogContent showCloseButton={false} className="sm:max-w-xs">
        <DialogHeader>
          <DialogTitle>{deleting ? 'Delete recurring event' : 'Save recurring event'}</DialogTitle>
          <DialogDescription>
            {deleting ? 'Which events should be deleted?' : 'Which events should change?'}
          </DialogDescription>
        </DialogHeader>
        <div role="radiogroup" aria-label="Events" className="flex flex-col gap-1">
          {scopes.map((option) => (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={scope === option}
              onClick={() => setScope(option)}
              className={cn(
                'flex items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-ring/50',
                scope === option && 'bg-surface-hover',
              )}
            >
              <span
                aria-hidden
                className={cn(
                  'flex size-3.5 flex-none items-center justify-center rounded-full border border-border-strong',
                  scope === option && 'border-accent',
                )}
              >
                {scope === option ? <span className="size-2 rounded-full bg-accent" /> : null}
              </span>
              {SCOPE_LABELS[option]}
            </button>
          ))}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button
            type="button"
            variant={deleting ? 'destructive' : 'default'}
            onClick={() => onConfirm(scope)}
          >
            {deleting ? 'Delete' : 'Save'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
