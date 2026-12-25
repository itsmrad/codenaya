interface SettingsHeaderProps {
  title: string;
  description: string;
}

export const SettingsHeader = ({ title, description }: SettingsHeaderProps) => {
  return (
    <header className="space-y-3">
      {/* The line height last: a text size after it would drop it. */}
      <h1 className="text-[1.75rem] sm:text-4xl lg:text-[3.25rem] leading-none font-semibold tracking-[-0.045em] [word-spacing:0.05em]">
        {title}
      </h1>
      <p className="max-w-prose text-[15px] text-pretty text-muted-foreground">{description}</p>
    </header>
  );
};
