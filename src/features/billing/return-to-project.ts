const KEY = "codenaya:billing-from";
const PROJECT_PATH = /^\/projects\/[a-z0-9]+$/;

/** Remembers, for this tab, the project the user left to get credits. The payment page can't carry it. */
export const rememberProjectForBilling = (projectId: string) => {
  try {
    sessionStorage.setItem(KEY, `/projects/${projectId}`);
  } catch {
    // Storage unavailable: the page after checkout has its link to Billing.
  }
};

/** Where to go back to, or null. Only ever a project of this app. */
export const projectPathForBilling = () => {
  try {
    const path = sessionStorage.getItem(KEY);
    return path && PROJECT_PATH.test(path) ? path : null;
  } catch {
    return null;
  }
};
