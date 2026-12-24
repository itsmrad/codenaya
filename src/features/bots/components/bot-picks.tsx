"use client";

import { Checkbox } from "@/components/ui/checkbox";
import { FieldDescription, FieldLegend, FieldSet } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { useProjectConnections } from "@/features/integrations/hooks/use-integrations";
import { useProjectSkills } from "@/features/skills/hooks/use-skills";

import type { Id } from "../../../../convex/_generated/dataModel";
import type { BotForm } from "../form";

/** The editor's tick lists: tools, and the project's connections and skills. */

export const CheckList = ({
  heading,
  options,
  picked,
  onChange,
}: {
  heading?: string;
  options: { value: string; label: string; note?: string }[];
  picked: string[];
  onChange: (picked: string[]) => void;
}) => (
  <div>
    {heading && <p className="mb-1.5 text-xs text-muted-foreground">{heading}</p>}
    <div className="grid gap-x-4 sm:grid-cols-2">
      {options.map(({ value, label, note }) => (
        <label key={value} className="flex min-w-0 cursor-pointer items-start gap-2.5 py-1.5 text-sm">
          <Checkbox
            className="mt-0.5"
            checked={picked.includes(value)}
            onCheckedChange={(on) => onChange(on === true ? [...picked, value] : picked.filter((name) => name !== value))}
          />
          <span className="min-w-0 break-words">
            {label}
            {note && <span className="block text-xs text-muted-foreground">{note}</span>}
          </span>
        </label>
      ))}
    </div>
  </div>
);

/**
 * The choices plus every pick that isn't one of them any more, so the owner can
 * untick it.
 */
const withStalePicks = (options: { value: string; label: string; note?: string }[], picked: string[]) => [
  ...options,
  ...picked
    .filter((value) => !options.some((option) => option.value === value))
    .map((value) => ({ value, label: "Removed item", note: "No longer in this project" })),
];

export const ProjectPicks = ({
  projectId,
  form,
  patch,
}: {
  projectId: Id<"projects">;
  form: BotForm;
  patch: (changes: Partial<BotForm>) => void;
}) => {
  const skills = useProjectSkills(projectId);
  const connections = useProjectConnections(projectId);

  // What is off in the project grants a bot nothing, so it is listed only while ticked.
  const off = "Off in this project";
  const skillOptions = skills
    ?.filter((skill) => skill.enabled || form.skillKeys.includes(skill.key))
    .map((skill) => ({ value: skill.key, label: skill.name, note: skill.enabled ? undefined : off }));
  const connectionOptions = connections
    ?.filter((link) => link.enabled || form.connectionIds.includes(link._id))
    .map((link) => ({ value: link._id, label: link.connection.label, note: link.enabled ? undefined : off }));

  return (
    <>
      {(
        [
          ["Connections", connectionOptions, "connectionIds", "This project has no connections switched on."],
          ["Skills", skillOptions, "skillKeys", "This project has no skills switched on."],
        ] as const
      ).map(([title, options, key, none]) => (
        <FieldSet key={key} className="gap-1">
          <FieldLegend variant="label" className="mb-0">{title}</FieldLegend>
          {options === undefined ? (
            <Spinner />
          ) : options.length === 0 && form[key].length === 0 ? (
            <FieldDescription>{none}</FieldDescription>
          ) : (
            <CheckList
              options={withStalePicks(options, form[key])}
              picked={form[key]}
              // Ids come from the options; the server checks them.
              onChange={(picked) => patch({ [key]: picked } as Partial<BotForm>)}
            />
          )}
        </FieldSet>
      ))}
    </>
  );
};
