import { useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { format, subMonths } from "date-fns";
import { ptBR } from "date-fns/locale";
import type { DateRange } from "react-day-picker";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { CalendarDays, FileDown, RefreshCw, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { GOOGLE_ADS_DASHBOARD_URL } from "@/config/api";
import {
  formatGoogleDate,
  formatGoogleMetric,
  googlePeriods,
  googleMetricLabels,
  isGoogleDashboardData,
} from "@/lib/dashboard/google-ads-data";
import type { GoogleDashboardData, GoogleMetricKey } from "@/lib/dashboard/google-ads-data";
import { exportGoogleReportPdf } from "@/lib/dashboard/export-google-report";

const CACHE_KEY = "pisos-google-ads-dashboard-v1";
const CACHE_TTL = 5 * 60 * 1000;
const metricKeys = Object.keys(googleMetricLabels) as GoogleMetricKey[];
const errorMessages: Record<string, string> = {
  CONFIG_MISSING: "A conexão Google Ads ainda não foi configurada no Cloudflare Pages.",
  CONFIG_INVALID: "Confira o JSON da service account e os IDs configurados no Cloudflare Pages.",
  GOOGLE_AUTH_ERROR: "O Google recusou a autenticação. Confira a service account e sua chave.",
  GOOGLE_AUTH_NETWORK_ERROR:
    "Não foi possível conectar ao serviço de autenticação do Google (oauth2.googleapis.com).",
  GOOGLE_API_NETWORK_ERROR:
    "A autenticação funcionou, mas não foi possível conectar à API do Google Ads (googleads.googleapis.com).",
  GOOGLE_PERMISSION_ERROR:
    "Confira a permissão somente leitura da service account, o acesso Explorer ou superior do projeto Google Cloud e o MCC, se utilizado.",
  GOOGLE_QUOTA_ERROR:
    "O limite de consultas do Google Ads foi atingido. Aguarde antes de atualizar.",
  INVALID_DATE_RANGE:
    "Escolha datas não futuras dentro do histórico diário disponível (até 37 meses).",
  RESULT_TOO_LARGE: "Selecione um período menor para consultar este relatório.",
  API_UNAVAILABLE:
    "A consulta Google Ads não está disponível neste ambiente. Configure e publique a função no Cloudflare Pages para validar os dados reais.",
};
class GoogleFetchError extends Error {
  constructor(public code: string) {
    super(
      errorMessages[code] || "Não foi possível consultar o Google Ads. Tente atualizar novamente.",
    );
  }
}
function readCache(key: string): GoogleDashboardData | null {
  try {
    const entry: unknown = JSON.parse(sessionStorage.getItem(`${CACHE_KEY}:${key}`) || "null");
    if (
      typeof entry !== "object" ||
      entry === null ||
      !("savedAt" in entry) ||
      typeof entry.savedAt !== "number" ||
      Date.now() - entry.savedAt > CACHE_TTL ||
      !("data" in entry) ||
      !isGoogleDashboardData(entry.data)
    )
      return null;
    return entry.data;
  } catch {
    return null;
  }
}
function writeCache(key: string, data: GoogleDashboardData) {
  try {
    const keys = Object.keys(sessionStorage).filter((item) => item.startsWith(`${CACHE_KEY}:`));
    if (keys.length >= 10) for (const item of keys) sessionStorage.removeItem(item);
    sessionStorage.setItem(`${CACHE_KEY}:${key}`, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    /* Optional cache: storage failure must not block the report. */
  }
}

export function GoogleAdsDashboard() {
  const [period, setPeriod] = useState("last_7_days");
  const [campaign, setCampaign] = useState("all");
  const [draftRange, setDraftRange] = useState<DateRange | undefined>();
  const [appliedRange, setAppliedRange] = useState<{ from: string; to: string } | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [chartMetric, setChartMetric] = useState<GoogleMetricKey>("spend");
  const [exportError, setExportError] = useState<string | null>(null);
  const forceRefresh = useRef(false);
  const params = new URLSearchParams({ preset: period });
  if (period === "custom" && appliedRange) {
    params.set("from", appliedRange.from);
    params.set("to", appliedRange.to);
  }
  const cacheKey = params.toString();
  const ready = period !== "custom" || appliedRange !== null;
  const query = useQuery({
    queryKey: ["google-ads-dashboard", cacheKey],
    enabled: ready,
    staleTime: CACHE_TTL,
    retry: false,
    queryFn: async ({ signal }) => {
      const cached = forceRefresh.current ? null : readCache(cacheKey);
      forceRefresh.current = false;
      if (cached) return { report: cached, fromCache: true };
      let response: Response;
      try {
        response = await fetch(`${GOOGLE_ADS_DASHBOARD_URL}?${cacheKey}`, {
          signal,
          cache: "no-store",
          headers: { Accept: "application/json" },
        });
      } catch (error) {
        if (signal.aborted) throw error;
        throw new GoogleFetchError("NETWORK_ERROR");
      }
      if (!(response.headers.get("content-type") || "").includes("application/json"))
        throw new GoogleFetchError("API_UNAVAILABLE");
      let result: unknown;
      try {
        result = await response.json();
      } catch {
        throw new GoogleFetchError("API_UNAVAILABLE");
      }
      if (!response.ok || !isGoogleDashboardData(result)) {
        const code =
          typeof result === "object" &&
          result !== null &&
          "error" in result &&
          typeof result.error === "string"
            ? result.error
            : "GOOGLE_RESPONSE_ERROR";
        throw new GoogleFetchError(code);
      }
      writeCache(cacheKey, result);
      return { report: result, fromCache: false };
    },
  });
  const data = query.data?.report;
  const selectedCampaign = data?.campaigns.find((item) => item.campaign_id === campaign);
  const selectedId = selectedCampaign ? campaign : "all";
  const metrics = selectedCampaign || data?.totals;
  const daily = selectedCampaign?.daily || data?.daily || [];
  const campaigns = selectedCampaign ? [selectedCampaign] : data?.campaigns || [];
  const comparison = selectedCampaign ? selectedCampaign.comparison : data?.comparison;
  const error = query.error;
  const cached = query.data?.fromCache === true || Boolean(error && data);
  const title = selectedCampaign?.campaign_name || "Todas as campanhas";
  const showNoData = Boolean(data && campaigns.length === 0);
  const currency = data?.currency_code || "BRL";
  const formatMetric = (key: GoogleMetricKey, value: number | null) =>
    formatGoogleMetric(key, value, currency);
  const today = data?.period.available_to
    ? new Date(`${data.period.available_to}T12:00:00`)
    : new Date();
  const earliest = data?.period.available_from
    ? new Date(`${data.period.available_from}T12:00:00`)
    : subMonths(today, 37);
  const update = () => {
    forceRefresh.current = true;
    void query.refetch();
  };
  const exportPdf = () => {
    if (!data || !metrics) return;
    setExportError(null);
    try {
      exportGoogleReportPdf(data, metrics, campaigns, title, cached);
    } catch {
      setExportError(
        "Não foi possível abrir o relatório Google Ads. Verifique se o navegador permite novas abas.",
      );
    }
  };

  return (
    <div className="space-y-5 md:space-y-8">
      <section className="border-b border-border pb-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase text-brand-green-teal">Google Ads</p>
            <h1 className="mt-1 text-2xl font-bold text-foreground md:text-3xl">
              Resultado dos anúncios
            </h1>
            <p className="mt-2 text-sm text-muted-foreground">
              Pisos do Bosque{data ? ` · ${data.customer_id} · ${data.currency_code}` : ""}
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={exportPdf}
              disabled={!metrics || query.isFetching}
              title="Exportar relatório Google Ads em PDF"
            >
              <FileDown className="size-4" />
              <span className="hidden sm:inline">Exportar PDF</span>
              <span className="sr-only sm:hidden">Exportar PDF Google Ads</span>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={update}
              disabled={!ready || query.isFetching}
              title="Atualizar Google Ads"
            >
              <RefreshCw className={`size-4 ${query.isFetching ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Atualizar</span>
              <span className="sr-only sm:hidden">Atualizar Google Ads</span>
            </Button>
          </div>
        </div>
        <p className="mt-3 text-xs text-muted-foreground" role="status">
          {query.isFetching
            ? "Atualizando Google Ads..."
            : cached
              ? "Últimos dados salvos · "
              : data
                ? "Atualizado · "
                : "Aguardando consulta Google Ads"}
          {data && !query.isFetching ? new Date(data.generated_at).toLocaleString("pt-BR") : ""}
        </p>
        <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
          Conversões atribuídas e registradas pelo Google Ads; não equivalem necessariamente a leads
          reais ou contatos confirmados. Dados recentes podem ser revisados pela plataforma.
        </p>
      </section>

      {exportError && (
        <p role="alert" className="text-sm text-destructive">
          {exportError}
        </p>
      )}

      <section
        aria-label="Filtros Google Ads"
        className="grid gap-3 sm:grid-cols-2 lg:flex lg:items-end"
      >
        <div className="min-w-0 lg:w-80">
          <Label htmlFor="google-campaign" className="mb-1.5 block text-xs">
            Campanha
          </Label>
          <Select value={selectedId} onValueChange={setCampaign}>
            <SelectTrigger id="google-campaign" className="h-11 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Todas as campanhas</SelectItem>
              {data?.campaigns.map((item) => (
                <SelectItem key={item.campaign_id} value={item.campaign_id}>
                  {item.campaign_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="min-w-0 lg:w-80">
          <Label htmlFor="google-period" className="mb-1.5 block text-xs">
            Período
          </Label>
          <Select
            value={period}
            onValueChange={(value) => {
              setPeriod(value);
              setCampaign("all");
            }}
          >
            <SelectTrigger id="google-period" className="h-11 w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(googlePeriods).map(([key, label]) => (
                <SelectItem key={key} value={key}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {period === "custom" && (
          <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
            <PopoverTrigger asChild>
              <Button variant="outline" className="h-11 sm:col-span-2">
                <CalendarDays className="size-4" />
                Calendário personalizado
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="w-auto max-w-[calc(100vw-1.5rem)] p-0">
              <Calendar
                mode="range"
                selected={draftRange}
                onSelect={setDraftRange}
                numberOfMonths={1}
                locale={ptBR}
                disabled={[{ before: earliest }, { after: today }]}
                defaultMonth={draftRange?.from || today}
              />
              <div className="flex justify-end gap-2 border-t p-3">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDraftRange(undefined);
                    setAppliedRange(null);
                    setPeriod("last_7_days");
                    setCalendarOpen(false);
                  }}
                >
                  Limpar
                </Button>
                <Button
                  size="sm"
                  disabled={!draftRange?.from}
                  onClick={() => {
                    if (!draftRange?.from) return;
                    setAppliedRange({
                      from: format(draftRange.from, "yyyy-MM-dd"),
                      to: format(draftRange.to || draftRange.from, "yyyy-MM-dd"),
                    });
                    setCalendarOpen(false);
                  }}
                >
                  Aplicar
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        )}
      </section>
      {data && (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {formatGoogleDate(data.period.from)} – {formatGoogleDate(data.period.to)} · {title} · Fuso
          da conta: {data.period.time_zone}
          {data.period.mode === "maximum"
            ? " · Histórico diário disponível, limitado a até 37 meses."
            : ""}
        </p>
      )}
      {period === "maximum" && !data && (
        <p className="text-xs text-muted-foreground">
          Histórico diário disponível: até 37 meses, conforme a retenção do Google Ads.
        </p>
      )}
      {!ready && (
        <p className="py-8 text-center text-sm text-muted-foreground">
          Selecione e aplique o período personalizado.
        </p>
      )}
      {query.isFetching && !data && (
        <div className="flex items-center justify-center gap-3 py-16" role="status">
          <RefreshCw className="size-5 animate-spin text-brand-green-teal" />
          <span className="text-sm text-muted-foreground">Carregando dados do Google Ads...</span>
        </div>
      )}
      {error && (
        <div
          role="alert"
          className="flex gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-4"
        >
          <AlertCircle className="size-5 shrink-0 text-destructive" />
          <div className="min-w-0">
            <h2 className="font-semibold">
              {error instanceof GoogleFetchError && error.code.startsWith("CONFIG_")
                ? "Conexão Google Ads pendente"
                : "Não foi possível atualizar Google Ads"}
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
              {error.message}
              {cached ? " Os números exibidos são da última consulta salva." : ""}
            </p>
          </div>
        </div>
      )}
      {showNoData && (
        <div className="border-y border-border py-12 text-center">
          <h2 className="text-lg font-semibold">Nenhum dado no período</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            O Google Ads não retornou campanhas com métricas para essas datas. Selecione outro
            período.
          </p>
        </div>
      )}

      {metrics && !showNoData && (
        <>
          <section
            aria-label="Indicadores Google Ads"
            className="grid grid-cols-2 gap-3 lg:grid-cols-3"
          >
            {metricKeys
              .filter((key) => key !== "roas" || metrics.roas !== null)
              .map((key, index) => (
                <div
                  key={key}
                  className={`min-w-0 rounded-lg border p-4 ${index < 3 ? "border-brand-green-teal/20 bg-brand-green-teal/5" : "border-border bg-card"}`}
                >
                  <h2 className="text-xs font-medium text-muted-foreground">
                    {googleMetricLabels[key]}
                  </h2>
                  <p className="mt-2 break-words text-xl font-bold tabular-nums text-foreground sm:text-2xl">
                    {formatMetric(key, metrics[key])}
                  </p>
                  {comparison?.[key]?.change_percent != null && (
                    <p className="mt-2 text-xs text-muted-foreground">
                      {comparison[key].change_percent > 0 ? "+" : ""}
                      {comparison[key].change_percent.toLocaleString("pt-BR", {
                        maximumFractionDigits: 1,
                      })}
                      % vs. período anterior
                    </p>
                  )}
                </div>
              ))}
          </section>
          <p className="text-xs text-muted-foreground">
            {comparison && data?.previous_period
              ? `Comparação: ${formatGoogleDate(data.previous_period.from)} – ${formatGoogleDate(data.previous_period.to)}, mesma duração. O dia atual pode estar incompleto.`
              : "Comparação indisponível para este recorte ou fora do histórico diário disponível."}
          </p>
          <section
            aria-label="Desempenho diário Google Ads"
            className="border-y border-border py-5"
          >
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-lg font-semibold text-brand-green-teal">Desempenho diário</h2>
              <Select
                value={chartMetric}
                onValueChange={(value) => {
                  if (metricKeys.includes(value as GoogleMetricKey))
                    setChartMetric(value as GoogleMetricKey);
                }}
              >
                <SelectTrigger aria-label="Métrica do gráfico Google Ads" className="w-52">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {metricKeys.map((key) => (
                    <SelectItem key={key} value={key}>
                      {googleMetricLabels[key]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <ChartContainer
              className="h-72 w-full aspect-auto"
              config={{
                [chartMetric]: {
                  label: googleMetricLabels[chartMetric],
                  color: "var(--brand-green-teal)",
                },
              }}
            >
              <LineChart
                data={daily}
                accessibilityLayer
                margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
              >
                <CartesianGrid vertical={false} stroke="var(--border)" />
                <XAxis
                  dataKey="date"
                  tickFormatter={(value: string) => value.slice(5).split("-").reverse().join("/")}
                  minTickGap={32}
                  tickLine={false}
                  axisLine={false}
                />
                <YAxis
                  width={60}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(value: number) =>
                    new Intl.NumberFormat("pt-BR", { notation: "compact" }).format(value)
                  }
                />
                <ChartTooltip
                  content={
                    <ChartTooltipContent
                      labelFormatter={(value) => formatGoogleDate(String(value))}
                      formatter={(value) => (
                        <span className="font-medium tabular-nums">
                          {formatMetric(chartMetric, Number(value))}
                        </span>
                      )}
                    />
                  }
                />
                <Line
                  type="linear"
                  dataKey={chartMetric}
                  stroke={`var(--color-${chartMetric})`}
                  strokeWidth={2}
                  dot={daily.length === 1}
                  activeDot={{ r: 4 }}
                  isAnimationActive={false}
                  connectNulls={false}
                />
              </LineChart>
            </ChartContainer>
          </section>
          <section aria-label="Campanhas Google Ads">
            <h2 className="mb-4 text-lg font-semibold text-brand-green-teal">Campanhas</h2>
            <div className="max-w-full overflow-x-auto rounded-lg border border-border">
              <table className="w-full min-w-[940px] text-sm">
                <thead className="bg-muted">
                  <tr>
                    <th className="p-3 text-left font-medium">Campanha</th>
                    {metricKeys
                      .filter((key) => key !== "roas" || metrics.roas !== null)
                      .map((key) => (
                        <th
                          key={key}
                          className="whitespace-nowrap p-3 text-right text-xs font-medium"
                        >
                          {googleMetricLabels[key]}
                        </th>
                      ))}
                  </tr>
                </thead>
                <tbody>
                  {campaigns.map((item) => (
                    <tr key={item.campaign_id} className="border-t border-border">
                      <td className="max-w-64 p-3">
                        <p className="break-words font-medium">{item.campaign_name}</p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {(
                            { ENABLED: "Ativa", PAUSED: "Pausada", REMOVED: "Removida" } as Record<
                              string,
                              string
                            >
                          )[item.status] || "Status não informado"}
                        </p>
                      </td>
                      {metricKeys
                        .filter((key) => key !== "roas" || metrics.roas !== null)
                        .map((key) => (
                          <td key={key} className="whitespace-nowrap p-3 text-right tabular-nums">
                            {formatMetric(key, item[key])}
                          </td>
                        ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
