import { docsSearchIndex } from "../_shell/content";

/** Fetched when search opens. Reads no request data, so the build writes it once. */
export const GET = () => Response.json(docsSearchIndex());
