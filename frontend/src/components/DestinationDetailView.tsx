import { useMemo, useState } from "react";
import {
  Activity,
  ArrowRight,
  Award,
  CalendarSearch,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  Gauge,
  GitBranch,
  LineChart as LineChartIcon,
  Radar,
  Save,
  ShieldCheck,
  TrainFront,
  TrendingDown,
  Zap,
} from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { DynamicFilterBar } from "@/components/DynamicFilterBar";
import { FlightProviderLinks } from "@/components/FlightProviderLinks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { getAirportMeta } from "@/lib/airports";
import { applyFlightFilters, getDisplayPrice } from "@/lib/filterFlights";
import type { DestinationConfig, DestinationDetailResponse, DynamicFiltersState } from "@/lib/types";
import { cn, formatBRL, formatCurrency, formatDateBR, formatDuration } from "@/lib/utils";

interface DestinationDetailViewProps {
  data: DestinationDetailResponse | null;
  loading: boolean;
  filters: DynamicFiltersState;
  onFiltersChange: (next: DynamicFiltersState) => void;
  onTriggerRecScan: (force: boolean) => void;
  onScanDestStrategies?: (destCode: string, maxJumps?: number) => void;
  onUpdateRouteConfig?: (updated: DestinationConfig, reanalyze?: boolean) => Promise<void> | void;
  onOpenStrategies?: () => void;
  strategiesBusy?: boolean;
}

