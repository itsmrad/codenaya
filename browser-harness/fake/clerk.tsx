"use client";

import { type ReactNode, useSyncExternalStore } from "react";

/** A user who is signed in, unless a test says otherwise. Only what the app imports from Clerk. */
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

declare global {
  interface Window {
    /** What a test has Clerk say about the visitor; an "auth" event tells the page. Undefined inside: no answer yet. */
    __auth?: { isLoaded: boolean; isSignedIn?: boolean };
  }
}
const onAnswer = (tell: () => void) => {
  window.addEventListener("auth", tell);
  return () => window.removeEventListener("auth", tell);
};
export const useAuth = () => useSyncExternalStore<{ isLoaded: boolean; isSignedIn?: boolean }>(onAnswer, () => window.__auth ?? session, () => session);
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
