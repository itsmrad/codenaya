import { SettingsListItem, SettingsRow } from "@/features/settings/components/settings-section";

import type { SkillSource } from "../types";

const SOURCE_LABELS: Record<SkillSource, string> = {
  builtin: "Built-in",
  user: "Custom",
  github: "GitHub",
};

interface SkillCardProps {
  name: string;
  description: string;
  source: SkillSource;
  /** Extra details under the description, such as where it is used. */
  meta?: React.ReactNode;
  /** Buttons on the right; they wrap below the details on phones. */
  actions: React.ReactNode;
}

/** One skill in the Settings → Skills gallery. */
export const SkillCard = ({
  name,
  description,
  source,
  meta,
  actions,
}: SkillCardProps) => (
  <SettingsListItem label={name}>
    <SettingsRow
      label={(
        <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
          <span className="max-w-full truncate font-mono">{name}</span>
          <span className="text-sm font-normal text-muted-foreground">{SOURCE_LABELS[source]}</span>
        </span>
      )}
      help={(
        <div className="space-y-1">
          <p className="line-clamp-2">{description}</p>
          {meta && <p>{meta}</p>}
        </div>
      )}
    >
      {actions}
    </SettingsRow>
  </SettingsListItem>
);
