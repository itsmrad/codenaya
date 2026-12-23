/**
 * The Billing tab's requests. `POST /api/billing/{checkout,portal}` answer
 * `{ url }`, `{cancel,uncancel}` a status; each fails with `{ code? }`, which
 * the UI shows as short copy.
 */

export type CheckoutSku = "pro_monthly" | "top_up";

const ON_HOLD_MESSAGE = "Billing is on hold for your account. Contact support.";

const CODE_MESSAGES: Record<string, string> = {
  cross_origin: "That request was blocked. Reload the page and try again.",
  billing_on_hold: ON_HOLD_MESSAGE,
  on_hold: ON_HOLD_MESSAGE,
  checkout_unknown:
    "We couldn't confirm the checkout was created. Please wait a minute before trying again — if it keeps happening, contact support.",
  // Only provider evidence releases an unfinished checkout, never time alone.
  checkout_pending:
    "You already have a checkout open. Finish that one first. An unfinished one can take a day or more to clear; if it still blocks you after that, contact support.",
  already_subscribed: "You're already on Pro.",
  not_pro: "Credit top-ups are for Pro subscribers.",
  top_up_cap: "You've reached the limit of active top-ups.",
  support_required: "Your account needs a quick check first. Contact support.",
  email_required: "Add a verified email to your account first.",
  checkout_unavailable: "Checkout is unavailable right now. Try again shortly.",
  checkout_failed: "Checkout is unavailable right now. Try again shortly.",
  billing_unavailable: "Billing is temporarily unavailable. Try again shortly.",
  unavailable: "Billing is temporarily unavailable. Try again shortly.",
  portal_unavailable: "The billing portal isn't available right now. Try again later, or contact support.",
  not_subscribed: "You don't have a subscription to change.",
  control_pending: "A change to your subscription is already being confirmed.",
  expired: "This subscription can't be continued. You can subscribe again once it has ended.",
  provider_refused:
    "The change wasn't accepted, so your subscription is the same as before. Try again, or contact support if it keeps happening.",
};

const STATUS_MESSAGES: Record<number, string> = {
  401: "Your session expired. Sign in again to continue.",
  404: "Billing isn't available right now.",
  429: "Too many attempts. Wait a minute and try again.",
  502: CODE_MESSAGES.billing_unavailable,
  503: CODE_MESSAGES.billing_unavailable,
};

const GENERIC_MESSAGE = "Couldn't start checkout. Try again.";

/** The copy for a failed request: by its code, else its status, else `generic`. */
export const checkoutErrorMessage = (status: number, code?: unknown, generic = GENERIC_MESSAGE) =>
  (typeof code === "string" && Object.hasOwn(CODE_MESSAGES, code) ? CODE_MESSAGES[code] : undefined) ??
  (Object.hasOwn(STATUS_MESSAGES, status) ? STATUS_MESSAGES[status] : generic);

async function post(path: string, payload: object, generic: string): Promise<{ fields: Record<string, unknown> } | { error: string }> {
  let res: Response;
  try {
    res = await fetch(`/api/billing/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    return { error: generic };
  }
  const body: unknown = await res.json().catch(() => null);
  const fields = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
  return res.ok ? { fields } : { error: checkoutErrorMessage(res.status, fields.code, generic) };
}

/** Asks for a hosted page's URL. Only an https URL is returned for navigation. */
async function postForUrl(path: string, payload: object, generic: string): Promise<{ url: string } | { error: string }> {
  const result = await post(path, payload, generic);
  if ("error" in result) return result;
  const { url } = result.fields;
  return typeof url === "string" && url.startsWith("https://") ? { url } : { error: generic };
}

export const startCheckout = (sku: CheckoutSku) => postForUrl("checkout", { sku }, GENERIC_MESSAGE);

export const openPortal = () => postForUrl("portal", {}, "Couldn't open the billing portal. Try again.");

/**
 * Asks to cancel at the period's end, or to continue the subscription. Returns the error
 * copy, or null once accepted: accepted isn't done, only the live query says so.
 */
export async function changeSubscription(operation: "cancel" | "uncancel"): Promise<string | null> {
  const result = await post(operation, {}, "We couldn't confirm that change went through. Check its status here before trying again.");
  return "error" in result ? result.error : null;
}
