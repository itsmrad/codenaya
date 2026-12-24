"use client";

import { useMemo } from "react";
import { BookOpenIcon } from "lucide-react";

import { ComposerMenu, useComposerMenu } from "@/components/composer-menu";

import type { Id } from "../../../../convex/_generated/dataModel";
import { useProjectSkills } from "../hooks/use-skills";
import { MAX_SLASH_SKILLS, parseSlashSkills } from "../parse-slash";

// The `/query` being typed after up to two finished leading `/name` tokens.
const SLASH_QUERY = new RegExp(
  `^\\s*(?:/[a-z0-9-]+\\s+){0,${MAX_SLASH_SKILLS - 1}}/([a-z0-9-]*)$`,
);

const useEnabledSkills = (projectId: Id<"projects">) => {
  const projectSkills = useProjectSkills(projectId);
  return useMemo(() => projectSkills?.filter((skill) => skill.enabled) ?? [], [projectSkills]);
};

/** Names a sent message may show as a skill chip. */
export const useEnabledSkillNames = (projectId: Id<"projects">) => {
  const enabledSkills = useEnabledSkills(projectId);
  return useMemo(() => new Set(enabledSkills.map((skill) => skill.name)), [enabledSkills]);
};

/**
 * State for the composer's `/` skills picker: the project's enabled skills
 * matching the `/query` at the end of the input's leading slash tokens.
 */
export const useSkillSlashMenu = (
  projectId: Id<"projects">,
  input: string,
  setInput: (value: string) => void,
) => {
  const enabledSkills = useEnabledSkills(projectId);

  const query = input.match(SLASH_QUERY)?.[1];
  const prefix = query === undefined ? "" : input.slice(0, -query.length - 1);
  const items = useMemo(() => {
    if (query === undefined) return [];
    const used = parseSlashSkills(prefix);
    return enabledSkills
      .filter((skill) => skill.name.includes(query) && !used.includes(skill.name))
      .sort(
        (a, b) =>
          Number(b.name.startsWith(query)) - Number(a.name.startsWith(query)),
      )
      .map(({ key, name, description }) => ({ key, value: name, label: `/${name}`, detail: description }));
  }, [enabledSkills, query, prefix]);

  return useComposerMenu(input, items, (name) => setInput(`${prefix}/${name} `));
};

/** The skills list shown above the composer while a `/name` is typed. */
export const SkillSlashMenu = ({ menu }: { menu: ReturnType<typeof useSkillSlashMenu> }) => (
  <ComposerMenu menu={menu} heading="Skills" hint="Type to search skills" icon={() => <BookOpenIcon />} />
);
