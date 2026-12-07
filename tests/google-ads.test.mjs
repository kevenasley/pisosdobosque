import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import ts from "typescript";
import {
  aggregateRows,
  campaignQuery,
  compareTotals,
  dateInZone,
  getAccessToken,
  historyStart,
  normalizeCustomerId,
  parseDate,
  resolvePeriod,
  searchStream,
  validateParams,
} from "../functions/_lib/google-ads.js";
import { onRequest } from "../functions/api/google-ads/dashboard.js";

const now = new Date("2026-12-07T01:00:00Z");
const range = { from: "2026-12-01", to: "2026-12-02" };
const params = (preset) => new URLSearchParams({ preset });
const json = (value, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { "Content-Type": "application/json" } });
const row = (
  id,
  date,
  cost,
  impressions,
  clicks,
  conversions,
  value,
  allConversions = conversions * 2,
  interactions = clicks + 3,
) => ({
  campaign: { id, name: `Campanha ${id}`, status: "ENABLED" },
  segments: { date },
  metrics: {
    costMicros: String(cost),
    impressions: String(impressions),
    clicks: String(clicks),
    interactions: String(interactions),
    conversions,
    allConversions,
    conversionsValue: value,
    ctr: 0.99,
    averageCpc: 999999999,
    costPerConversion: 999999999,
  },
});
const rows = [
  row("1", range.from, 10000000, 100, 10, 1.5, 30),
  row("2", range.from, 20000000, 1000, 20, 2.5, 70),
  row("1", range.to, 5000000, 50, 5, 1, 10),
];

