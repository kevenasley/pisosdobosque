const SESSION_KEY = "pisosdobosque_lead_test_mode";
const FLAGS = ["test_mode", "is_test", "test", "teste"];
const UTMS = ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"];
const CLICK_IDS = ["gclid", "gbraid", "wbraid", "fbclid", "msclkid"];
let currentMode = false;

export function hasTestToken(value: string | null): boolean {
  if (!value) return false;
  const normalized = value.toLowerCase().replace(/[_\-.]/g, " ");
  return /(?:^|[^\p{L}\p{N}])(test|teste|testing|homologacao|staging|sandbox)(?=$|[^\p{L}\p{N}])/u.test(
    normalized,
  );
}

export function isTruthyTestFlag(value: string | null): boolean {
  return value !== null && ["1", "true", "yes", "sim"].includes(value.trim().toLowerCase());
}

/** Only explicit URL evidence can replace the tab's marker; old attribution is never read. */
export function syncLeadTestMode(href: string, entry = false): boolean {
  if (typeof window === "undefined") return false;
  const params = new URL(href, window.location.origin).searchParams;
  const test =
    FLAGS.some((key) => params.getAll(key).some(isTruthyTestFlag)) ||
    [...UTMS, ...CLICK_IDS].some((key) => params.getAll(key).some(hasTestToken));
  const freshTraffic = [...UTMS, ...CLICK_IDS].some((key) =>
    params.getAll(key).some((value) => value.trim() !== ""),
  );
  const explicitNormal = FLAGS.some((key) =>
    params
      .getAll(key)
      .some((value) => ["0", "false", "no", "nao", "não"].includes(value.trim().toLowerCase())),
  );
  try {
    currentMode = window.sessionStorage.getItem(SESSION_KEY) === "true";
  } catch {
    // The in-memory fallback still survives SPA navigation when storage is unavailable.
  }
  if (test) currentMode = true;
  else if (freshTraffic || explicitNormal || entry) currentMode = false;
  try {
    if (currentMode) window.sessionStorage.setItem(SESSION_KEY, "true");
    else window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // Storage failures must never block WhatsApp or lead submission.
  }
  return currentMode;
}

export function isCurrentPageTestMode(): boolean {
  return typeof window !== "undefined" && syncLeadTestMode(window.location.href);
}
