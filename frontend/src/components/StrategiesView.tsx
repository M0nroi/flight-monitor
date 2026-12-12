import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  GitBranch,
  Layers,
  Loader2,
  MapPin,
  Radar,
  RefreshCw,
  Route,
  Sparkles,
  Square,
  TrainFront,
  TrendingDown,
  Zap,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip as RechartsTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { FlightProviderLinks } from "@/components/FlightProviderLinks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { getAirportMeta } from "@/lib/airports";
import type {
  AppConfig,
  OriginFilter,
  SmartStrategiesResponse,
  SmartStrategiesStatus,
  SmartStrategyItem,
} from "@/lib/types";
import { cn, formatBRL, formatCurrency, formatDateBR, formatDuration } from "@/lib/utils";

interface StrategiesViewProps {
  config: AppConfig | null;
  data: SmartStrategiesResponse | null;
  status: SmartStrategiesStatus | null;
  loading: boolean;
  originFilter: OriginFilter;
  onScanStrategies: (opts: {
    origin?: string;
    destinations?: string[];
    max_jumps: number;
    transfer_buffer_days: number;
    preferred_hubs: string[];
    fetch_live: boolean;
    save_preferences?: boolean;
  }) => Promise<void> | void;
  onStopStrategies: () => Promise<void> | void;
  onSelectCity: (cityCode: string) => void;
}

