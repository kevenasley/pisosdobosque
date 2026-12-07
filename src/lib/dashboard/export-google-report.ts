import { formatGoogleMetric, googleMetricLabels, formatGoogleDate } from "./google-ads-data";
import type {
  GoogleDashboardData,
  GoogleMetrics,
  GoogleCampaign,
  GoogleMetricKey,
} from "./google-ads-data";

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;" })[char] || char,
  );

// Same browser print-to-PDF mechanism as Meta; separate semantics and implementation.
export function exportGoogleReportPdf(
  data: GoogleDashboardData,
  metrics: GoogleMetrics,
  campaigns: GoogleCampaign[],
  campaignName: string,
  cached: boolean,
) {
  const report = window.open("", "_blank");
  if (!report) throw new Error("POPUP_BLOCKED");
  report.opener = null;
  const theme = getComputedStyle(document.documentElement);
  const tokens = ["card", "foreground", "muted-foreground", "border", "brand-green-teal", "muted"]
    .map((name) => `--${name}:${theme.getPropertyValue(`--${name}`)};`)
    .join("");
  const summaryKeys: GoogleMetricKey[] = [
    "spend",
    "all_conversions",
    "cost_per_all_conversions",
    "interactions",
  ];
  const columns = (Object.keys(googleMetricLabels) as GoogleMetricKey[]).filter(
    (key) => key !== "roas" || metrics.roas !== null,
  );
  report.document
    .write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Google Ads — Pisos do Bosque</title><style>
  :root{${tokens}}*{box-sizing:border-box}body{background:var(--card);color:var(--foreground);font:13px Arial,sans-serif;margin:24px}header{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid var(--brand-green-teal);padding-bottom:16px}img{width:180px}h1{font-size:24px}h2{font-size:18px}p{line-height:1.6}small,footer{color:var(--muted-foreground)}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin:20px 0}.metric{border:1px solid var(--border);border-radius:8px;padding:12px;break-inside:avoid}.metric strong{display:block;font-size:22px;margin-top:8px}table{border-collapse:collapse;width:100%;font-size:10px}td,th{padding:8px;border-bottom:1px solid var(--border);text-align:right;overflow-wrap:anywhere}td:first-child,th:first-child{text-align:left}th{background:var(--muted)}footer{margin-top:24px;border-top:1px solid var(--border);padding-top:12px}@page{size:A4 landscape;margin:12mm}@media print{body{margin:0}.metric{break-inside:avoid}tr{break-inside:avoid}thead{display:table-header-group}}
  </style></head><body><header><img src="${escape(`${window.location.origin}/logo-pisos-do-bosque.webp`)}" alt="Pisos do Bosque"><strong>Google Ads · conta ${escape(data.customer_id)}</strong></header><h1>Resultado dos anúncios</h1><p>${escape(formatGoogleDate(data.period.from))} – ${escape(formatGoogleDate(data.period.to))}<br>Campanha: ${escape(campaignName)}<br>Dados consultados em ${escape(new Date(data.generated_at).toLocaleString("pt-BR"))}${cached ? " · Últimos dados salvos" : ""}<br>Moeda: ${escape(data.currency_code)} · Fuso: ${escape(data.period.time_zone)}${data.period.mode === "maximum" ? "<br>Histórico diário disponível: até 37 meses." : ""}</p><div class="metrics">${summaryKeys.map((key) => `<div class="metric">${escape(googleMetricLabels[key])}<strong>${escape(formatGoogleMetric(key, metrics[key], data.currency_code))}</strong></div>`).join("")}</div><h2>Campanhas</h2><table><thead><tr><th>Campanha</th>${columns.map((key) => `<th>${escape(googleMetricLabels[key])}</th>`).join("")}</tr></thead><tbody>${campaigns.map((campaign) => `<tr><td>${escape(campaign.campaign_name)}</td>${columns.map((key) => `<td>${escape(formatGoogleMetric(key, campaign[key], data.currency_code))}</td>`).join("")}</tr>`).join("")}</tbody></table><footer>Dados atribuídos e registrados pelo Google Ads até o último dia completo no fuso da conta. Conversões não equivalem necessariamente a leads reais ou contatos confirmados. Interações incluem cliques, visualizações ou outras interações conforme o formato do anúncio; impressões e interações não representam pessoas únicas.</footer></body></html>`);
  report.document.close();
  report.addEventListener(
    "load",
    () => {
      report.focus();
      report.print();
    },
    { once: true },
  );
}
