export type GoogleMetrics = {
  spend: number;
  all_conversions: number;
  cost_per_all_conversions: number | null;
  interactions: number;
  conversions: number;
  cost_per_conversion: number | null;
  impressions: number;
  clicks: number;
  ctr: number | null;
  average_cpc: number | null;
  conversion_value: number;
  roas: number | null;
};
export type GoogleMetricKey = keyof GoogleMetrics;
export type GoogleComparison = Record<
  GoogleMetricKey,
  {
    current: number | null;
    previous: number | null;
    change_percent: number | null;
  }
>;
export type GoogleDay = GoogleMetrics & { date: string };
export type GoogleCampaign = GoogleMetrics & {
  campaign_id: string;
  campaign_name: string;
  status: string;
  daily: GoogleDay[];
  comparison: GoogleComparison | null;
};
export type GoogleDashboardData = {
  success: true;
  generated_at: string;
  customer_id: string;
  currency_code: string;
  period: {
    mode: "maximum" | "range";
    preset: string;
    from: string;
    to: string;
    days: number;
    time_zone: string;
    available_from: string;
    available_to: string;
    retention_months: number;
  };
  previous_period: { from: string; to: string; days: number } | null;
  totals: GoogleMetrics;
  comparison: GoogleComparison | null;
  daily: GoogleDay[];
  campaigns: GoogleCampaign[];
};
export const googlePeriods: Record<string, string> = {
  yesterday: "Ontem",
  last_7_days: "Últimos 7 dias",
  last_14_days: "Últimos 14 dias",
  last_30_days: "Últimos 30 dias",
  this_month: "Este mês",
  last_month: "Mês passado",
  maximum: "Tempo máximo · histórico disponível",
  custom: "Personalizado",
};
export const googleMetricLabels: Record<GoogleMetricKey, string> = {
  spend: "Investimento",
  all_conversions: "Todas as conversões",
  cost_per_all_conversions: "Custo por conversão (todas as conversões)",
  interactions: "Interações",
  conversions: "Conversões padrão",
  cost_per_conversion: "Custo por conversão padrão",
  impressions: "Impressões",
  clicks: "Cliques",
  ctr: "CTR",
  average_cpc: "CPC médio",
  conversion_value: "Valor de conversão",
  roas: "ROAS",
};
export const googleSummaryMetricKeys: GoogleMetricKey[] = [
  "spend",
  "all_conversions",
  "cost_per_all_conversions",
  "interactions",
];
const object = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;
const finite = (value: unknown) => typeof value === "number" && Number.isFinite(value);
const nullableKeys = new Set([
  "cost_per_conversion",
  "cost_per_all_conversions",
  "ctr",
  "average_cpc",
  "roas",
]);
const metricKeys = Object.keys(googleMetricLabels);
function validMetrics(value: unknown) {
  return (
    object(value) &&
    metricKeys.every((key) => finite(value[key]) || (nullableKeys.has(key) && value[key] === null))
  );
}
function validDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
function validComparison(value: unknown) {
  return (
    value === null ||
    (object(value) &&
      metricKeys.every((key) => {
        const metric = value[key];
        return (
          object(metric) &&
          ["current", "previous", "change_percent"].every(
            (field) => metric[field] === null || finite(metric[field]),
          )
        );
      }))
  );
}
export function isGoogleDashboardData(value: unknown): value is GoogleDashboardData {
  if (
    !object(value) ||
    value["success"] !== true ||
    typeof value["generated_at"] !== "string" ||
    !Number.isFinite(Date.parse(value["generated_at"])) ||
    typeof value["currency_code"] !== "string" ||
    !/^[A-Z]{3}$/.test(value["currency_code"]) ||
    typeof value["customer_id"] !== "string" ||
    !/^\d{10}$/.test(value["customer_id"])
  )
    return false;
  const period = value["period"];
  if (
    !object(period) ||
    !validDate(period["from"]) ||
    !validDate(period["to"]) ||
    period["from"] > period["to"] ||
    typeof period["time_zone"] !== "string" ||
    !validDate(period["available_from"]) ||
    !validDate(period["available_to"]) ||
    !finite(period["days"]) ||
    period["retention_months"] !== 37 ||
    !["maximum", "range"].includes(String(period["mode"])) ||
    !validMetrics(value["totals"]) ||
    !validComparison(value["comparison"])
  )
    return false;
  const previous = value["previous_period"];
  if (
    previous !== null &&
    (!object(previous) ||
      !validDate(previous["from"]) ||
      !validDate(previous["to"]) ||
      !finite(previous["days"]))
  )
    return false;
  const daily = value["daily"];
  const campaigns = value["campaigns"];
  const validDay = (day: unknown) => object(day) && validDate(day["date"]) && validMetrics(day);
  return (
    Array.isArray(daily) &&
    daily.every(validDay) &&
    Array.isArray(campaigns) &&
    campaigns.every(
      (campaign: unknown) =>
        object(campaign) &&
        typeof campaign["campaign_id"] === "string" &&
        typeof campaign["campaign_name"] === "string" &&
        typeof campaign["status"] === "string" &&
        validMetrics(campaign) &&
        validComparison(campaign["comparison"]) &&
        Array.isArray(campaign["daily"]) &&
        campaign["daily"].every(validDay),
    )
  );
}
export function formatGoogleMetric(
  key: GoogleMetricKey,
  value: number | null,
  currency: string,
): string {
  if (value === null) return "—";
  if (
    [
      "spend",
      "cost_per_conversion",
      "cost_per_all_conversions",
      "average_cpc",
      "conversion_value",
    ].includes(key)
  )
    return new Intl.NumberFormat("pt-BR", { style: "currency", currency }).format(value);
  const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 }).format(value);
  return key === "ctr" ? `${number}%` : key === "roas" ? `${number}×` : number;
}
export function formatGoogleDate(value: string) {
  return new Date(`${value}T12:00:00`).toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}
