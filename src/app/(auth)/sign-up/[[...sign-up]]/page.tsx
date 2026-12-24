import type { Metadata } from "next";
import { SignUp } from "@clerk/nextjs";

import { AuthCardLoading } from "@/features/auth/components/auth-scene";

export const metadata: Metadata = { title: "Sign up — Codenaya" };

// The page itself is prerendered, words and land included; Clerk's later steps below it are not.
export const generateStaticParams = () => [{ "sign-up": [] }];

const SignUpPage = () => {
  return <SignUp fallback={<AuthCardLoading signUp />} />;
};

export default SignUpPage;
