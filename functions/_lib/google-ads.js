// Cloudflare Pages runtime: Web Crypto + fetch only. No Node dependencies.
export const DEFAULT_CUSTOMER_ID = "3619258295";
const DAY = 86400000;
export const RETENTION_MONTHS = 37;
const MAX_ROWS = 100000;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

export class AdsError extends Error {
  constructor(code, message, status = 502, providerStatus = null) {
    super(message);
    this.code = code;
    this.status = status;
    this.providerStatus = providerStatus;
  }
}

export function normalizeCustomerId(value) {
  const id = String(value || "").replace(/-/g, "");
  if (!/^\d{10}$/.test(id)) {
    throw new AdsError("CONFIG_INVALID", "O ID da conta Google Ads configurada é inválido.", 503);
  }
  return id;
}

export function parseDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) return null;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}
const iso = (date) => date.toISOString().slice(0, 10);
const shift = (date, days) => new Date(date.getTime() + days * DAY);

export function dateInZone(now, timeZone) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type) => parts.find((p) => p.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}

export function historyStart(today) {
  const start = new Date(today);
  const day = start.getUTCDate();
  start.setUTCDate(1);
  start.setUTCMonth(start.getUTCMonth() - RETENTION_MONTHS);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0));
  start.setUTCDate(Math.min(day, end.getUTCDate()));
  return start;
}

export function validateParams(params) {
  const allowed = new Set(["preset", "from", "to", "_ts"]);
  const tracking = new Set(["gclid", "gbraid", "wbraid", "fbclid", "msclkid"]);
  for (const key of params.keys()) {
    // Ignore common attribution parameters added by browsers, messaging apps and link previews.
    // They do not affect the report query and must not break the dashboard.
    if (/^utm_[a-z0-9_]+$/i.test(key) || tracking.has(key.toLowerCase())) continue;
    if (!allowed.has(key) || params.getAll(key).length !== 1) {
      throw new AdsError("INVALID_PARAMETER", "Parâmetro de consulta não permitido.", 400);
    }
  }
  const preset = params.get("preset") || "last_7_days";
  const presets = [
    "today",
    "yesterday",
    "last_7_days",
    "last_14_days",
    "last_30_days",
    "this_month",
    "last_month",
    "maximum",
    "custom",
  ];
  if (!presets.includes(preset)) throw new AdsError("INVALID_PERIOD", "Período inválido.", 400);
  if ((params.has("from") || params.has("to")) && preset !== "custom") {
    throw new AdsError(
      "INVALID_DATE_RANGE",
      "Datas personalizadas exigem o período personalizado.",
      400,
    );
  }
  if (preset === "custom") {
    const from = parseDate(params.get("from"));
    const to = parseDate(params.get("to"));
    if (!from || !to || from > to)
      throw new AdsError(
        "INVALID_DATE_RANGE",
        "Selecione datas válidas, com início anterior ou igual ao fim.",
        400,
      );
  }
  return preset;
}

