import { cn } from "@/lib/utils";

export interface CodenayaLogoProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
  blinking?: boolean;
  /** Hide from assistive tech when nearby text already says what it means. */
  decorative?: boolean;
}

/**
 * The dawn mark: a C on the 5x5 glyph grid, with the sun rising in its opening.
 * The letter inherits the text colour (currentColor); the dot is the scene sun.
 * The same shapes are in app/icon.svg and public/logo.svg.
 */
export function CodenayaLogo({
  size = 24,
  className,
  blinking = false,
  decorative = false,
  ...props
}: CodenayaLogoProps) {
  const a11y = decorative
    ? { "aria-hidden": true }
    : { role: "img", "aria-label": "Codenaya" };

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="-0.25 -0.25 5.5 5.5"
      width={size}
      height={size}
      fill="none"
      className={cn("shrink-0 select-none", className)}
      {...a11y}
      {...props}
    >
      <path
        fill="currentColor"
        d="M2 0H4V1H3A1 1 0 0 1 2 2V3A1 1 0 0 1 3 4H4V5H2A1 1 0 0 1 1 4A1 1 0 0 1 0 3V2A1 1 0 0 1 1 1A1 1 0 0 1 2 0Z"
      />
      <circle
        cx="4.5"
        cy="2.5"
        r=".5"
        // The fallback is for global-error, which renders without globals.css.
        fill="var(--color-scene-sun, #ffd23f)"
        className={cn(blinking && "animate-logo-cursor-blink motion-reduce:animate-none")}
      />
    </svg>
  );
}
