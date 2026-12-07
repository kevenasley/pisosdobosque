/**
 * Configuração centralizada de endpoints externos.
 *
 * Regra arquitetural (Cloudflare Pages + GitHub):
 * - No frontend use SEMPRE `import.meta.env.VITE_*` (nunca `process.env`).
 * - Todo endpoint externo fica declarado aqui, com fallback fixo para o
 *   build estático caso a variável não seja detectada.
 */

/** Web App público do Google Apps Script (planilha de leads) — URL fixa. */
export const SHEETS_WEBHOOK_URL_FALLBACK =
  "https://script.google.com/macros/s/AKfycbzQJcGilDC4Yya5mCvE6rXl2jh8nVKWc0lE6s7jsllMOMSnXDgBDCsBjVbalVG-xjtP9g/exec";

/** URL efetiva do webhook de leads (fixa, sem variáveis de ambiente). */
export const SHEETS_WEBHOOK_URL = SHEETS_WEBHOOK_URL_FALLBACK;

/** Endpoint público de geolocalização por IP usado no enriquecimento de leads. */
export const GEO_IP_URL =
  import.meta.env.VITE_GEO_IP_URL || "https://ipwho.is/";

/** Site key pública do reCAPTCHA v3 (usada no navegador). */
export const RECAPTCHA_SITE_KEY =
  import.meta.env.VITE_RECAPTCHA_SITE_KEY ||
  "6LfQpWotAAAAAOtWaIQSL8FUnCFo0kQAPdqGQ23t";

/** Chave do Maps JS restrita por referrer (opcional; sem ela usamos iframe). */
export const GOOGLE_MAPS_BROWSER_KEY =
  import.meta.env.VITE_GOOGLE_MAPS_BROWSER_KEY || "";

/** Google Ads read-only dashboard, served by Cloudflare Pages Functions. */
export const GOOGLE_ADS_DASHBOARD_URL = "/api/google-ads/dashboard";
