/** Why publishing to the owner's Vercel account failed, in words. The host's own text never reaches the browser: it could quote a token. */
export const HOSTING_FAILURES = {
  cross_origin: [403, "Cross-site request refused"],
  invalid_request: [400, "Check what you entered and try again"],
  not_found: [404, "Project not found"],
  internal: [500, "Something went wrong. Try again"],

  not_connected: [409, "Connect your Vercel account first"],
  token_rejected: [400, "Vercel didn't accept this token. It may be wrong, deleted or expired. Connect again with a new one"],
  not_allowed: [400, "Vercel didn't accept this token, or it can't make projects in this team. Connect again with a new one"],
  payment_needed: [402, "Vercel asks you to update your payment details first. Look at the billing page in Vercel"],
  host_limit: [502, "Your Vercel account is at its limit. Try again later"],
  host_refused: [502, "Vercel refused this. Look at your Vercel dashboard, then try again"],
  host_unreachable: [502, "Vercel didn't respond. Try again"],

  name_needed: [400, "Use letters a to z, numbers and hyphens for the address, at most 63"],
  name_taken: [409, "Your Vercel account already has a project with this name. Choose another one"],
  site_gone: [409, "This site was deleted in Vercel. Choose a name to publish it again"],
  busy: [409, "This project is being published already"],
  nothing_to_publish: [400, "There is no app to publish yet. Build one first"],
  unsupported_app: [400, "Only Next.js, Vite, TanStack Start and plain HTML apps can be published from here. Export this one to GitHub and connect it in Vercel"],
  needs_nitro: [400, "A TanStack Start app needs the Nitro plugin to run on Vercel. Ask the agent: “Add the nitro Vite plugin so this app runs on Vercel”"],
  too_large: [400, "This project has too many files to publish"],
  files_changing: [409, "The project kept changing while we read it. Try again once nothing is editing it"],
  files_unreadable: [502, "We couldn't read all files of this project. Try again"],
  secrets_unreadable: [409, "We couldn't open all secret variables. Save them again, or publish without them"],
  variables_refused: [400, "Vercel refused an environment variable. Check their names, then try again"],
  build_failed: [502, "The app didn't build on Vercel. Ask the agent to check the build, or open the build log"],
  no_address: [502, "The app was built, but it has no public address. Look at its domains in Vercel"],
} as const satisfies Record<string, readonly [status: number, message: string]>;

export type HostingFailureCode = keyof typeof HOSTING_FAILURES;

export const hostingFailureMessage = (code: string | undefined) =>
  HOSTING_FAILURES[code !== undefined && Object.hasOwn(HOSTING_FAILURES, code) ? (code as HostingFailureCode) : "internal"][1];