export function DestinationDetailView({
  data,
  loading,
  filters,
  onFiltersChange,
  onTriggerRecScan,
  onScanDestStrategies,
  onUpdateRouteConfig,
  onOpenStrategies,
  strategiesBusy,
}: DestinationDetailViewProps) {
  const [showRouteEditor, setShowRouteEditor] = useState(false);
  const [routeOriginsText, setRouteOriginsText] = useState("");
  const [routeMinStay, setRouteMinStay] = useState(7);
  const [routeMaxStay, setRouteMaxStay] = useState(12);
  const [routeAlert, setRouteAlert] = useState("");
  const [routeMaxJumps, setRouteMaxJumps] = useState(1);
  const [routePrefHubs, setRoutePrefHubs] = useState("");
  const [savingRoute, setSavingRoute] = useState(false);

  const flights = data?.flights || [];
  const filteredFlights = useMemo(() => applyFlightFilters(flights, filters), [flights, filters]);

  const openEditor = () => {
    const rc = data?.route_config;
    setRouteOriginsText((rc?.origins || (data?.origin && data.origin !== "ALL" ? [data.origin] : ["GRU"])).join(", "));
    setRouteMinStay(rc?.min_stay_days ?? 7);
    setRouteMaxStay(rc?.max_stay_days ?? 12);
    setRouteAlert(rc?.alert_price_threshold ? String(rc.alert_price_threshold) : "");
    setRouteMaxJumps(rc?.max_jumps ?? data?.smart_routing_config?.max_jumps ?? 1);
    setRoutePrefHubs((rc?.preferred_hubs || []).join(", "));
    setShowRouteEditor((v) => !v);
  };

  const handleSaveRoute = async (reanalyze = false) => {
    if (!data || !onUpdateRouteConfig || savingRoute) return;
    setSavingRoute(true);
    try {
      const origs = routeOriginsText
        .split(/[,;\s]+/)
        .map((x) => x.trim().toUpperCase())
        .filter((x) => /^[A-Z]{3}$/.test(x));
      const hubs = routePrefHubs
        .split(/[,;\s]+/)
        .map((x) => x.trim().toUpperCase())
        .filter((x) => /^[A-Z]{3}$/.test(x));
      await onUpdateRouteConfig(
        {
          code: data.destination,
          name: data.route_config?.name || data.destination,
          origins: origs.length > 0 ? origs : undefined,
          trip_type: data.route_config?.trip_type || data.trip_type || "round-trip",
          min_stay_days: Math.max(1, routeMinStay),
          max_stay_days: Math.max(routeMinStay, routeMaxStay),
          alert_price_threshold: routeAlert ? Number(routeAlert) : null,
          max_jumps: Math.max(1, Math.min(3, routeMaxJumps)),
          preferred_hubs: hubs,
        },
        reanalyze
      );
      setShowRouteEditor(false);
    } finally {
      setSavingRoute(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="py-16 text-center text-sm text-muted-foreground">
        Carregando análise completa do destino...
      </div>
    );
  }

  if (!data) return null;

  const stats = data.stats;
  const decision = data.decision;
  const bestMonth = data.best_month;
  const monthlyStats = data.monthly_stats || [];
  const trends = data.trends || [];
  const hasMultiMonth = monthlyStats.length > 1;

  // Posição no termômetro visual entre P10 e Max
  const p10 = stats.p10_price || stats.min_price || 0;
  const med = stats.median_price || stats.avg_price || 0;
  const minP = stats.min_price || 0;
  const thermPos =
    med > p10 ? Math.max(4, Math.min(96, Math.round(((minP - p10) / Math.max(1, med * 1.4 - p10)) * 100))) : 15;

  const verdictStyle =
    decision?.verdict === "COMPRAR_AGORA"
      ? "border-emerald-500/40 bg-gradient-to-r from-emerald-950/35 via-card to-card"
      : decision?.verdict === "MONITORAR"
      ? "border-amber-500/40 bg-gradient-to-r from-amber-950/25 via-card to-card"
      : "border-rose-500/40 bg-gradient-to-r from-rose-950/25 via-card to-card";

  return (
    <div className="space-y-6">
      {/* Banner Aeroportos Metropolitanos + Personalização Individual & Auditoria */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-foreground">
              Aeroportos monitorados em {data.destination}:
            </span>
            {data.airports_included.map((code) => (
              <Badge key={code} variant="default" className="font-mono">
                {code}
              </Badge>
            ))}
            {data.route_config && (
              <Badge variant="outline" className="text-[10px]">
                Estadia {data.route_config.min_stay_days ?? 7}–{data.route_config.max_stay_days ?? 12}d · Até{" "}
                {data.route_config.max_jumps ?? data.smart_routing_config?.max_jumps ?? 1} salto(s)
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onUpdateRouteConfig && (
              <Button variant="outline" size="xs" onClick={openEditor}>
                <Edit3 className="h-3 w-3" />
                Personalizar Rota
              </Button>
            )}
            {data.validation && (
              <Badge variant={data.validation.is_valid ? "emerald" : "amber"}>
                <ShieldCheck className="h-3 w-3" />
                Lote validado ({data.validation.valid_count}/{data.validation.checked_count} •{" "}
                {data.validation.duplicates_found} duplicatas)
              </Badge>
            )}
          </div>
        </div>

        {showRouteEditor && onUpdateRouteConfig && (
          <Card className="border-indigo-500/40 bg-indigo-950/20">
            <CardContent className="space-y-3 p-3.5 text-xs">
              <div className="font-bold text-indigo-200">
                Personalizar Detalhes Individuais de {data.destination}
              </div>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                <div>
                  <label className="mb-1 block text-[10px] text-muted-foreground">Origens da rota</label>
                  <Input value={routeOriginsText} onChange={(e) => setRouteOriginsText(e.target.value.toUpperCase())} placeholder="GRU, VCP" className="h-8 font-mono text-xs uppercase" />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-muted-foreground">Estadia mín (d)</label>
                  <Input type="number" min={1} value={routeMinStay} onChange={(e) => setRouteMinStay(Math.max(1, Number(e.target.value) || 7))} className="h-8 text-xs" />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-muted-foreground">Estadia máx (d)</label>
                  <Input type="number" min={1} value={routeMaxStay} onChange={(e) => setRouteMaxStay(Math.max(routeMinStay, Number(e.target.value) || 12))} className="h-8 text-xs" />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-muted-foreground">Teto Alerta (R$)</label>
                  <Input type="number" min={0} value={routeAlert} onChange={(e) => setRouteAlert(e.target.value)} className="h-8 text-xs" />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-muted-foreground">Máx. Saltos Jump</label>
                  <select value={String(routeMaxJumps)} onChange={(e) => setRouteMaxJumps(Number(e.target.value) || 1)} className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs font-bold">
                    <option value="1">1 Salto (Padrão)</option>
                    <option value="2">Até 2 Saltos</option>
                    <option value="3">Até 3 Saltos</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-muted-foreground">Hubs desta rota</label>
                  <Input value={routePrefHubs} onChange={(e) => setRoutePrefHubs(e.target.value.toUpperCase())} placeholder="Auto (ex: MAD, LIS)" className="h-8 font-mono text-xs uppercase" />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="xs" onClick={() => setShowRouteEditor(false)}>Cancelar</Button>
                <Button variant="default" size="xs" disabled={savingRoute} onClick={() => handleSaveRoute(false)}>
                  <Save className="h-3 w-3" /> Salvar
                </Button>
                <Button variant="emerald" size="xs" disabled={savingRoute} onClick={() => handleSaveRoute(true)}>
                  <Radar className="h-3 w-3" /> Salvar & Recalcular Jump
                </Button>
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Termômetro Inteligente de Compra */}
      {decision && (
        <Card className={verdictStyle}>
          <CardContent className="grid grid-cols-1 gap-4 p-5 lg:grid-cols-3 lg:items-center">
            <div className="lg:col-span-2">
              <div className="mb-1 flex flex-wrap items-center gap-2">
                <Gauge className="h-4 w-4 text-emerald-400" />
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Termômetro Inteligente de Compra
                </span>
                <Badge
                  variant={
                    decision.verdict === "COMPRAR_AGORA"
                      ? "emerald"
                      : decision.verdict === "MONITORAR"
                      ? "amber"
                      : "destructive"
                  }
                >
                  {decision.label}
                </Badge>
              </div>
              <p className="text-sm font-medium text-foreground">{decision.reason}</p>
            </div>

            <div className="space-y-1.5 rounded-xl border border-border/70 bg-background/50 p-3">
              <div className="flex justify-between text-[11px] text-muted-foreground">
                <span>Piso P10: <strong className="font-mono text-emerald-400">{formatBRL(stats.p10_price)}</strong></span>
                <span>Mediana: <strong className="font-mono text-indigo-300">{formatBRL(stats.median_price)}</strong></span>
              </div>
              <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-gradient-to-r from-emerald-500 via-amber-400 to-rose-500">
                <div
                  className="absolute top-0 h-full w-1.5 -translate-x-1/2 rounded-full bg-white shadow ring-2 ring-black/60"
                  style={{ left: `${thermPos}%` }}
                />
              </div>
              <div className="flex justify-between text-[10px] text-muted-foreground">
                <span>🟢 Barato</span>
                <span>🟡 Justo</span>
                <span>🔴 Caro</span>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Melhor Mês para Viajar (18 Meses) */}
      {bestMonth && hasMultiMonth ? (
        <Card className="border-emerald-500/30 bg-gradient-to-r from-emerald-950/30 via-card to-indigo-950/30">
          <CardContent className="space-y-4 p-5">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Award className="h-4 w-4 text-emerald-400" />
                  <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                    Recomendação Inteligente (18 Meses + Zoom-In)
                  </span>
                  <Badge variant="emerald">CAMPEÃO: {bestMonth.month_name}</Badge>
                  {bestMonth.savings_pct ? (
                    <Badge variant="amber">-{bestMonth.savings_pct}% vs outros meses</Badge>
                  ) : null}
                </div>
                <h3 className="text-lg font-extrabold">
                  Melhor mês para viajar:{" "}
                  <span className="text-emerald-400">{bestMonth.month_name}</span> • Menor:{" "}
                  <span className="font-mono">{formatBRL(bestMonth.min_price, true)}</span>
                </h3>
                <p className="text-xs text-muted-foreground">
                  {bestMonth.origin} ➔ {bestMonth.destination} via {bestMonth.cheapest_provider} ({bestMonth.cheapest_airline})
                  {bestMonth.cheapest_date && ` • Embarque em ${formatDateBR(bestMonth.cheapest_date)}`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={bestMonth.provider_link || bestMonth.google_link || "#"}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white shadow transition hover:bg-emerald-500"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Ver Melhor Mês
                </a>
                <Button variant="outline" size="sm" onClick={() => onTriggerRecScan(true)}>
                  <CalendarSearch className="h-3.5 w-3.5" />
                  Atualizar 18M
                </Button>
              </div>
            </div>

            {/* Gráfico de Barras Mensal */}
            <div className="h-44 w-full rounded-xl border border-border/60 bg-background/40 p-2">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyStats}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                  <XAxis dataKey="year_month" tick={{ fill: "#94a3b8", fontSize: 11 }} />
                  <YAxis
                    tick={{ fill: "#94a3b8", fontSize: 11 }}
                    tickFormatter={(v) => `R$${(Number(v) / 1000).toFixed(1)}k`}
                  />
                  <RechartsTooltip
                    contentStyle={{
                      backgroundColor: "#0f172a",
                      borderColor: "#334155",
                      borderRadius: "0.75rem",
                      fontSize: "12px",
                    }}
                    formatter={(value: number) => formatBRL(value, true)}
                  />
                  <Bar
                    dataKey="min_price"
                    name="Menor Preço do Mês"
                    radius={[4, 4, 0, 0]}
                    cursor="pointer"
                    onClick={(bar) => {
                      if (bar?.year_month) {
                        onFiltersChange({
                          ...filters,
                          selectedMonth:
                            filters.selectedMonth === bar.year_month ? null : String(bar.year_month),
                        });
                      }
                    }}
                  >
                    {monthlyStats.map((m) => (
                      <Cell
                        key={m.year_month}
                        fill={
                          filters.selectedMonth === m.year_month
                            ? "#f59e0b"
                            : m.year_month === bestMonth.year_month
                            ? "#10b981"
                            : "#6366f1"
                        }
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {/* Grade Completa dos 18 Meses (Normal × Jump) — clicável para filtrar tabela */}
            <div>
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span>
                  Mapa completo dos 18 meses ({monthlyStats.length}/18 com tarifa publicada · clique num mês para filtrar):
                </span>
                {filters.selectedMonth && (
                  <button
                    type="button"
                    onClick={() => onFiltersChange({ ...filters, selectedMonth: null })}
                    className="font-bold text-amber-400 hover:underline"
                  >
                    Mostrar todos os meses
                  </button>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
                {(data.full_18m_grid && data.full_18m_grid.length > 0
                  ? data.full_18m_grid
                  : monthlyStats.map((m) => ({
                      year_month: m.year_month,
                      month_name: m.month_name,
                      direct_price: m.min_price,
                      direct_provider: m.cheapest_provider,
                      direct_samples: m.total_samples,
                      jump_price: null,
                      jump_savings: 0,
                      jump_savings_pct: 0,
                      jump_is_cheaper: false,
                      winner: m.min_price ? ("direct" as const) : ("pending" as const),
                    }))
                ).map((cell) => {
                  const isTop = cell.year_month === bestMonth.year_month;
                  const isSelected = filters.selectedMonth === cell.year_month;
                  const jumpWins = cell.winner === "jump" && cell.jump_price !== null;
                  const hasData = cell.direct_price !== null || cell.jump_price !== null;
                  return (
                    <button
                      key={cell.year_month}
                      type="button"
                      disabled={!hasData}
                      onClick={() =>
                        hasData &&
                        onFiltersChange({
                          ...filters,
                          selectedMonth: isSelected ? null : cell.year_month,
                        })
                      }
                      className={cn(
                        "rounded-xl border p-2.5 text-left transition-all",
                        !hasData && "cursor-default border-dashed border-border/50 bg-background/25 opacity-60",
                        isSelected
                          ? "border-amber-400 bg-amber-500/15 ring-1 ring-amber-400/50"
                          : jumpWins
                          ? "border-emerald-500/50 bg-emerald-500/12"
                          : isTop
                          ? "border-emerald-500/40 bg-emerald-500/10"
                          : hasData
                          ? "border-border/70 bg-secondary/40 hover:border-border"
                          : ""
                      )}
                    >
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span className={jumpWins || isTop ? "text-emerald-300" : "text-foreground"}>
                          {cell.month_name.slice(0, 3)} {cell.year_month.slice(2, 4)}
                        </span>
                        {jumpWins && cell.jump_savings > 0 ? (
                          <span className="rounded bg-emerald-500/25 px-1 font-mono text-[9px] text-emerald-300">
                            Jump -{cell.jump_savings_pct}%
                          </span>
                        ) : isTop ? (
                          <span className="text-[9px] text-emerald-400">TOP</span>
                        ) : !hasData ? (
                          <span className="text-[9px] text-muted-foreground">Sem tarifa</span>
                        ) : null}
                      </div>
                      <div className="mt-1 font-mono text-sm font-black text-foreground tabular-nums">
                        {cell.direct_price ? formatBRL(cell.direct_price) : "--"}
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        {cell.jump_price ? (
                          <span className="font-mono font-bold text-emerald-300">
                            Jump: {formatBRL(cell.jump_price)}
                          </span>
                        ) : hasData ? (
                          `${cell.direct_provider || "Direto"} • ${cell.direct_samples || 1} of.`
                        ) : (
                          "Ainda não aberto"
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-amber-500/30">
          <CardContent className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-center">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                Análise Multi-Meses
              </span>
              <h3 className="text-base font-bold">
                Descubra o mês mais barato nos próximos 18 meses para {data.destination}
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Nosso scanner testa terças/quartas e executa Zoom-In automático na semana mais barata.
              </p>
            </div>
            <Button variant="emerald" onClick={() => onTriggerRecScan(true)}>
              <CalendarSearch className="h-4 w-4" />
              Analisar 18 Meses
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Estratégias Inteligentes & Jumps para este Destino (18 Meses) */}
      <Card className="border-sky-500/35 bg-gradient-to-r from-sky-950/25 via-card to-emerald-950/20">
        <CardHeader className="border-b border-border/60 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-sm">
                <GitBranch className="h-4 w-4 text-emerald-400" />
                Estratégias Inteligentes & Jumps para {data.destination} (18 Meses)
                <Badge variant="sky" className="text-[10px]">
                  Até {data.smart_routing_config?.max_jumps ?? 1} salto(s)
                </Badge>
              </CardTitle>
              <CardDescription className="mt-0.5 text-xs">
                Verifica se entrar por um Hub mais barato (ex.: MAD, LIS, BCN) e saltar para {data.destination} economiza frente ao voo direto.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onScanDestStrategies && (
                <Button
                  variant="emerald"
                  size="sm"
                  disabled={Boolean(strategiesBusy)}
                  onClick={() => onScanDestStrategies(data.destination)}
                >
                  <Radar className={cn("h-3.5 w-3.5", strategiesBusy && "animate-spin")} />
                  {strategiesBusy ? "Garimpando..." : `Garimpar Jumps ${data.destination}`}
                </Button>
              )}
              {onOpenStrategies && (
                <Button variant="outline" size="sm" onClick={onOpenStrategies}>
                  Ver Painel 18M
                </Button>
              )}
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-3.5">
          {!data.smart_strategies || data.smart_strategies.length === 0 ? (
            <div className="flex flex-col items-start justify-between gap-2 rounded-xl border border-dashed border-border/80 bg-background/40 p-3.5 text-xs text-muted-foreground sm:flex-row sm:items-center">
              <span>
                Nenhum salto calculado ainda para <strong>{data.destination}</strong>. Clique em{" "}
                <strong>Garimpar Jumps {data.destination}</strong> para testar combinações inteligentes nos próximos 18 meses.
              </span>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {data.smart_strategies.slice(0, 4).map((strat, sIdx) => {
                const legs = strat.legs && strat.legs.length > 0 ? strat.legs : [strat.leg1, strat.leg2].filter(Boolean);
                const nodes =
                  strat.path_nodes && strat.path_nodes.length > 0
                    ? strat.path_nodes
                    : [strat.origin, ...(strat.hubs || [strat.hub]).filter(Boolean), strat.destination];
                return (
                  <div
                    key={`${strat.id}-${sIdx}`}
                    className={cn(
                      "space-y-2.5 rounded-xl border p-3",
                      strat.is_cheaper_than_direct
                        ? "border-emerald-500/45 bg-emerald-500/8"
                        : "border-border/75 bg-secondary/25"
                    )}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-1 font-mono text-xs font-bold">
                        {nodes.map((n, ni) => (
                          <span key={`${n}-${ni}`} className="inline-flex items-center gap-1">
                            {ni > 0 && <ArrowRight className="h-3 w-3 text-muted-foreground" />}
                            <Badge variant={ni > 0 && ni < nodes.length - 1 ? "sky" : "secondary"} className="text-[10px]">
                              {getAirportMeta(n).flag} {n}
                            </Badge>
                          </span>
                        ))}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {strat.is_cheaper_than_direct && (
                          <Badge variant="emerald" className="text-[10px] font-bold">
                            -{formatCurrency(strat.net_savings, strat.currency)} ({strat.savings_pct}%)
                          </Badge>
                        )}
                        <span className="font-mono text-sm font-black text-emerald-300">
                          {formatCurrency(strat.total_price, strat.currency)}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-lg border border-border/60 bg-background/45 p-2 text-xs">
                      <div>
                        <span className="block text-[10px] uppercase text-muted-foreground">No Normal (Direto)</span>
                        <span
                          className={cn(
                            "font-mono text-sm font-bold tabular-nums",
                            strat.is_cheaper_than_direct ? "text-slate-400 line-through" : "text-foreground"
                          )}
                        >
                          {strat.baseline_price ? formatCurrency(strat.baseline_price, strat.currency) : "--"}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="block text-[10px] uppercase text-emerald-300">Com Jump (Agora)</span>
                        <span className="font-mono text-base font-black text-emerald-300 tabular-nums">
                          {formatCurrency(strat.total_price, strat.currency)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-muted-foreground">
                      <span>
                        {strat.month_name} · {strat.jumps} salto(s) · Ida {formatDateBR(strat.departure_date)}
                      </span>
                      {strat.is_cheaper_than_direct && strat.baseline_price && (
                        <Badge variant="emerald" className="text-[10px] font-bold">
                          Economia de {formatCurrency(strat.net_savings, strat.currency)} ({strat.savings_pct}%)
                        </Badge>
                      )}
                    </div>

                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {legs.map((lg, li) =>
                        lg ? (
                          <div key={li} className="rounded-lg border border-border/60 bg-background/50 p-2 text-[11px]">
                            <div className="flex items-center justify-between font-bold">
                              <span>
                                {li + 1}. {lg.origin} ⇄ {lg.destination}
                              </span>
                              <span className="font-mono text-emerald-300">
                                {formatCurrency(lg.price, lg.currency || strat.currency)}
                              </span>
                            </div>
                            <div className="mb-1.5 truncate text-[10px] text-muted-foreground">
                              {formatDateBR(lg.departure_date)} · {lg.airlines}
                            </div>
                            <FlightProviderLinks flight={lg} compact showWhatsApp={false} />
                          </div>
                        ) : null
                      )}
                    </div>

                    {strat.ground_tips && strat.ground_tips.length > 0 && (
                      <div className="flex items-center gap-1.5 rounded-md border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-[10px] text-sky-200">
                        <TrainFront className="h-3 w-3 shrink-0 text-sky-400" />
                        <span>
                          Meio alternativo {strat.ground_tips[0].from}⇄{strat.ground_tips[0].to}: {strat.ground_tips[0].mode} (~{formatBRL(strat.ground_tips[0].est_cost_brl)})
                        </span>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* KPIs Executivos */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <TrendingDown className="h-3.5 w-3.5 text-emerald-400" />
              Menor Preço ({stats.live_min_price ? "Ao Vivo" : "Histórico"})
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-black text-emerald-400 tabular-nums">
              {formatBRL(stats.min_price, true)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[11px] text-muted-foreground">
            {stats.cheapest_provider} • {stats.cheapest_airline}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <Activity className="h-3.5 w-3.5 text-indigo-400" />
              Mediana Histórica (Típica)
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-bold tabular-nums">
              {formatBRL(stats.median_price, true)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[11px] text-muted-foreground">
            P10 Piso: <strong className="font-mono text-emerald-400">{formatBRL(stats.p10_price)}</strong>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Média Aparada (Anti-Outlier)</CardDescription>
            <CardTitle className="font-mono text-2xl font-bold tabular-nums">
              {formatBRL(stats.avg_price, true)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[11px] text-muted-foreground">
            Máximo bruto: {formatBRL(stats.max_price)}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription>Ofertas Auditadas no Banco</CardDescription>
            <CardTitle className="font-mono text-2xl font-bold text-primary tabular-nums">
              {stats.total_samples}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[11px] text-muted-foreground">
            {data.alert_price_threshold
              ? `Teto alerta: ${formatBRL(data.alert_price_threshold)}`
              : "Sem teto configurado"}
          </CardContent>
        </Card>
      </div>

      {/* Gráfico de Tendência por Data */}
      {trends.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <LineChartIcon className="h-4 w-4 text-primary" />
              Tendência de Menor Preço por Data de Embarque
            </CardTitle>
            <CardDescription>Compare o piso diário vs média das datas pesquisadas</CardDescription>
          </CardHeader>
          <CardContent className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trends} margin={{ top: 10, right: 16, left: 8, bottom: 0 }}>
                <defs>
                  <linearGradient id="minGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                <XAxis dataKey="departure_date" tick={{ fill: "#94a3b8", fontSize: 11 }} />
                <YAxis
                  tick={{ fill: "#94a3b8", fontSize: 11 }}
                  tickFormatter={(v) => `R$${(Number(v) / 1000).toFixed(1)}k`}
                />
                <RechartsTooltip
                  contentStyle={{
                    backgroundColor: "#0f172a",
                    borderColor: "#334155",
                    borderRadius: "0.75rem",
                    fontSize: "12px",
                  }}
                  formatter={(value: number) => formatBRL(value, true)}
                />
                <Area
                  type="monotone"
                  dataKey="min_price"
                  name="Menor Preço"
                  stroke="#10b981"
                  strokeWidth={2}
                  fill="url(#minGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {/* Filtros Dinâmicos + Tabela de Voos */}
      <DynamicFilterBar
        filters={filters}
        onChange={onFiltersChange}
        totalCount={flights.length}
        filteredCount={filteredFlights.length}
      />

      <Card className="overflow-hidden">
        <CardHeader className="border-b border-border/70 bg-secondary/30 py-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              Ranking de Voos ({filteredFlights.length} ofertas únicas)
            </CardTitle>
            <span className="text-xs text-muted-foreground">
              {filters.perPerson ? "Preços por pessoa" : "Preços totais para o grupo configurado"}
            </span>
          </div>
        </CardHeader>

        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-12">#</TableHead>
              <TableHead>Rota</TableHead>
              <TableHead>Ida & Volta</TableHead>
              <TableHead>Companhia & Site</TableHead>
              <TableHead>Escalas & Duração</TableHead>
              <TableHead>Smart Score</TableHead>
              <TableHead>Tarifa</TableHead>
              <TableHead className="text-right">Comprar / Comparar</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredFlights.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="py-10 text-center text-xs text-muted-foreground">
                  Nenhum voo encontrado com os filtros ativos. Clique em "Limpar" acima para restaurar.
                </TableCell>
              </TableRow>
            ) : (
              filteredFlights.map((f, idx) => {
                const shownPrice = getDisplayPrice(f, filters.perPerson);
                const isAltAirport = f.destination !== data.destination;
                return (
                  <TableRow
                    key={`${f.id || idx}-${f.origin}-${f.destination}-${f.departure_date}-${f.price}`}
                    className={cn(f.is_best_value && "bg-emerald-500/5")}
                  >
                    <TableCell className="font-mono text-xs text-muted-foreground">#{idx + 1}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-1 font-mono text-xs font-bold">
                        <Badge variant="secondary">{f.origin}</Badge>
                        <span>➔</span>
                        <Badge variant={isAltAirport ? "amber" : "default"}>{f.destination}</Badge>
                      </div>
                      {isAltAirport && (
                        <span className="mt-0.5 block text-[10px] text-amber-400">
                          Aeroporto alternativo
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="font-mono text-xs font-bold text-foreground">
                        {formatDateBR(f.departure_date)}{" "}
                        <span className="text-muted-foreground">({f.departure_time || "--:--"})</span>
                      </div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        Volta: {f.return_date ? formatDateBR(f.return_date) : "Só ida"}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="text-xs font-bold text-foreground">{f.airlines}</div>
                      <div className="mt-1 flex items-center gap-1.5">
                        <Badge variant={f.provider === "Kiwi" ? "emerald" : "default"}>
                          {f.provider}
                        </Badge>
                        <span className="text-[10px] text-muted-foreground">
                          {f.adults} adt • {f.carry_on_bags} mão • {f.checked_bags} desp.
                        </span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={f.stops === 0 ? "emerald" : "secondary"}>
                        {f.stops === 0 ? "Direto" : `${f.stops} parada(s)`}
                      </Badge>
                      <div className="mt-1 flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        {formatDuration(f.duration_minutes)}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-col items-start gap-1">
                        <Badge
                          variant={
                            (f.smart_score || 0) >= 85
                              ? "emerald"
                              : (f.smart_score || 0) >= 65
                              ? "default"
                              : "secondary"
                          }
                          className="font-mono"
                        >
                          {f.smart_score || "--"} pts
                        </Badge>
                        {f.is_best_value && (
                          <span className="inline-flex items-center gap-0.5 text-[10px] font-bold text-emerald-400">
                            <Zap className="h-2.5 w-2.5" /> Melhor Escolha
                          </span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div
                        className={cn(
                          "font-mono text-base font-black tabular-nums",
                          f.is_cheapest || idx === 0 ? "text-emerald-400" : "text-foreground"
                        )}
                      >
                        {formatBRL(shownPrice, true)}
                      </div>
                      {f.deal_type && (
                        <span className="text-[10px] font-semibold text-amber-400">{f.deal_type}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end">
                        <FlightProviderLinks flight={f} compact />
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </Card>
    </div>
  );
}
