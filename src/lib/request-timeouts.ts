/**
 * ky timeout for browser calls to our own routes that write or can run past its
 * 10 s default. Just over the 300 s function limit: if the browser gives up
 * first, the server still finishes and the user's retry does the work twice.
 */
export const SERVER_ROUTE_TIMEOUT_MS = 310_000;

/** How long the editor waits for a quick edit; the route has to answer sooner. */
export const QUICK_EDIT_TIMEOUT_MS = 30_000;
