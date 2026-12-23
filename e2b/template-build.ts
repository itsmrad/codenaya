/** Cache-time evidence only; E2B 2.19.2 does not report a running build ID. */
export type TemplateBuild = { buildID: string; status: string; createdAt: string; finishedAt: string | null };
export type TemplateDetails = { templateID: string; builds: TemplateBuild[] };

export const checkBuildEvidence = (requested: string, templateId: string, details: TemplateDetails | null, ctimeMs: number | null) => {
  const requestedBuild = requested.includes(":") ? requested.slice(requested.lastIndexOf(":") + 1) : "";
  const build = details?.builds.find(({ buildID }) => buildID === requestedBuild);
  const window = build ? [build.createdAt, build.finishedAt] : null;
  // No slack: API timestamps and stat ctimeMs both retain subsecond precision.
  const validWindow = (candidate: TemplateBuild) => candidate.finishedAt !== null &&
    Number.isFinite(Date.parse(candidate.createdAt)) && Number.isFinite(Date.parse(candidate.finishedAt)) &&
    Date.parse(candidate.createdAt) <= Date.parse(candidate.finishedAt);
  const matches = ctimeMs === null || !Number.isFinite(ctimeMs) ? [] : details?.builds.filter((candidate) =>
    validWindow(candidate) && ctimeMs >= Date.parse(candidate.createdAt) && ctimeMs <= Date.parse(candidate.finishedAt!),
  ) ?? [];
  const confirmedBuild = matches.length === 1 ? matches[0].buildID : null;
  return {
    requestedBuild: requestedBuild || null,
    confirmedBuild,
    ctimeMs,
    window,
    passed: Boolean(build && /^(?:ready|success)$/.test(build.status) && details?.templateID === templateId &&
      details.builds.every((candidate) => !/^(?:ready|success)$/.test(candidate.status) || validWindow(candidate)) &&
      confirmedBuild === requestedBuild),
  };
};
