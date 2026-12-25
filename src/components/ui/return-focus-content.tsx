"use client"

import * as React from "react"
import * as DialogPrimitive from "@radix-ui/react-dialog"

type ContentProps = React.ComponentProps<typeof DialogPrimitive.Content>

/** Where each dialog on screen gives focus back to, newest dialog last. */
const mounted: HTMLElement[][] = []

let lastFocused: HTMLElement | null = null
globalThis.document?.addEventListener("focusin", ({ target }) => {
  lastFocused = target as HTMLElement
})

/** What to focus when a dialog that opens now closes again, best first. */
function findReturnTargets() {
  const targets: HTMLElement[] = []
  let element = document.activeElement as HTMLElement | null
  // A dialog that loads late can open just after its menu went away, and before
  // the menu gives focus back. The removed item still leads to the menu's button.
  if (element === document.body && lastFocused && !lastFocused.isConnected) element = lastFocused
  while (element && element !== document.body) {
    targets.push(element)
    // A menu or popover may close as the dialog opens: next best is its button.
    const popup: Element | null = element.closest('[role="menu"], [role="dialog"]')
    element =
      popup?.matches('[role="menu"]')
        ? document.getElementById(popup.getAttribute("aria-labelledby") ?? "")
        : popup && document.querySelector<HTMLElement>(`[aria-controls="${popup.id}"]`)
  }
  // So may the dialog below, such as the command palette.
  return [...targets, ...(mounted.at(-1) ?? [])]
}

/**
 * The content of a dialog, sheet or alert dialog. Radix gives focus back only
 * to its own trigger; this gives it back to whatever opened the dialog.
 * Must be a direct child of the Radix portal, so it mounts when the dialog opens.
 */
export function ReturnFocusContent({
  as: Content = DialogPrimitive.Content,
  onCloseAutoFocus,
  ...props
}: ContentProps & { as?: React.FunctionComponent<ContentProps> }) {
  // Read while rendering: an `autoFocus` field takes focus before any effect.
  const [targets] = React.useState(findReturnTargets)

  React.useLayoutEffect(() => {
    mounted.push(targets)
    return () => {
      mounted.splice(mounted.indexOf(targets), 1)
    }
  }, [targets])

  return (
    <Content
      {...props}
      onCloseAutoFocus={(event) => {
        onCloseAutoFocus?.(event)
        // Not prevented here: Radix then focuses the trigger, if there is one.
        for (const target of targets) {
          // The caller handled it, or something already has focus.
          if (event.defaultPrevented || document.activeElement !== document.body) return
          target.focus()
        }
      }}
    />
  )
}
