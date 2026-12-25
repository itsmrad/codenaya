/**
 * The name in a public profile's address, /u/<handle>. Shared with Convex, so
 * it stays free of path aliases.
 */
export const MIN_HANDLE_LENGTH = 3;
export const MAX_HANDLE_LENGTH = 30;

/** Names that would look like a part of the site or like us. */
const RESERVED: ReadonlySet<string> = new Set([
  "about", "account", "admin", "administrator", "anonymous", "api", "app", "auth", "billing", "blog", "bot", "bots",
  "contact", "deleted", "docs", "everyone", "help", "home", "import", "info", "landing", "legal", "login", "logout",
  "mail", "moderator", "new", "news", "null", "official", "owner", "preview", "pricing", "privacy", "profile",
  "projects", "refunds", "root", "security", "settings", "showcase", "sign-in", "sign-up", "signin", "signup", "staff",
  "status", "support", "system", "team", "terms", "undefined", "user", "users", "webmaster", "www",
]);

export const normalizeHandle = (handle: string) => handle.trim().toLowerCase();

/** What is wrong with a normalized handle, or null. */
export const handleError = (handle: string): string | null => {
  if (handle.length < MIN_HANDLE_LENGTH || handle.length > MAX_HANDLE_LENGTH) {
    return `Use ${MIN_HANDLE_LENGTH} to ${MAX_HANDLE_LENGTH} characters`;
  }
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(handle)) {
    return "Use letters a to z, digits, and single hyphens between them";
  }
  if (RESERVED.has(handle) || handle.includes("codenaya")) return "This handle is reserved. Choose another one.";
  return null;
};

export const profilePath = (handle: string) => `/u/${handle}`;
