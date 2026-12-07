import {
  AdsError,
  DEFAULT_CUSTOMER_ID,
  normalizeCustomerId,
  validateParams,
  getAccessToken,
  searchStream,
  resolvePeriod,
  campaignQuery,
  aggregateRows,
  compareTotals,
} from "../../_lib/google-ads.js";

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

// Read-only. The browser cannot select an account or supply a GAQL query.
export async function onRequest({ request, env }) {
  if (request.method !== "GET")
    return new Response(null, {
      status: 405,
      headers: { Allow: "GET", "Cache-Control": "no-store" },
    });
  try {
    const params = new URL(request.url).searchParams;
    validateParams(params);
    const customerId = normalizeCustomerId(env.GOOGLE_ADS_CUSTOMER_ID || DEFAULT_CUSTOMER_ID);
    const loginCustomerId = env.GOOGLE_ADS_LOGIN_CUSTOMER_ID
      ? normalizeCustomerId(env.GOOGLE_ADS_LOGIN_CUSTOMER_ID)
      : null;
    const token = await getAccessToken(env.GOOGLE_ADS_SERVICE_ACCOUNT_JSON);
    const query = (gaql) => searchStream({ customerId, loginCustomerId, token, query: gaql });
    const metadata = await query(
      "SELECT customer.id, customer.currency_code, customer.time_zone FROM customer LIMIT 1",
    );
    const customer = metadata[0]?.customer;
    if (
      !customer ||
      String(customer.id) !== customerId ||
      !/^[A-Z]{3}$/.test(customer.currencyCode || "") ||
      typeof customer.timeZone !== "string"
    ) {
      throw new AdsError(
        "ACCOUNT_METADATA_ERROR",
        "Não foi possível confirmar a conta, moeda ou fuso horário do Google Ads.",
      );
    }
    const { period, previous_period } = resolvePeriod(params, new Date(), customer.timeZone);
    const currentRows = await query(campaignQuery(period));
    const previousRows = previous_period ? await query(campaignQuery(previous_period)) : [];
    const current = aggregateRows(currentRows, period);
    const previous = previous_period ? aggregateRows(previousRows, previous_period) : null;
    return json({
      success: true,
      generated_at: new Date().toISOString(),
      customer_id: customerId,
      currency_code: customer.currencyCode,
      period,
      previous_period,
      totals: current.totals,
      comparison: previous ? compareTotals(current.totals, previous.totals) : null,
      daily: current.daily,
      campaigns: current.campaigns.map((campaign) => {
        const old = previous?.campaigns.find((item) => item.campaign_id === campaign.campaign_id);
        return { ...campaign, comparison: old ? compareTotals(campaign, old) : null };
      }),
    });
  } catch (error) {
    const safe =
      error instanceof AdsError
        ? error
        : new AdsError("GOOGLE_API_ERROR", "Não foi possível concluir a consulta ao Google Ads.");
    return json(
      {
        success: false,
        generated_at: new Date().toISOString(),
        error: safe.code,
        message: safe.message,
        provider_status: safe.providerStatus,
      },
      safe.status,
    );
  }
}
