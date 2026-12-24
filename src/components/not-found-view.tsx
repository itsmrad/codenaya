import type { ReactNode } from "react";
import Link from "next/link";

import { AppNavbar } from "@/components/app-navbar";
import { Button } from "@/components/ui/button";
import { AuthScene } from "@/features/auth/components/auth-scene";

import "./not-found.css";

type NotFoundViewProps = {
  title: string;
  description: string;
  /** Kept for callers; the scene has no small label. */
  label?: string;
  /** The page header. Defaults to the app bar, as the in-app "Project not found" needs. */
  header?: ReactNode;
  children?: ReactNode;
};

export const NotFoundView = ({
  title,
  description,
  header = <AppNavbar />,
  children,
}: NotFoundViewProps) => {
  return (
    <div className="not-found-in-app bg-background text-foreground">
      {header}
      <AuthScene
        words={
          <>
            <h1>{title}</h1>
            <p>{description}</p>
          </>
        }
      >
        <div className="auth-ask">
          <Button asChild size="lg" className="w-full">
            <Link href="/">Back to home</Link>
          </Button>
          {children}
        </div>
      </AuthScene>
    </div>
  );
};