export function resolvePeriod(params, now, timeZone) {
  const preset = validateParams(params);
  const accountToday = parseDate(dateInZone(now, timeZone));
  if (!accountToday)
    throw new AdsError("ACCOUNT_METADATA_ERROR", "Não foi possível determinar a data da conta.");
  // Conversion data for the account's current day is still consolidating.
  const latestCompleteDay = shift(accountToday, -1);
  const earliest = historyStart(latestCompleteDay);
  let from = latestCompleteDay;
  let to = latestCompleteDay;
  if (preset === "today" || preset === "yesterday") from = to = latestCompleteDay;
  else if (preset.startsWith("last_") && preset.endsWith("_days"))
    from = shift(latestCompleteDay, -(Number(preset.split("_")[1]) - 1));
  else if (preset === "this_month") {
    from = new Date(Date.UTC(accountToday.getUTCFullYear(), accountToday.getUTCMonth(), 1));
    if (from > latestCompleteDay) {
      throw new AdsError(
        "NO_COMPLETE_DAYS_THIS_MONTH",
        "Ainda não há um dia completo neste mês no fuso da conta. Selecione Ontem, Mês passado ou outro período.",
        400,
      );
    }
  } else if (preset === "last_month") {
    from = new Date(Date.UTC(accountToday.getUTCFullYear(), accountToday.getUTCMonth() - 1, 1));
    to = new Date(Date.UTC(accountToday.getUTCFullYear(), accountToday.getUTCMonth(), 0));
  } else if (preset === "maximum") from = earliest;
  else if (preset === "custom") {
    from = parseDate(params.get("from"));
    to = parseDate(params.get("to"));
  }
  if (!from || !to || from > to || to > latestCompleteDay || from < earliest) {
    throw new AdsError(
      "INVALID_DATE_RANGE",
      "Use datas até ontem, no fuso da conta, dentro do histórico diário disponível (até 37 meses).",
      400,
    );
  }
  const days = Math.round((to - from) / DAY) + 1;
  const previousTo = shift(from, -1);
  const previousFrom = shift(previousTo, -(days - 1));
  const previous =
    preset !== "maximum" && previousFrom >= earliest
      ? { from: iso(previousFrom), to: iso(previousTo), days }
      : null;
  return {
    period: {
      mode: preset === "maximum" ? "maximum" : "range",
      preset,
      from: iso(from),
      to: iso(to),
      days,
      time_zone: timeZone,
      available_from: iso(earliest),
      available_to: iso(latestCompleteDay),
      retention_months: RETENTION_MONTHS,
    },
    previous_period: previous,
  };
}

function base64url(bytes) {
  return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""))
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}
const encodeJson = (value) => base64url(new TextEncoder().encode(JSON.stringify(value)));

