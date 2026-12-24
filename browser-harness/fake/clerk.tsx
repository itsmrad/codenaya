"use client";

import type { ReactNode } from "react";

/** A user who is always signed in. Only what the app imports from Clerk. */
const session = {
  isLoaded: true,
  isSignedIn: true,
  userId: "user_alice",
  getToken: async () => "harness",
  signOut: async () => {},
};
const user = {
  isLoaded: true,
  isSignedIn: true,
  user: { id: "user_alice", firstName: "Alice", fullName: "Alice Example", imageUrl: "", externalAccounts: [] },
};
const Children = ({ children }: { children?: ReactNode }) => <>{children}</>;

export const useAuth = () => session;
export const useUser = () => user;
export const useReverification = <T,>(action: T) => action;
export const ClerkProvider = Children;
export const SignInButton = Children;
export const SignOutButton = Children;
export const SignIn = () => null;
export const SignUp = () => null;
export const UserProfile = () => null;

const Items = Object.assign(Children, { Action: () => null, Link: () => null });
export const UserButton = Object.assign(
  () => <button type="button" aria-label="Account" className="size-7 rounded-full bg-muted" />,
  { MenuItems: Items, Action: () => null, Link: () => null, UserProfilePage: () => null, UserProfileLink: () => null },
);
