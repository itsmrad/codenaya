import type { Metadata } from "next";

import { ReportsList } from "@/features/feedback/components/reports-list";

export const metadata: Metadata = { title: "Reports · Admin", robots: { index: false } };

// Blocks on the session in the admin layout; see `instant` there.
export const instant = false;

const AdminReportsPage = () => (
  <>
    <header className="space-y-1">
      <h1 className="text-xl font-semibold tracking-tight">Reports</h1>
      <p className="text-sm text-muted-foreground">Problems users reported from the app.</p>
    </header>
    <ReportsList />
  </>
);

export default AdminReportsPage;
