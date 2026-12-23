import { randomUUID } from "node:crypto";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import type { checkBuildEvidence } from "./template-build";
import type { readImageFacts, ReportFinding } from "./template-metadata";

export type CheckError = { stage: string; errorClass: string };
export type TemplateCheckReport = {
  requestedSelector: string;
  templateId: string | null;
  buildIdentityMethod: string;
  buildEvidence: ReturnType<typeof checkBuildEvidence> | null;
  scanned: number | null;
  facts: ReturnType<typeof readImageFacts>["facts"] | null;
  findings: ReportFinding[];
  sandboxCreated: boolean;
  deletionConfirmed: boolean;
  errors: CheckError[];
};

export const errorClass = (error: unknown) => {
  const name = error instanceof Error ? error.constructor.name : "UnknownError";
  return /^[A-Za-z][A-Za-z0-9]{0,63}$/.test(name) ? name : "UnknownError";
};

export const reportPath = () => resolve(process.env.TEMPLATE_CHECK_REPORT || join(tmpdir(), `codenaya-template-check-${randomUUID()}.json`));

/** Replace atomically so even an existing public file becomes mode 0600. */
export const writeReport = (path: string, report: TemplateCheckReport) => {
  const temporary = `${path}.${randomUUID()}.tmp`;
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  try {
    writeFileSync(temporary, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600, flag: "wx" });
    renameSync(temporary, path);
  } finally {
    rmSync(temporary, { force: true }); // Remove our temporary file if writing or renaming failed.
  }
};
