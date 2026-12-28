import type { ReactElement } from 'react'
import { Button } from '@/components/ui/button.tsx'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog.tsx'

interface GuestChangeDialogProps {
  /** The event's title, to name it. */
  title: string
  /** `notify` tells whether Google emails the guests about the change. */
  onConfirm: (notify: boolean) => void
  onCancel: () => void
}

/**
 * Asks before an event with other people on it moves or changes its times,
 * and whether to let them know. Mounted only while it is asked.
 */
export function GuestChangeDialog({
  title,
  onConfirm,
  onCancel,
}: GuestChangeDialogProps): ReactElement {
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
          <DialogTitle>Reschedule an event with guests?</DialogTitle>
          <DialogDescription>
            {`“${title}” has other people on it. Moving it changes their calendars too.`}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter className="sm:flex-wrap">
          <Button type="button" variant="outline" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" variant="outline" onClick={() => onConfirm(false)}>
            Don’t notify
          </Button>
          <Button type="button" onClick={() => onConfirm(true)}>
            Notify guests
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