export async function getAccessToken(raw, fetcher = fetch, now = new Date()) {
  if (!raw)
    throw new AdsError(
      "CONFIG_MISSING",
      "Configure GOOGLE_ADS_SERVICE_ACCOUNT_JSON nos segredos do Cloudflare Pages.",
      503,
    );
  let account;
  let signingKey;
  let tokenUri;
  try {
    account = JSON.parse(raw);
    if (
      account.type !== "service_account" ||
      typeof account.client_email !== "string" ||
      !account.client_email.endsWith(".iam.gserviceaccount.com") ||
      typeof account.project_id !== "string" ||
      !account.project_id ||
      typeof account.private_key !== "string"
    )
      throw new Error();
    tokenUri = account.token_uri || "https://oauth2.googleapis.com/token";
    if (
      ![
        "https://oauth2.googleapis.com/token",
        "https://accounts.google.com/o/oauth2/token",
      ].includes(tokenUri)
    )
      throw new Error();
    const pem = account.private_key.replace(/\\n/g, "\n").trim();
    if (
      !pem.startsWith("-----BEGIN PRIVATE KEY-----") ||
      !pem.endsWith("-----END PRIVATE KEY-----")
    )
      throw new Error();
    const body = pem
      .replace("-----BEGIN PRIVATE KEY-----", "")
      .replace("-----END PRIVATE KEY-----", "")
      .replace(/\s/g, "");
    const bytes = Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
    signingKey = await crypto.subtle.importKey(
      "pkcs8",
      bytes,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["sign"],
    );
  } catch {
    throw new AdsError(
      "CONFIG_INVALID",
      "O JSON ou a chave PEM da service account é inválido. Confira o segredo no Cloudflare Pages.",
      503,
    );
  }
  const iat = Math.floor(now.getTime() / 1000);
  const unsigned = `${encodeJson({ alg: "RS256", typ: "JWT" })}.${encodeJson({ iss: account.client_email, scope: "https://www.googleapis.com/auth/adwords", aud: tokenUri, iat, exp: iat + 3600 })}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    signingKey,
    new TextEncoder().encode(unsigned),
  );
  const assertion = `${unsigned}.${base64url(new Uint8Array(signature))}`;
  const response = await timedFetch(fetcher, tokenUri, "auth", {
    method: "POST",
    redirect: "follow",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
  });
  if (!response.ok)
    throw new AdsError(
      "GOOGLE_AUTH_ERROR",
      "O Google recusou a autenticação. Confira a service account, a chave e o acesso à API.",
      502,
      response.status,
    );
  const token = await safeJson(response);
  if (typeof token.access_token !== "string" || !token.access_token)
    throw new AdsError("GOOGLE_AUTH_ERROR", "O Google não retornou uma autenticação válida.");
  return token.access_token;
}

async function timedFetch(fetcher, url, stage, options) {
  try {
    return await fetcher(url, { ...options, signal: AbortSignal.timeout(25000) });
  } catch {
    if (stage === "auth") {
      throw new AdsError(
        "GOOGLE_AUTH_NETWORK_ERROR",
        "Não foi possível conectar ao serviço de autenticação do Google (oauth2.googleapis.com).",
      );
    }
    throw new AdsError(
      "GOOGLE_API_NETWORK_ERROR",
      "A autenticação foi concluída, mas não foi possível conectar à API do Google Ads (googleads.googleapis.com).",
    );
  }
}
async function safeJson(response) {
  const text = await response.text();
  if (text.length > MAX_RESPONSE_BYTES)
    throw new AdsError(
      "RESULT_TOO_LARGE",
      "O relatório é muito grande. Selecione um período menor.",
    );
  try {
    return JSON.parse(text);
  } catch {
    throw new AdsError("GOOGLE_RESPONSE_ERROR", "O Google retornou uma resposta inválida.");
  }
}

export async function searchStream({ customerId, loginCustomerId, token, query, fetcher = fetch }) {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  if (loginCustomerId) headers["login-customer-id"] = loginCustomerId;
  const response = await timedFetch(
    fetcher,
    `https://googleads.googleapis.com/v26/customers/${customerId}/googleAds:searchStream`,
    "ads",
    {
      method: "POST",
      redirect: "follow",
      headers,
      body: JSON.stringify({ query }),
    },
  );
  if (!response.ok) {
    // Never expose or log raw provider bodies: they can echo credentials/request data.
    const message =
      response.status === 403
        ? "O Google recusou o acesso. Verifique a permissão somente leitura da service account, o acesso Explorer ou superior do projeto e o MCC, se utilizado."
        : response.status === 429
          ? "O limite de consultas do Google Ads foi atingido. Aguarde antes de atualizar."
          : "O Google Ads recusou a consulta. Verifique o acesso à conta e tente novamente.";
    throw new AdsError(
      response.status === 403
        ? "GOOGLE_PERMISSION_ERROR"
        : response.status === 429
          ? "GOOGLE_QUOTA_ERROR"
          : "GOOGLE_API_ERROR",
      message,
      response.status === 429 ? 429 : 502,
      response.status,
    );
  }
  const batches = await safeJson(response);
  if (!Array.isArray(batches))
    throw new AdsError("GOOGLE_RESPONSE_ERROR", "Formato de relatório inesperado do Google.");
  const rows = [];
  for (const batch of batches) {
    if (batch.error)
      throw new AdsError("GOOGLE_API_ERROR", "O Google Ads não concluiu o relatório.");
    if (batch.results !== undefined && !Array.isArray(batch.results))
      throw new AdsError("GOOGLE_RESPONSE_ERROR", "Formato de relatório inesperado do Google.");
    for (const row of batch.results || []) {
      rows.push(row);
      if (rows.length > MAX_ROWS)
        throw new AdsError(
          "RESULT_TOO_LARGE",
          "O relatório é muito grande. Selecione um período menor.",
        );
    }
  }
  return rows;
}

