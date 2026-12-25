import { isPortOpen } from "./dev-server";
import type { Sandbox } from "./provider/types";

/**
 * Regex patterns to detect the port from dev server stdout.
 * Matches URLs like:
 *   http://localhost:5173/
 *   http://0.0.0.0:3000/
 *   http://127.0.0.1:8080
 *   https://localhost:4321/
 *   ➜  Local:   http://localhost:5173/
 *   ➜  Network: http://169.254.0.21:5173/
 */
const PORT_PATTERNS = [
  /https?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|[\d.]+):(\d+)/,
  /port\s+(\d+)/i,
  /listening\s+(?:on\s+)?(?:port\s+)?(\d+)/i,
];

/**
 * Parse a port number from dev server stdout/stderr.
 * Handles Vite, Next.js, CRA, Express, etc.
 */
export function parsePortFromOutput(output: string): number | null {
  for (const pattern of PORT_PATTERNS) {
    const match = output.match(pattern);
    if (match?.[1]) {
      const port = parseInt(match[1], 10);
      if (port > 0 && port < 65536) {
        return port;
      }
    }
  }
  return null;
}

/**
 * Wait for the dev server port to become available.
 *
 * Strategy:
 * 1. With `savedPort`, wait for exactly that one
 * 2. Check if the port was already detected from stdout
 * 3. If not, poll common dev server ports
 *
 * A printed port is only a hint: it counts once it accepts a connection.
 *
 * Returns the port number, or null if none answered in time.
 */
export async function waitForServerPort(
  sandbox: Sandbox,
  getDetectedPort: () => number | null,
  maxWaitMs = 60_000,
  savedPort?: number,
): Promise<number | null> {
  const start = Date.now();
  const checkInterval = 1500;
  const commonPorts = savedPort ? [savedPort] : [5173, 3000, 3001, 4321, 8080, 8000];

  while (Date.now() - start < maxWaitMs) {
    // First, check if stdout already told us the port
    const seen = getDetectedPort();
    const detected = savedPort ? null : seen;
    if (detected) {
      // Verify the port is actually responding
      const isOpen = await isPortOpen(sandbox, detected);
      if (isOpen) return detected;
    }

    // Fall back to scanning common ports
    for (const port of commonPorts) {
      if (getDetectedPort() !== seen) break; // The server just named its port: try that one
      if (port === 4000) continue; // Skip proxy port
      const isOpen = await isPortOpen(sandbox, port);
      if (isOpen) return port;
    }

    // Cut short as soon as the output names a port (#338): reading it costs no sandbox call.
    const nextScan = Date.now() + checkInterval;
    while (Date.now() < nextScan && getDetectedPort() === seen) {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  // A port that was only printed is not a running server.
  return null;
}
