/** Names a site can have at the host: the first part of its address, so what a DNS label allows. */
export const SITE_NAME_MAX_LENGTH = 63;

export const SITE_NAME = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** A site name to start from, out of any project name. "my-app" when nothing usable is left. */
export const siteNameFrom = (projectName: string) =>
  projectName
    .normalize("NFKD")
    .toLowerCase()
    .replace(/[\u0300-\u036f']/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, SITE_NAME_MAX_LENGTH)
    .replace(/^-+|-+$/g, "") || "my-app";