export function campaignQuery(period) {
  return `SELECT campaign.id, campaign.name, campaign.status, segments.date, metrics.impressions, metrics.clicks, metrics.interactions, metrics.cost_micros, metrics.ctr, metrics.average_cpc, metrics.conversions, metrics.all_conversions, metrics.cost_per_conversion, metrics.conversions_value FROM campaign WHERE segments.date BETWEEN '${period.from}' AND '${period.to}' ORDER BY segments.date, campaign.id`;
}
const additive = [
  "cost_micros",
  "impressions",
  "clicks",
  "interactions",
  "conversions",
  "all_conversions",
  "conversion_value",
];
const empty = () => ({
  cost_micros: 0,
  impressions: 0,
  clicks: 0,
  interactions: 0,
  conversions: 0,
  all_conversions: 0,
  conversion_value: 0,
});
function numeric(value) {
  const number = Number(value ?? 0);
  if (!Number.isFinite(number))
    throw new AdsError("GOOGLE_RESPONSE_ERROR", "O Google retornou uma métrica inválida.");
  return number;
}
function add(target, values) {
  for (const key of additive) target[key] += values[key];
}
function finalize(item) {
  const { cost_micros, ...rest } = item;
  const spend = cost_micros / 1000000;
  return {
    ...rest,
    spend,
    ctr: item.impressions > 0 ? (item.clicks / item.impressions) * 100 : null,
    average_cpc: item.clicks > 0 ? spend / item.clicks : null,
    cost_per_conversion: item.conversions > 0 ? spend / item.conversions : null,
    cost_per_all_conversions: item.all_conversions > 0 ? spend / item.all_conversions : null,
    roas: spend > 0 && item.conversion_value > 0 ? item.conversion_value / spend : null,
  };
}

export function aggregateRows(rows, period) {
  const totals = empty();
  const daily = new Map();
  const campaigns = new Map();
  const seen = new Set();
  for (
    let day = parseDate(period.from), end = parseDate(period.to);
    day && end && day <= end;
    day = shift(day, 1)
  )
    daily.set(iso(day), { date: iso(day), ...empty() });
  for (const row of rows) {
    const id = String(row.campaign?.id || "");
    const date = row.segments?.date;
    if (!/^\d+$/.test(id) || !daily.has(date))
      throw new AdsError(
        "GOOGLE_RESPONSE_ERROR",
        "O Google retornou uma campanha ou data fora do relatório.",
      );
    const key = `${id}:${date}`;
    if (seen.has(key))
      throw new AdsError(
        "DUPLICATE_ROWS",
        "O Google retornou linhas duplicadas; o relatório não foi somado para evitar duplicação.",
      );
    seen.add(key);
    const m = row.metrics || {};
    const values = {
      cost_micros: numeric(m.costMicros),
      impressions: numeric(m.impressions),
      clicks: numeric(m.clicks),
      conversions: numeric(m.conversions),
      all_conversions: numeric(m.allConversions),
      interactions: numeric(m.interactions),
      conversion_value: numeric(m.conversionsValue),
    };
    if (!campaigns.has(id))
      campaigns.set(id, {
        campaign_id: id,
        campaign_name: row.campaign.name || "Campanha sem nome",
        status: row.campaign.status || "UNKNOWN",
        ...empty(),
        daily: new Map(),
      });
    const campaign = campaigns.get(id);
    campaign.daily.set(date, { date, ...values });
    add(totals, values);
    add(daily.get(date), values);
    add(campaign, values);
  }
  return {
    totals: finalize(totals),
    daily: Array.from(daily.values(), finalize),
    campaigns: Array.from(campaigns.values(), (item) => {
      const { daily: campaignDaily, ...rest } = item;
      return {
        ...finalize(rest),
        daily: Array.from(daily.keys(), (date) =>
          finalize(campaignDaily.get(date) || { date, ...empty() }),
        ),
      };
    }).sort((a, b) => b.spend - a.spend),
  };
}
export function compareTotals(current, previous) {
  return Object.fromEntries(
    [
      "spend",
      "all_conversions",
      "cost_per_all_conversions",
      "interactions",
      "conversions",
      "cost_per_conversion",
      "impressions",
      "clicks",
      "ctr",
      "average_cpc",
      "conversion_value",
      "roas",
    ].map((key) => [
      key,
      {
        current: current[key],
        previous: previous[key],
        change_percent:
          current[key] !== null && previous[key] !== null && previous[key] !== 0
            ? ((current[key] - previous[key]) / previous[key]) * 100
            : null,
      },
    ]),
  );
}
