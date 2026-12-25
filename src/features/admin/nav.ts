import type { SectionNavItem } from "@/components/section-nav";

export const ADMIN_URL = "/admin";
export const ADMIN_AUDIT_URL = "/admin/audit";
export const ADMIN_REPORTS_URL = "/admin/reports";

export const ADMIN_NAV: SectionNavItem[] = [
  { href: ADMIN_URL, label: "Models" },
  { href: ADMIN_AUDIT_URL, label: "Audit log" },
  { href: ADMIN_REPORTS_URL, label: "Reports" },
];