export function StrategiesView({
  config,
  data,
  status,
  loading,
  originFilter,
  onScanStrategies,
  onStopStrategies,
  onSelectCity,
}: StrategiesViewProps) {
  const srCfg = config?.search?.smart_routing;
  const configuredDestinations = config?.search?.destinations || [];

  const [maxJumps, setMaxJumps] = useState<number>(srCfg?.max_jumps ?? 1);
  const [bufferDays, setBufferDays] = useState<number>(srCfg?.transfer_buffer_days ?? 1);
  const [preferredHubsText, setPreferredHubsText] = useState<string>(
    (srCfg?.preferred_hubs || []).join(", ")
  );
  const [selectedDest, setSelectedDest] = useState<string>("ALL");
  const [selectedMonth, setSelectedMonth] = useState<string>("ALL");
  const [jumpsFilter, setJumpsFilter] = useState<number | "ALL">("ALL");
  const [onlyCheaper, setOnlyCheaper] = useState<boolean>(false);
  const [perPerson, setPerPerson] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);

  useEffect(() => {
    if (srCfg) {
      setMaxJumps(srCfg.max_jumps ?? 1);
      setBufferDays(srCfg.transfer_buffer_days ?? 1);
      setPreferredHubsText((srCfg.preferred_hubs || []).join(", "));
    }
  }, [srCfg?.max_jumps, srCfg?.transfer_buffer_days, srCfg?.preferred_hubs?.join(",")]);

  const parsedPreferredHubs = useMemo(() => {
    return preferredHubsText
      .split(/[,;\s]+/)
      .map((s) => s.trim().toUpperCase())
      .filter((s) => /^[A-Z]{3}$/.test(s));
  }, [preferredHubsText]);

  const strategies = data?.strategies || [];

  const availableMonths = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of strategies) {
      if (s.year_month && !map.has(s.year_month)) {
        map.set(s.year_month, s.month_name || s.year_month);
      }
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [strategies]);

  const destSavingsBadge = useMemo(() => {
    const map = new Map<string, { bestSavings: number; count: number }>();
    for (const s of strategies) {
      if (!s.is_cheaper_than_direct) continue;
      const sav = s.net_savings_brl ?? s.net_savings ?? 0;
      const cur = map.get(s.destination);
      if (!cur || sav > cur.bestSavings) {
        map.set(s.destination, { bestSavings: sav, count: (cur?.count || 0) + 1 });
      } else {
        cur.count += 1;
      }
    }
    return map;
  }, [strategies]);

  const filteredStrategies = useMemo(() => {
    return strategies.filter((s) => {
      if (selectedDest !== "ALL" && s.destination !== selectedDest) return false;
      if (selectedMonth !== "ALL" && s.year_month !== selectedMonth) return false;
      if (jumpsFilter !== "ALL" && (s.jumps || 1) !== jumpsFilter) return false;
      if (onlyCheaper && !s.is_cheaper_than_direct) return false;
      return true;
    });
  }, [strategies, selectedDest, selectedMonth, jumpsFilter, onlyCheaper]);

  // Gráfico comparativo mensal (Direto vs Via Jump) respeitando filtro de destino
  const chartData = useMemo(() => {
    const byYm = new Map<
      string,
      { year_month: string; month: string; direto: number | null; jump: number; savings: number; path: string }
    >();
    const source = selectedDest === "ALL" ? strategies : strategies.filter((s) => s.destination === selectedDest);

    for (const s of source) {
      const ym = s.year_month;
      if (!ym) continue;
      const cur = byYm.get(ym);
      const jumpVal = s.total_price_brl || s.total_price;
      const dirVal = s.baseline_price_brl ?? s.baseline_price ?? null;
      const sav = s.net_savings_brl ?? s.net_savings ?? 0;
      if (!cur || sav > cur.savings || (sav === cur.savings && jumpVal < cur.jump)) {
        byYm.set(ym, {
          year_month: ym,
          month: (s.month_name || ym).slice(0, 3) + "/" + ym.slice(2, 4),
          direto: dirVal,
          jump: jumpVal,
          savings: sav,
          path: s.path_label,
        });
      }
    }
    return Array.from(byYm.values()).sort((a, b) => a.year_month.localeCompare(b.year_month));
  }, [strategies, selectedDest]);

  const isRunning = Boolean(status?.is_running);
  const progressPct = Math.round((status?.progress || 0) * 100);

  const triggerRun = async (fetchLive: boolean, savePrefs = true) => {
    if (submitting || isRunning) return;
    setSubmitting(true);
    try {
      await onScanStrategies({
        origin: originFilter,
        destinations: selectedDest !== "ALL" ? [selectedDest] : undefined,
        max_jumps: maxJumps,
        transfer_buffer_days: bufferDays,
        preferred_hubs: parsedPreferredHubs,
        fetch_live: fetchLive,
        save_preferences: savePrefs,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const formatShownValue = (val: number | null | undefined, item: SmartStrategyItem) => {
    if (val === null || val === undefined) return "--";
    const pax = Math.max(1, (item.adults || 1) + (item.children || 0));
    const eff = perPerson ? Math.round((val / pax) * 100) / 100 : val;
    return formatCurrency(eff, item.currency || "BRL");
  };

  const summary = data?.summary;

  return (
    <div className="space-y-6">
      {/* 1. Painel de Controle de Estratégias & Jumps Multi-Salto */}
      <Card className="border-emerald-500/35 bg-gradient-to-br from-emerald-950/25 via-card to-indigo-950/25 shadow-xl">
        <CardHeader className="border-b border-border/60 pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <GitBranch className="h-4.5 w-4.5 text-emerald-400" />
                Estratégias Inteligentes, Meios & Jumps (18 Meses)
                <Badge variant="emerald" className="text-[10px]">
                  Padrão: 1 Salto · Até 3 Saltos
                </Badge>
              </CardTitle>
              <CardDescription className="mt-1 text-xs">
                Compara seus {configuredDestinations.length} destinos diretos configurados ao longo dos próximos 18 meses
                contra rotas quebradas por hubs (ex.: <strong>GRU ➔ MAD + MAD ➔ OPO</strong>) e cadeias multi-salto com poda inteligente.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {isRunning ? (
                <Button variant="destructive" size="sm" onClick={onStopStrategies} className="gap-1.5 font-bold">
                  <Square className="h-3.5 w-3.5 fill-current" />
                  Parar ({progressPct}%)
                </Button>
              ) : (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={submitting}
                    onClick={() => triggerRun(false, true)}
                    className="gap-1.5 text-xs font-semibold"
                  >
                    <RefreshCw className={cn("h-3.5 w-3.5", submitting && "animate-spin")} />
                    Analisar Banco 18M
                  </Button>
                  <Button
                    size="sm"
                    disabled={submitting}
                    onClick={() => triggerRun(true, true)}
                    className="gap-1.5 bg-emerald-600 text-xs font-bold text-white shadow-lg shadow-emerald-950/40 hover:bg-emerald-500"
                  >
                    {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Radar className="h-3.5 w-3.5" />}
                    {selectedDest !== "ALL"
                      ? `Garimpar Jumps 18M (${selectedDest})`
                      : "Garimpar Jumps 18M (Ao Vivo)"}
                  </Button>
                </>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pt-4">
          {/* Controles de Saltos, Margem e Hubs Preferidos */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Máximo de Saltos */}
            <div className="rounded-xl border border-border/70 bg-background/50 p-3 lg:col-span-4">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Máximo de Saltos (Jumps)
                </span>
                <span className="text-[10px] text-emerald-400">
                  {maxJumps === 1 ? "2 bilhetes (Padrão)" : `Até ${maxJumps + 1} bilhetes`}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { val: 1, label: "1 Salto", sub: "Padrão" },
                  { val: 2, label: "Até 2 Saltos", sub: "Cadeia" },
                  { val: 3, label: "Até 3 Saltos", sub: "Extremo" },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => setMaxJumps(opt.val)}
                    className={cn(
                      "rounded-lg border px-2 py-1.5 text-center transition-all",
                      maxJumps === opt.val
                        ? "border-emerald-500/70 bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/40"
                        : "border-border/70 bg-secondary/40 text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <div className="text-xs font-bold">{opt.label}</div>
                    <div className="text-[10px] opacity-80">{opt.sub}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Margem entre Bilhetes */}
            <div className="rounded-xl border border-border/70 bg-background/50 p-3 lg:col-span-4">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Margem Self-Transfer
                </span>
                <span className="text-[10px] text-muted-foreground">Proteção entre voos</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { val: 0, label: "0 dia", sub: "Mesmo dia" },
                  { val: 1, label: "1 dia", sub: "24h seguro" },
                  { val: 2, label: "2 dias", sub: "Stopover" },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => setBufferDays(opt.val)}
                    className={cn(
                      "rounded-lg border px-2 py-1.5 text-center transition-all",
                      bufferDays === opt.val
                        ? "border-primary/70 bg-primary/20 text-indigo-200 ring-1 ring-primary/40"
                        : "border-border/70 bg-secondary/40 text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <div className="text-xs font-bold">{opt.label}</div>
                    <div className="text-[10px] opacity-80">{opt.sub}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Hubs Preferidos Opcionais */}
            <div className="rounded-xl border border-border/70 bg-background/50 p-3 lg:col-span-4">
              <div className="mb-1.5 flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  Hubs Prioritários (Opcional)
                </span>
                <span className="text-[10px] text-muted-foreground">Vazio = Auto Inteligente</span>
              </div>
              <Input
                value={preferredHubsText}
                onChange={(e) => setPreferredHubsText(e.target.value.toUpperCase())}
                placeholder="Ex: MAD, LIS, BCN, MIA, BOG"
                className="h-9 font-mono text-xs uppercase"
              />
              <p className="mt-1 text-[10px] text-muted-foreground">
                O motor já prioriza automaticamente hubs do corredor geográfico + destinos configurados.
              </p>
            </div>
          </div>

          {/* Barra de Progresso ao Vivo */}
          {isRunning && status && (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/35 px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-semibold text-emerald-200">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                  {status.current_task || "Calculando rotas e saltos..."}
                </span>
                <span className="font-mono text-[11px] font-bold text-emerald-300">
                  {status.completed}/{status.total} ({progressPct}%) · {status.cheaper_count} economias
                </span>
              </div>
              <Progress value={progressPct} className="mt-2 h-2 bg-emerald-950" indicatorClassName="bg-emerald-500" />
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. KPIs de Economia */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card className="border-emerald-500/35 bg-gradient-to-br from-emerald-500/12 to-card">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <TrendingDown className="h-3.5 w-3.5 text-emerald-400" />
              Maior Economia via Jump
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-black text-emerald-400 tabular-nums">
              {summary && summary.best_savings_amount > 0
                ? formatBRL(summary.best_savings_amount, true)
                : "--"}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[11px] text-muted-foreground">
            {summary?.best_path
              ? `${summary.best_path} (-${summary.best_savings_pct}%)`
              : "Rode o Garimpo 18M para cotar trechos internos"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              Mais Baratas que o Direto
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-black text-amber-300 tabular-nums">
              {summary?.cheaper_count ?? 0}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[11px] text-muted-foreground">
            de {summary?.total_strategies ?? 0} estratégias analisadas (até {data?.max_jumps ?? maxJumps} salto(s))
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 text-sky-400" />
              Destinos Otimizados
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-black text-sky-300 tabular-nums">
              {summary?.optimized_destinations_count ?? 0}/{configuredDestinations.length}
            </CardTitle>
          </CardHeader>
          <CardContent className="truncate text-[11px] text-muted-foreground">
            {summary?.optimized_destinations?.length
              ? summary.optimized_destinations.join(", ")
              : "Aguardando coleta de saltos"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5 text-indigo-400" />
              Cobertura 18 Meses
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-black text-indigo-300 tabular-nums">
              {summary?.months_covered ?? 0} meses
            </CardTitle>
          </CardHeader>
          <CardContent className="truncate text-[11px] text-muted-foreground">
            {summary?.best_month ? `Melhor mês: ${summary.best_month}` : "Horizonte 18M pronto"}
          </CardContent>
        </Card>
      </div>

      {/* 3. Gráfico Comparativo 18 Meses: Direto vs Via Jump */}
      {chartData.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Layers className="h-4 w-4 text-emerald-400" />
                  Comparativo 18 Meses: Voo Direto × Melhor Jump{" "}
                  {selectedDest !== "ALL" ? `(${selectedDest})` : "(Todos os Destinos Configurados)"}
                </CardTitle>
                <CardDescription>
                  Compare mês a mês o custo da emissão direta contra o melhor salto encontrado
                </CardDescription>
              </div>
              {status?.last_run && (
                <Badge variant="outline" className="text-[10px]">
                  Última análise: {status.last_run}
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 16, left: 8, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                <XAxis dataKey="month" tick={{ fill: "#94a3b8", fontSize: 11 }} />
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
                <Legend wrapperStyle={{ fontSize: "12px" }} />
                <Bar dataKey="direto" name="Direto no Mês" fill="#6366f1" radius={[4, 4, 0, 0]} />
                <Bar dataKey="jump" name="Via Jump Inteligente" fill="#10b981" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>
      )}

      {/* 4. Filtros de Destinos Configurados, Mês, Saltos & Economia */}
      <Card className="border-border/80 bg-card/75">
        <CardContent className="space-y-3 p-4">
          {/* Pills de Destinos Configurados */}
          <div>
            <div className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Destinos Diretos Configurados ({configuredDestinations.length})
            </div>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedDest("ALL")}
                className={cn(
                  "rounded-lg border px-2.5 py-1 text-xs font-semibold transition",
                  selectedDest === "ALL"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-secondary/50 text-muted-foreground hover:text-foreground"
                )}
              >
                Todos ({strategies.length})
              </button>
              {configuredDestinations.map((d) => {
                const code = d.code.toUpperCase();
                const meta = getAirportMeta(code);
                const savInfo = destSavingsBadge.get(code);
                const active = selectedDest === code;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => setSelectedDest(code)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition",
                      active
                        ? "border-emerald-500 bg-emerald-600 text-white"
                        : savInfo
                        ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20"
                        : "border-border bg-secondary/40 text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <span>{meta.flag}</span>
                    <span className="font-mono">{code}</span>
                    <span className="hidden sm:inline">{d.name.split(",")[0]}</span>
                    {savInfo && (
                      <span className="rounded bg-black/25 px-1 font-mono text-[10px]">
                        -{formatBRL(savInfo.bestSavings)}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Filtros de Mês, Quantidade de Saltos e Toggles */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 pt-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedMonth}
                onChange={(e) => setSelectedMonth(e.target.value)}
                className="h-8 rounded-lg border border-input bg-secondary/60 px-2.5 text-xs font-medium text-foreground"
              >
                <option value="ALL">Todos os meses ({availableMonths.length})</option>
                {availableMonths.map(([ym, label]) => (
                  <option key={ym} value={ym}>
                    {label}
                  </option>
                ))}
              </select>

              <div className="inline-flex rounded-lg border border-border bg-secondary/50 p-0.5 text-xs">
                {(["ALL", 1, 2, 3] as const).map((j) => (
                  <button
                    key={String(j)}
                    type="button"
                    onClick={() => setJumpsFilter(j)}
                    className={cn(
                      "rounded-md px-2 py-1 text-[11px] font-semibold transition",
                      jumpsFilter === j
                        ? "bg-primary text-primary-foreground"
                        : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {j === "ALL" ? "Todos saltos" : `${j} salto${j > 1 ? "s" : ""}`}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs">
              <label className="flex cursor-pointer items-center gap-2">
                <Switch checked={onlyCheaper} onCheckedChange={setOnlyCheaper} />
                <span className="font-medium text-emerald-300">Apenas mais baratos que direto</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <Switch checked={perPerson} onCheckedChange={setPerPerson} />
                <span className="text-muted-foreground">Por pessoa</span>
              </label>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 5. Lista de Estratégias & Jumps Encontradas */}
      {loading && strategies.length === 0 ? (
        <Card className="p-12 text-center text-sm text-muted-foreground">
          Analisando estratégias inteligentes nos próximos 18 meses...
        </Card>
      ) : filteredStrategies.length === 0 ? (
        <Card className="border-dashed p-10 text-center">
          <GitBranch className="mx-auto mb-3 h-10 w-10 text-muted-foreground/60" />
          <h3 className="text-base font-bold text-foreground">
            Nenhuma estratégia encontrada com estes filtros ainda
          </h3>
          <p className="mx-auto mt-1 max-w-lg text-xs text-muted-foreground">
            As pernas tronco (ex.: GRU ➔ MAD, GRU ➔ LIS) já existem no seu banco de 18 meses, mas as pernas internas
            (ex.: MAD ➔ OPO, LIS ➔ FCO) precisam ser consultadas ao vivo pelo menos uma vez. Clique abaixo para
            garimpar automaticamente!
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button
              onClick={() => triggerRun(true, true)}
              disabled={isRunning || submitting}
              className="gap-1.5 bg-emerald-600 font-bold text-white hover:bg-emerald-500"
            >
              <Radar className="h-4 w-4" />
              Garimpar Jumps 18M (Ao Vivo)
            </Button>
            {onlyCheaper && (
              <Button variant="outline" onClick={() => setOnlyCheaper(false)}>
                Mostrar também quase-empates
              </Button>
            )}
          </div>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <span className="font-bold text-foreground">
              {filteredStrategies.length} estratégia(s) ranqueada(s) por maior economia real
            </span>
            <span>
              {perPerson ? "Exibindo valor estimado por passageiro" : "Exibindo valor total do grupo configurado"}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4">
            {filteredStrategies.slice(0, 60).map((strat, idx) => {
              const legs = strat.legs && strat.legs.length > 0 ? strat.legs : [strat.leg1, strat.leg2].filter(Boolean);
              const nodes = strat.path_nodes && strat.path_nodes.length > 0
                ? strat.path_nodes
                : [strat.origin, ...(strat.hubs || [strat.hub]).filter(Boolean), strat.destination];

              return (
                <Card
                  key={`${strat.id}-${idx}`}
                  className={cn(
                    "overflow-hidden border transition-all",
                    strat.is_cheaper_than_direct
                      ? "border-emerald-500/50 bg-gradient-to-r from-emerald-950/20 via-card to-card"
                      : "border-border/80 bg-card/85"
                  )}
                >
                  <CardHeader className="border-b border-border/60 pb-3">
                    <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
                      <div className="space-y-1.5">
                        {/* Caminho visual com N saltos */}
                        <div className="flex flex-wrap items-center gap-1.5 text-sm font-extrabold">
                          {nodes.map((node, nIdx) => {
                            const meta = getAirportMeta(node);
                            const isOrigin = nIdx === 0;
                            const isDest = nIdx === nodes.length - 1;
                            const isHub = !isOrigin && !isDest;
                            return (
                              <span key={`${node}-${nIdx}`} className="inline-flex items-center gap-1.5">
                                {nIdx > 0 && <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />}
                                <Badge
                                  variant={isHub ? "sky" : isDest ? "emerald" : "secondary"}
                                  className="gap-1 px-2 py-0.5 font-mono text-xs font-bold"
                                >
                                  <span>{meta.flag}</span>
                                  <span>{node}</span>
                                  <span className="hidden font-sans text-[10px] font-normal opacity-85 sm:inline">
                                    {meta.city}
                                  </span>
                                </Badge>
                              </span>
                            );
                          })}
                        </div>

                        {/* Metadados da Estratégia */}
                        <div className="flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
                          <Badge variant="outline" className="text-[10px] font-semibold">
                            {strat.strategy_label || `${strat.jumps} Salto(s)`}
                          </Badge>
                          <Badge variant="secondary" className="text-[10px]">
                            <Calendar className="mr-1 h-3 w-3 text-indigo-400" />
                            {strat.month_name}
                          </Badge>
                          <span>
                            Ida {formatDateBR(strat.departure_date)}
                            {strat.return_date ? ` · Volta ${formatDateBR(strat.return_date)}` : " (Só ida)"}
                          </span>
                          <span>·</span>
                          <span>{strat.tickets_count || legs.length} bilhetes separados</span>
                          <span>·</span>
                          <span>Margem {strat.transfer_buffer_days}d</span>
                          {strat.total_duration_minutes ? (
                            <>
                              <span>·</span>
                              <span className="inline-flex items-center gap-0.5">
                                <Clock className="h-3 w-3" />
                                {formatDuration(strat.total_duration_minutes)} voo
                              </span>
                            </>
                          ) : null}
                          {strat.smart_score && (
                            <Badge variant="outline" className="font-mono text-[10px]">
                              <Zap className="mr-0.5 h-2.5 w-2.5 text-amber-400" />
                              Score {strat.smart_score}
                            </Badge>
                          )}
                        </div>
                      </div>

                      {/* Bloco de Comparação de Preços (Jump vs Direto) */}
                      <div className="flex flex-wrap items-center gap-3 lg:justify-end">
                        <div className="text-left lg:text-right">
                          <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                            {strat.is_cheaper_than_direct ? (
                              <Badge variant="emerald" className="text-xs font-bold">
                                Economiza {formatShownValue(strat.net_savings, strat)} (-{strat.savings_pct}%)
                              </Badge>
                            ) : strat.baseline_price ? (
                              <Badge variant="secondary" className="text-[11px]">
                                +{formatShownValue(Math.abs(strat.net_savings), strat)} vs direto
                              </Badge>
                            ) : null}
                            <span className="font-mono text-xl font-black text-emerald-300 tabular-nums">
                              {formatShownValue(strat.total_price, strat)}
                            </span>
                          </div>
                          <div className="mt-0.5 text-[11px] text-muted-foreground">
                            {strat.baseline_price ? (
                              <>
                                Direto no mês:{" "}
                                <span className="font-mono line-through opacity-80">
                                  {formatShownValue(strat.baseline_price, strat)}
                                </span>
                                {strat.baseline_flight?.airlines ? ` (${strat.baseline_flight.airlines})` : ""}
                              </>
                            ) : (
                              "Sem referência direta no mês"
                            )}
                          </div>
                        </div>

                        <Button
                          variant="outline"
                          size="xs"
                          onClick={() => onSelectCity(strat.destination)}
                          title={`Abrir detalhe completo de ${strat.destination}`}
                        >
                          Ver {strat.destination}
                        </Button>
                      </div>
                    </div>
                  </CardHeader>

                  {/* Pernas / Bilhetes Individuais */}
                  <CardContent className="space-y-3 pt-3.5">
                    <div
                      className={cn(
                        "grid grid-cols-1 gap-3",
                        legs.length === 2 ? "md:grid-cols-2" : legs.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2 xl:grid-cols-4"
                      )}
                    >
                      {legs.map((leg, lIdx) => {
                        if (!leg) return null;
                        const oMeta = getAirportMeta(leg.origin);
                        const dMeta = getAirportMeta(leg.destination);
                        const legPax = Math.max(1, (leg.adults || 1) + (leg.children || 0));
                        const legPrice = perPerson ? Math.round((leg.price / legPax) * 100) / 100 : leg.price;
                        return (
                          <div
                            key={`${leg.origin}-${leg.destination}-${lIdx}`}
                            className="flex flex-col justify-between gap-2.5 rounded-xl border border-border/75 bg-secondary/25 p-3"
                          >
                            <div>
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-xs font-bold text-foreground">
                                  Bilhete {lIdx + 1}: {oMeta.flag} {leg.origin} ⇄ {dMeta.flag} {leg.destination}
                                </span>
                                <span className="font-mono text-sm font-extrabold text-emerald-300 tabular-nums">
                                  {formatCurrency(legPrice, leg.currency || strat.currency || "BRL")}
                                </span>
                              </div>
                              <div className="mt-1 text-[11px] text-muted-foreground">
                                {formatDateBR(leg.departure_date)}
                                {leg.return_date ? ` ➔ ${formatDateBR(leg.return_date)}` : " (Só ida)"}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                <Badge variant={leg.provider === "Kiwi" ? "emerald" : "default"} className="text-[10px]">
                                  {leg.provider}
                                </Badge>
                                <span className="truncate font-medium text-foreground/90">{leg.airlines}</span>
                                <span>·</span>
                                <span>{leg.stops === 0 ? "Direto" : `${leg.stops} parada(s)`}</span>
                                {leg.duration_minutes > 0 && (
                                  <>
                                    <span>·</span>
                                    <span>{formatDuration(leg.duration_minutes)}</span>
                                  </>
                                )}
                              </div>
                            </div>
                            <FlightProviderLinks flight={leg} compact showWhatsApp={false} />
                          </div>
                        );
                      })}
                    </div>

                    {/* Dicas Complementares de Meio Terrestre + Links Multi-City */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {(strat.ground_tips || []).map((tip, tIdx) => (
                          <div
                            key={tIdx}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-[11px] text-sky-200"
                          >
                            <TrainFront className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                            <span>
                              <strong>Meio Alternativo ({tip.from} ⇄ {tip.to}):</strong> {tip.mode} ({tip.duration_hint} · ~{formatBRL(tip.est_cost_brl)})
                            </span>
                          </div>
                        ))}
                        {(!strat.ground_tips || strat.ground_tips.length === 0) && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                            Bilhetes auditados com passageiros e bagagens sincronizados
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {strat.google_multicity_link && (
                          <a
                            href={strat.google_multicity_link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 transition hover:bg-indigo-500/25"
                          >
                            <Route className="h-3 w-3" />
                            Google Multi-City
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        )}
                        {strat.kayak_multicity_link && (
                          <a
                            href={strat.kayak_multicity_link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/25"
                          >
                            Kayak Multi-City
                            <ExternalLink className="h-2.5 w-2.5" />
                          </a>
                        )}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
