import {
  CreditCardIcon,
  GaugeIcon,
  KeyRoundIcon,
  LayoutPanelLeftIcon,
  PaletteIcon,
  PlugIcon,
  ScrollTextIcon,
  UserIcon,
  type LucideIcon,
} from "lucide-react";

import type { SectionNavItem } from "@/components/section-nav";
import { AI_PROVIDERS_SETTINGS_URL, BILLING_SETTINGS_URL } from "@/features/billing/settings-urls";

export { AI_PROVIDERS_SETTINGS_URL, BILLING_SETTINGS_URL };

export const SETTINGS_URL = "/settings";
export const ACCOUNT_SETTINGS_URL = "/settings/account";
export const SKILLS_SETTINGS_URL = "/settings/skills";
export const USAGE_SETTINGS_URL = "/settings/usage";
export const WORKSPACE_SETTINGS_URL = "/settings/workspace";


/**
 * Every settings tab, in display order. Drives both the desktop sidebar and
 * the mobile tabs, so a new tab (AI providers, Skills, Billing) is one entry
 * here plus its page under `src/app/settings/`. The icons are the command palette's.
 */
export const SETTINGS_NAV: (SectionNavItem & { icon: LucideIcon })[] = [
  { href: ACCOUNT_SETTINGS_URL, label: "Account", icon: UserIcon },
  { href: AI_PROVIDERS_SETTINGS_URL, label: "AI providers", icon: KeyRoundIcon },
  { href: SKILLS_SETTINGS_URL, label: "Skills", icon: ScrollTextIcon },
  { href: USAGE_SETTINGS_URL, label: "Usage", icon: GaugeIcon },
  { href: BILLING_SETTINGS_URL, label: "Billing", icon: CreditCardIcon },
  { href: "/settings/integrations", label: "Integrations", icon: PlugIcon },
  { href: WORKSPACE_SETTINGS_URL, label: "Workspace", icon: LayoutPanelLeftIcon },
  { href: "/settings/appearance", label: "Appearance", icon: PaletteIcon },
];