async function fixture() {
  const keys = await webcrypto.subtle.generateKey(
    {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["sign", "verify"],
  );
  const der = await webcrypto.subtle.exportKey("pkcs8", keys.privateKey);
  const account = {
    type: "service_account",
    project_id: "test-project",
    client_email: "report@test-project.iam.gserviceaccount.com",
    private_key: `-----BEGIN PRIVATE KEY-----\n${Buffer.from(der).toString("base64")}\n-----END PRIVATE KEY-----\n`,
    token_uri: "https://oauth2.googleapis.com/token",
  };
  return { keys, account };
}

test("Customer ID defaults to requested account and only accepts 10 digits", async () => {
  assert.equal(normalizeCustomerId("361-925-8295"), "3619258295");
  assert.throws(() => normalizeCustomerId("3619258295/other"), { code: "CONFIG_INVALID" });
  assert.throws(() => normalizeCustomerId("123"), { code: "CONFIG_INVALID" });
});
test("Rejects calendar overflow and malformed dates", () => {
  assert.equal(parseDate("2026-02-30"), null);
  assert.equal(parseDate("2026-13-01"), null);
  assert.equal(parseDate("2026-2-01"), null);
  assert.equal(parseDate("2024-02-29")?.toISOString().slice(0, 10), "2024-02-29");
});
test("Uses account timezone and ends on its previous complete day", () => {
  assert.equal(dateInZone(now, "America/Sao_Paulo"), "2026-12-06");
  const result = resolvePeriod(params("today"), now, "America/Sao_Paulo");
  assert.equal(result.period.from, "2026-12-05");
  assert.equal(result.period.to, "2026-12-05");
  assert.equal(result.period.available_to, "2026-12-05");
  assert.deepEqual(result.previous_period, { from: "2026-12-04", to: "2026-12-04", days: 1 });
});
for (const [preset, from, to, days] of [
  ["today", "2026-12-06", "2026-12-06", 1],
  ["yesterday", "2026-12-06", "2026-12-06", 1],
  ["last_7_days", "2026-11-30", "2026-12-06", 7],
  ["last_14_days", "2026-11-23", "2026-12-06", 14],
  ["last_30_days", "2026-11-07", "2026-12-06", 30],
  ["this_month", "2026-12-01", "2026-12-06", 6],
  ["last_month", "2026-11-01", "2026-11-30", 30],
])
  test(`Period ${preset} ends yesterday with equal-duration comparison`, () => {
    const result = resolvePeriod(params(preset), now, "UTC");
    assert.equal(result.period.from, from);
    assert.equal(result.period.to, to);
    assert.equal(result.period.available_to, "2026-12-06");
    assert.equal(result.period.days, days);
    assert.equal(result.previous_period?.days, days);
    assert.ok(result.previous_period?.to < from);
  });
test("This month has a clear empty state on the first account-local day", () => {
  assert.throws(
    () => resolvePeriod(params("this_month"), new Date("2026-12-01T12:00:00Z"), "UTC"),
    { code: "NO_COMPLETE_DAYS_THIS_MONTH" },
  );
  const nextDay = resolvePeriod(params("this_month"), new Date("2026-12-02T12:00:00Z"), "UTC");
  assert.deepEqual(
    { from: nextDay.period.from, to: nextDay.period.to, days: nextDay.period.days },
    { from: "2026-12-01", to: "2026-12-01", days: 1 },
  );
});
test("Maximum is exactly available 37-month daily history through yesterday", () => {
  const result = resolvePeriod(params("maximum"), now, "UTC");
  assert.equal(result.period.from, "2023-11-06");
  assert.equal(result.period.to, "2026-12-06");
  assert.equal(result.period.available_to, "2026-12-06");
  assert.equal(result.period.retention_months, 37);
  assert.equal(result.previous_period, null);
  assert.equal(
    historyStart(new Date("2026-03-31T00:00:00Z")).toISOString().slice(0, 10),
    "2023-02-28",
  );
});
test("Custom rejects dates after yesterday, retention overflow and invalid ranges", () => {
  const custom = (from, to) => new URLSearchParams({ preset: "custom", from, to });
  for (const input of [
    custom("2026-12-07", "2026-12-07"),
    custom("2026-12-01", "2026-12-07"),
    custom("2023-11-05", "2026-12-06"),
    custom("2026-12-06", "2026-12-05"),
    custom("2026-02-30", "2026-03-01"),
  ])
    assert.throws(() => resolvePeriod(input, now, "UTC"), { code: "INVALID_DATE_RANGE" });
  const valid = resolvePeriod(custom("2026-12-01", "2026-12-02"), now, "UTC");
  assert.deepEqual(valid.previous_period, { from: "2026-11-29", to: "2026-11-30", days: 2 });
  assert.equal(resolvePeriod(custom("2023-11-06", "2023-11-07"), now, "UTC").previous_period, null);
});
test("Ignores common attribution parameters while rejecting arbitrary query parameters", () => {
  assert.equal(
    validateParams(
      new URLSearchParams("preset=today&utm_source=chatgpt.com&utm_medium=referral&gclid=test"),
    ),
    "today",
  );
  for (const input of [
    "customer_id=1234567890",
    "query=SELECT",
    "preset=bad",
    "preset=today&preset=yesterday",
    "preset=today&from=2026-12-01",
    "preset=today&unexpected=value",
  ])
    assert.throws(() => validateParams(new URLSearchParams(input)));
});
test("All-conversions and interaction totals use additive rows and derived ratios", () => {
  const result = aggregateRows(rows, range);
  assert.equal(result.totals.spend, 35);
  assert.equal(result.totals.conversions, 5);
  assert.equal(result.totals.all_conversions, 10);
  assert.equal(result.totals.interactions, 44);
  assert.equal(result.totals.impressions, 1150);
  assert.equal(result.totals.clicks, 35);
  assert.equal(result.totals.conversion_value, 110);
  assert.equal(result.totals.average_cpc, 1);
  assert.equal(result.totals.cost_per_conversion, 7);
  assert.equal(result.totals.cost_per_all_conversions, 3.5);
  assert.equal(result.totals.ctr, (35 / 1150) * 100);
  assert.equal(result.totals.roas, 110 / 35);
  assert.equal(result.campaigns.find((c) => c.campaign_id === "1")?.spend, 15);
  assert.equal(result.campaigns.find((c) => c.campaign_id === "1")?.all_conversions, 5);
  assert.equal(result.campaigns.find((c) => c.campaign_id === "1")?.interactions, 21);
  assert.equal(result.daily[0]?.spend, 30);
  assert.equal(result.daily[0]?.all_conversions, 8);
  assert.equal(result.daily[0]?.interactions, 36);
  assert.equal(result.daily[1]?.spend, 5);
  assert.equal(result.campaigns.find((c) => c.campaign_id === "2")?.daily[1]?.spend, 0);
  assert.match(campaignQuery(range), /metrics\.all_conversions/);
  assert.match(campaignQuery(range), /metrics\.interactions/);
});
test("No rows means no invented campaigns; missing daily metrics are zero with undefined ratios", () => {
  const result = aggregateRows([], range);
  assert.equal(result.campaigns.length, 0);
  assert.equal(result.daily.length, 2);
  assert.equal(result.totals.spend, 0);
  assert.equal(result.totals.cost_per_conversion, null);
  assert.equal(result.totals.cost_per_all_conversions, null);
  assert.equal(result.totals.all_conversions, 0);
  assert.equal(result.totals.interactions, 0);
  assert.equal(result.totals.roas, null);
  assert.equal(result.totals.ctr, null);
});
test("Duplicated campaign/day rows or out-of-range results fail instead of double counting", () => {
  assert.throws(() => aggregateRows([rows[0], rows[0]], range), { code: "DUPLICATE_ROWS" });
  assert.throws(() => aggregateRows([row("1", "2026-12-03", 0, 0, 0, 0, 0)], range), {
    code: "GOOGLE_RESPONSE_ERROR",
  });
});
test("Comparison does not divide by zero", () => {
  const current = aggregateRows(rows, range).totals;
  const empty = aggregateRows([], range).totals;
  assert.equal(compareTotals(current, empty).spend.change_percent, null);
  assert.equal(compareTotals(current, empty).cost_per_all_conversions.change_percent, null);
  assert.equal(compareTotals(current, { ...current, spend: 17.5 }).spend.change_percent, 100);
  assert.equal(
    compareTotals(current, { ...current, all_conversions: 5 }).all_conversions.change_percent,
    100,
  );
});
test("SearchStream includes every batch, v26, no developer header, optional MCC", async () => {
  const fetcher = async (url, options) => {
    assert.equal(
      url,
      "https://googleads.googleapis.com/v26/customers/3619258295/googleAds:searchStream",
    );
    assert.equal("developer-token" in options.headers, false);
    assert.equal(options.headers["login-customer-id"], "1234567890");
    assert.equal(options.method, "POST");
    assert.equal(options.redirect, "follow");
    assert.match(JSON.parse(options.body).query, /FROM campaign/);
    return json([{ results: rows.slice(0, 1) }, { results: rows.slice(1) }]);
  };
  const all = await searchStream({
    customerId: "3619258295",
    loginCustomerId: "1234567890",
    token: "test-only",
    query: campaignQuery(range),
    fetcher,
  });
  assert.equal(aggregateRows(all, range).totals.spend, 35);
});
test("Service account signs RS256 JWT verifiable by public key, adwords scope, correct lifetime", async () => {
  const { account, keys } = await fixture();
  let verified = false;
  const token = await getAccessToken(
    JSON.stringify(account),
    async (url, options) => {
      assert.equal(url, account.token_uri);
      assert.equal(options.redirect, "follow");
      const form = new URLSearchParams(options.body);
      assert.equal(form.get("grant_type"), "urn:ietf:params:oauth:grant-type:jwt-bearer");
      const assertion = form.get("assertion");
      const parts = assertion.split(".");
      const header = JSON.parse(Buffer.from(parts[0], "base64url").toString());
      const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString());
      assert.equal(header.alg, "RS256");
      assert.equal(claims.scope, "https://www.googleapis.com/auth/adwords");
      assert.equal(claims.aud, "https://oauth2.googleapis.com/token");
      assert.equal(claims.exp - claims.iat, 3600);
      assert.equal("sub" in claims, false);
      verified = await webcrypto.subtle.verify(
        "RSASSA-PKCS1-v1_5",
        keys.publicKey,
        Buffer.from(parts[2], "base64url"),
        new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
      );
      return json({ access_token: "test-only" });
    },
    now,
  );
  assert.ok(verified);
  assert.ok(token === "test-only");
});
test("Network failures identify the Google authentication or Ads API stage", async () => {
  const { account } = await fixture();
  await assert.rejects(
    () =>
      getAccessToken(JSON.stringify(account), async () => {
        throw new Error("network");
      }),
    { code: "GOOGLE_AUTH_NETWORK_ERROR" },
  );
  await assert.rejects(
    () =>
      searchStream({
        customerId: "3619258295",
        token: "test-only",
        query: "SELECT customer.id FROM customer LIMIT 1",
        fetcher: async () => {
          throw new Error("network");
        },
      }),
    { code: "GOOGLE_API_NETWORK_ERROR" },
  );
});
test("Unsafe token_uri, invalid JSON/PEM and missing secret fail safely without network", async () => {
  let calls = 0;
  const fetcher = async () => {
    calls++;
    throw new Error();
  };
  await assert.rejects(() => getAccessToken(null, fetcher), { code: "CONFIG_MISSING" });
  await assert.rejects(() => getAccessToken("broken", fetcher), { code: "CONFIG_INVALID" });
  const { account } = await fixture();
  await assert.rejects(
    () =>
      getAccessToken(
        JSON.stringify({ ...account, token_uri: "https://example.org/token" }),
        fetcher,
      ),
    { code: "CONFIG_INVALID" },
  );
  await assert.rejects(
    () => getAccessToken(JSON.stringify({ ...account, private_key: "broken" }), fetcher),
    { code: "CONFIG_INVALID" },
  );
  assert.equal(calls, 0);
});
test("Provider errors never expose raw sensitive response data", async () => {
  await assert.rejects(
    () =>
      searchStream({
        customerId: "3619258295",
        token: "test-only",
        query: "SELECT",
        fetcher: async () => json({ error: { message: "SENSITIVE_SENTINEL" } }, 403),
      }),
    (error) =>
      error.code === "GOOGLE_PERMISSION_ERROR" &&
      error.providerStatus === 403 &&
      !error.message.includes("SENSITIVE_SENTINEL"),
  );
});
test("Endpoint rejects writes and arbitrary account; missing config returns controlled response", async () => {
  for (const method of ["POST", "PUT", "DELETE", "PATCH"]) {
    const response = await onRequest({
      request: new Request("https://site.example/api/google-ads/dashboard", { method }),
      env: {},
    });
    assert.equal(response.status, 405);
  }
  const arbitrary = await onRequest({
    request: new Request("https://site.example/api/google-ads/dashboard?customer_id=1234567890"),
    env: {},
  });
  assert.equal(arbitrary.status, 400);
  const missing = await onRequest({
    request: new Request("https://site.example/api/google-ads/dashboard?preset=today"),
    env: {},
  });
  assert.equal(missing.status, 503);
  assert.equal((await missing.json()).error, "CONFIG_MISSING");
});
test("Endpoint integrates JWT, metadata, current/previous batches and fixed configured customer", async () => {
  const { account } = await fixture();
  const original = globalThis.fetch;
  const urls = [];
  let searches = 0;
  globalThis.fetch = async (url, options) => {
    urls.push(url);
    if (url === account.token_uri) return json({ access_token: "test-only" });
    assert.ok(url.includes("/v26/customers/3619258295/"));
    assert.equal("developer-token" in options.headers, false);
    assert.equal("login-customer-id" in options.headers, false);
    searches++;
    if (searches === 1)
      return json([
        {
          results: [
            { customer: { id: "3619258295", currencyCode: "BRL", timeZone: "America/Sao_Paulo" } },
          ],
        },
      ]);
    if (searches === 2) return json([{ results: rows.slice(0, 1) }, { results: rows.slice(1) }]);
    return json([{ results: [] }]);
  };
  try {
    const response = await onRequest({
      request: new Request(
        "https://site.example/api/google-ads/dashboard?preset=custom&from=2026-12-01&to=2026-12-02",
      ),
      env: { GOOGLE_ADS_SERVICE_ACCOUNT_JSON: JSON.stringify(account) },
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.customer_id, "3619258295");
    assert.equal(body.currency_code, "BRL");
    assert.equal(frontend.isGoogleDashboardData(body), true);
    assert.equal(
      frontend.isGoogleDashboardData({ ...body, period: { ...body.period, from: "2026-99-99" } }),
      false,
    );
    assert.equal(
      frontend.isGoogleDashboardData({ ...body, totals: { ...body.totals, spend: "35" } }),
      false,
    );
    assert.equal(body.totals.spend, 35);
    assert.equal(body.totals.all_conversions, 10);
    assert.equal(body.totals.cost_per_all_conversions, 3.5);
    assert.equal(body.totals.interactions, 44);
    assert.equal(body.comparison.all_conversions.previous, 0);
    assert.equal(body.comparison.interactions.current, 44);
    assert.equal(body.daily.length, 2);
    assert.equal(body.campaigns.length, 2);
    assert.equal(body.previous_period.days, 2);
    assert.equal(body.comparison.spend.previous, 0);
    assert.ok(!JSON.stringify(body).includes("test-only"));
    assert.equal(urls.length, 4);
  } finally {
    globalThis.fetch = original;
  }
});

const compiled = ts.transpileModule(
  readFileSync(new URL("../src/lib/dashboard/google-ads-data.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const frontend = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`
);
test("Frontend rejects malformed or fictitious metrics and formats account currency", () => {
  assert.equal(
    frontend.isGoogleDashboardData({ success: true, totals: { spend: "not numeric" } }),
    false,
  );
  assert.equal(
    frontend.formatGoogleMetric("spend", 10, "USD"),
    new Intl.NumberFormat("pt-BR", { style: "currency", currency: "USD" }).format(10),
  );
  assert.equal(frontend.formatGoogleMetric("cost_per_conversion", null, "BRL"), "—");
  assert.equal(frontend.formatGoogleMetric("cost_per_all_conversions", null, "BRL"), "—");
  assert.equal(frontend.formatGoogleMetric("ctr", 5, "BRL"), "5%");
  assert.equal(frontend.googleMetricLabels.conversions, "Conversões padrão");
  assert.equal(frontend.googleMetricLabels.interactions, "Interações");
  assert.deepEqual(frontend.googleSummaryMetricKeys, [
    "spend",
    "all_conversions",
    "cost_per_all_conversions",
    "interactions",
  ]);
  assert.equal("today" in frontend.googlePeriods, false);
});
