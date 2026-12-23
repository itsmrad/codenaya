// Its own module so `import()` of it keeps Session Replay out of the first load.
export { replayIntegration } from "@sentry/nextjs";
