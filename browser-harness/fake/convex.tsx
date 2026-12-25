"use client";

import type { ReactNode } from "react";
import { ConvexProviderWithAuth, type ConvexReactClient } from "convex/react";
import { type FunctionReference, getFunctionName } from "convex/server";
import { ConvexError, type Value } from "convex/values";

type Kind = "query" | "mutation" | "action";
type Ref = FunctionReference<Kind>;
type Answer = { value: unknown } | { error: string; data?: Value };

declare global {
  interface Window {
    /** Runs a real Convex function in the test's process (harness.ts). */
    __convex: (kind: Kind, name: string, args: unknown) => Promise<Answer>;
    /** Reads every open query again, after the test changed rows by itself. */
    __refresh: () => Promise<void>;
  }
}

const call = async (kind: Kind, ref: Ref, args: unknown = {}) => {
  const answer = await window.__convex(kind, getFunctionName(ref), args);
  if (!("error" in answer)) return answer.value;
  throw answer.data === undefined ? new Error(answer.error) : new ConvexError(answer.data);
};

interface Watched {
  ref: Ref;
  args: unknown;
  listeners: Set<() => void>;
  json?: string;
  value?: unknown;
  error?: Error;
  reads: number;
}
const watched = new Map<string, Watched>();

const read = async (query: Watched) => {
  const turn = ++query.reads;
  let value: unknown;
  let error: Error | undefined;
  try {
    value = await call("query", query.ref, query.args);
  } catch (thrown) {
    error = thrown as Error;
  }
  if (turn !== query.reads) return;
  const json = error ? `error ${error.message}` : JSON.stringify(value);
  // As with the real client, an unchanged answer stays the same object.
  if (json === query.json) return;
  Object.assign(query, { json, value, error });
  for (const listener of [...query.listeners]) listener();
};
const refresh = async () => {
  await Promise.all([...watched.values()].filter(({ listeners }) => listeners.size).map(read));
};
if (typeof window !== "undefined") window.__refresh = refresh;

const write = (kind: Kind) => async (ref: Ref, args?: unknown) => {
  const value = await call(kind, ref, args);
  await refresh();
  return value;
};

/** What the hooks of `convex/react` ask of a client. Optimistic updates are left out. */
const client = {
  watchQuery: (ref: Ref, args: unknown = {}) => {
    const key = `${getFunctionName(ref)} ${JSON.stringify(args)}`;
    const query: Watched = watched.get(key) ?? { ref, args, listeners: new Set(), reads: 0 };
    watched.set(key, query);
    return {
      onUpdate: (listener: () => void) => {
        query.listeners.add(listener);
        if (query.listeners.size === 1) void read(query);
        return () => void query.listeners.delete(listener);
      },
      localQueryResult: () => {
        if (query.error) throw query.error;
        return query.value;
      },
      journal: () => undefined,
    };
  },
  query: (ref: Ref, args?: unknown) => call("query", ref, args),
  mutation: write("mutation"),
  action: write("action"),
  setAuth: (_token: unknown, onChange: (signedIn: boolean) => void) => onChange(true),
  clearAuth: () => {},
  connectionState: () => ({ isWebSocketConnected: true, hasEverConnected: true, connectionRetries: 0, hasInflightRequests: false }),
  subscribeToConnectionState: () => () => {},
  logger: console,
} as unknown as ConvexReactClient;

const signedIn = { isLoading: false, isAuthenticated: true, fetchAccessToken: async () => "harness" };
const useSignedIn = () => signedIn;

/** Takes the place of the one in `convex/react-clerk`, with a client that has no network. */
export const ConvexProviderWithClerk = ({ children }: { children: ReactNode }) => (
  <ConvexProviderWithAuth client={client} useAuth={useSignedIn}>{children}</ConvexProviderWithAuth>
);
