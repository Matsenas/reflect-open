/**
 * A ref callback that focuses its element once mounted without scrolling any
 * container to it, unlike `autoFocus`: for fields that open in place inside
 * a scrolled view.
 */
export function focusWithoutScrolling(element: HTMLElement | null): void {
  element?.focus({ preventScroll: true })
}
