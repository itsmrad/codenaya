import type { Metadata } from "next";
import { SignIn } from "@clerk/nextjs";

import { AuthCardLoading } from "@/features/auth/components/auth-scene";

export const metadata: Metadata = { title: "Sign in — Codenaya" };

// The page itself is prerendered, words and land included; Clerk's later steps below it are not.
export const generateStaticParams = () => [{ "sign-in": [] }];

const SignInPage = () => {
  return <SignIn fallback={<AuthCardLoading />} />;
};

export default SignInPage;
