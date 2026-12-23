import { CREDENTIAL_TOKEN_PATTERNS } from "../integrations/credential-guard";
import { scanProject, type ScanEnvVar, type ScanFile, type ScanFinding } from "../security/scan-project";

/** The project check's findings for share links. Isomorphic: `convex/shareCheck.ts` and the share route use it. */

/** `id` is what the owner accepts: a digest of the rule and matched lines, never the text. */
export type ShareFinding = ScanFinding & { id: string };

/** What the owner was shown and accepted. */
export type AcceptedFindings = { ids: string[]; tooLarge: boolean };

/** Findings one link can hold; a project with more counts as too large to scan. */
export const MAX_FINDINGS = 500;

/** Advice about the owner's own database, not something the shared files give away. */
const NOT_FOR_SHARING = "supabase-no-rls";

const GOOGLE = CREDENTIAL_TOKEN_PATTERNS.find(({ label }) => label === "google")!;
// Plain configuration literals only: at most 16 fields, 64 whitespace characters,
// 64 characters per name, and 512 per string value.
const SPACE = String.raw`[ \t\r\n]{0,64}`;
const IDENTIFIER = String.raw`[A-Za-z_$][\w$]{0,63}`;
const NAME = String.raw`(?:${IDENTIFIER}|"${IDENTIFIER}"|'${IDENTIFIER}')`;
const VALUE = String.raw`(?:"[^"\\\r\n{}$]{0,512}"|'[^'\\\r\n{}$]{0,512}'|\x60[^\x60\\\r\n{}$]{0,512}\x60|${IDENTIFIER}(?:\.${IDENTIFIER}){1,7})`;
const PAIR = String.raw`${NAME}${SPACE}:${SPACE}${VALUE}`;
const PLAIN_OBJECT = new RegExp(String.raw`\{${SPACE}${PAIR}(?:${SPACE},${SPACE}${PAIR}){0,15}${SPACE}(?:,${SPACE})?\}`, "g");
const FIELD = new RegExp(String.raw`(${NAME})${SPACE}:${SPACE}(${VALUE})`, "g");
const WEB_API_KEY = /^(["'`])AIza[\w-]*\1$/;

/** Blanks the public web key only in a complete, plain Firebase configuration. */
function withoutFirebaseWebKey(content: string) {
  return content.replace(PLAIN_OBJECT, (object) => {
    const fields = [...object.matchAll(FIELD)];
    const nameOf = (name: string) => name.replace(/["']/g, "");
    if (!fields.some(([, name]) => ["authDomain", "projectId"].includes(nameOf(name)))) return object;
    return object.replace(FIELD, (pair, name: string, value: string) =>
      nameOf(name) === "apiKey" && WEB_API_KEY.test(value)
        ? pair.slice(0, pair.length - value.length) + " ".repeat(value.length)
        : pair,
    );
  });
}

/**
 * High-risk findings in the files a link shares and in `envVars`, or null when
 * there are too many. An accepted finding keeps its id when its line moves; a
 * changed line gets a new one.
 */
export async function shareFindings(
  files: readonly ScanFile[],
  envVars: readonly ScanEnvVar[],
  projectId: string,
): Promise<ShareFinding[] | null> {
  // Split once per path, not once per finding.
  const linesByPath = new Map<string, { lines: string[]; withoutWebKey: string[] }[]>();
  const linesOf = (path: string) => {
    let entries = linesByPath.get(path);
    if (!entries) {
      entries = files.flatMap(({ path: other, content }) =>
        other === path && content !== undefined
          ? [{ lines: content.split("\n"), withoutWebKey: withoutFirebaseWebKey(content).split("\n") }]
          : [],
      );
      linesByPath.set(path, entries);
    }
    return entries;
  };

  const highRisk = scanProject(files, envVars).filter(
    ({ severity, rule }) => severity === "high" && rule !== NOT_FOR_SHARING,
  );
  const findings = highRisk.filter(
    ({ file, line, rule }) =>
      rule !== GOOGLE.label ||
      line === null ||
      linesOf(file).some(({ withoutWebKey }) => withoutWebKey[line - 1]?.match(GOOGLE.pattern)),
  );
  if (findings.length > MAX_FINDINGS) return null;

  const matchedText = ({ file, line, rule }: ScanFinding) => {
    if (rule === "public-env-secret") return envVars.filter(({ key }) => file === `env:${key}`).map(({ value }) => value);
    return linesOf(file).map(({ lines }) => {
      if (line === null) return lines;
      // This rule matches a key's first line; the key itself is on the lines below.
      let end = line;
      if (rule === "private-key") {
        while (end < lines.length && !lines[end - 1].includes("-----END ")) end++;
      }
      return lines.slice(line - 1, end).map((text) => text.trim());
    });
  };
  return await Promise.all(
    findings.map(async (finding) => {
      // The project id is the per-project salt: random, fixed, and known before anything is accepted.
      const text = JSON.stringify([projectId, finding.rule, matchedText(finding)]);
      const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
      const id = Array.from(new Uint8Array(digest, 0, 16), (byte) => byte.toString(16).padStart(2, "0")).join("");
      return { ...finding, id };
    }),
  );
}
