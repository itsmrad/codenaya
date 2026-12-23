import { ConvexHttpClient, type HttpMutationOptions } from "convex/browser";
import type { ArgsAndOptions, FunctionReference } from "convex/server";

let client: ConvexHttpClient | null = null;

function getConvexClient(): ConvexHttpClient {
  if (!client) {
    const url = process.env.NEXT_PUBLIC_CONVEX_URL;
    if (!url) {
      throw new Error(
        "NEXT_PUBLIC_CONVEX_URL is not set. Configure it to call Convex from the server."
      );
    }
    client = new ConvexHttpClient(url);
  }
  return client;
}

/**
 * `ConvexHttpClient` queues mutations by default, and one client serves every
 * request of a server instance, so writes skip the queue: a slow one must not
 * stall everyone else's. Callers that need order `await` each call.
 */
const unqueuedMutation =
  (target: ConvexHttpClient) =>
  <Mutation extends FunctionReference<"mutation">>(
    mutation: Mutation,
    ...[args, options]: ArgsAndOptions<Mutation, HttpMutationOptions>
  ) =>
    target.mutation(
      mutation,
      ...([args, { skipQueue: true, ...options }] as ArgsAndOptions<Mutation, HttpMutationOptions>),
    );

/**
 * Server-side Convex client. It is created on first property access rather
 * than at import time, so importing this module never requires
 * NEXT_PUBLIC_CONVEX_URL (e.g. during `next build` page-data collection).
 */
export const convex = new Proxy({} as ConvexHttpClient, {
  get(_target, prop) {
    const target = getConvexClient();
    if (prop === "mutation") return unqueuedMutation(target);
    const value = Reflect.get(target, prop, target);
    return typeof value === "function" ? value.bind(target) : value;
  },
});
