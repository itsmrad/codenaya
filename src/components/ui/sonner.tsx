"use client"

import {
  CircleCheckIcon,
  InfoIcon,
  Loader2Icon,
  OctagonXIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"

import { cn } from "@/lib/utils"

/**
 * A project on a phone has tabs at the bottom (58 px) and, on its Chat tab, the message box above them.
 * Sonner takes its phone offset up to 600 px and the other one from there on.
 * The chat's value is marked important because both rules match there, and Tailwind may print it first.
 */
const ABOVE_PHONE_TABS = [
  "[html:has([data-phone-tabs])_&]:[--clear:calc(74px+env(safe-area-inset-bottom))]",
  "[html:has([data-phone-tabs=chat])_&]:[--clear:calc(66px+env(safe-area-inset-bottom)+var(--chat-composer-height,0px))]!",
  "[html:has([data-phone-tabs])_&]:[--offset-bottom:var(--clear)]!",
  "[html:has([data-phone-tabs])_&]:[--mobile-offset-bottom:var(--clear)]!",
]

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className={cn("toaster group", ABOVE_PHONE_TABS)}
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "6px",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "gap-3! font-sans! shadow-float!",
          title: "text-[13px]! font-medium!",
          description: "text-xs! text-muted-foreground!",
          success: "[&_[data-icon]]:text-success",
          info: "[&_[data-icon]]:text-brand-text",
          warning: "[&_[data-icon]]:text-warning",
          error: "[&_[data-icon]]:text-destructive",
          actionButton: "rounded-md! bg-primary! text-xs! text-primary-foreground!",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
