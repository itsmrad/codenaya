import { Suspense } from "react";

import { PublicShell } from "@/components/landing/public-shell";
import { AuthPageLoading } from "@/features/auth/components/auth-page-loading";
import { AuthScene } from "@/features/auth/components/auth-scene";
import { PendingStartNote } from "@/features/auth/components/pending-start-note";

/**
 * Sign in and sign up: the visitor's own words over the landing page's land, and
 * the Clerk card standing on it. The navbar, the words and Clerk's form read the
 * pathname, unknown while prerendering these catch-all routes.
 */
const AuthLayout = ({ children }: { children: React.ReactNode }) => (
  <Suspense fallback={<AuthPageLoading />}>
    <PublicShell hero={<AuthScene words={<PendingStartNote />}>{children}</AuthScene>}>{null}</PublicShell>
  </Suspense>
);

export default AuthLayout;
