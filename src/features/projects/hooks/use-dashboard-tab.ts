import { useSearchParams } from "next/navigation";

export type DashboardTab = "projects" | "templates" | "community" | "archived";

/** The dashboard's tab, in the address: a reload or a shared link keeps it, and a plain visit opens on your projects. */
export const useDashboardTab = () => {
  const param = useSearchParams().get("tab");
  const tab: DashboardTab =
    param === "templates" || param === "community" || param === "archived" ? param : "projects";

  const setTab = (next: string) => {
    const url = new URL(window.location.href);
    if (next === "projects") url.searchParams.delete("tab");
    else url.searchParams.set("tab", next);
    window.history.replaceState(null, "", url);
  };

  return [tab, setTab] as const;
};
