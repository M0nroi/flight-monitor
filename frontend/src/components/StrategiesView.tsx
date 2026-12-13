import { useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Compass,
  ExternalLink,
  GitBranch,
  Layers,
  Loader2,
  MapPin,
  Plane,
  Radar,
  RefreshCw,
  Route,
  SlidersHorizontal,
  Sparkles,
  Square,
  TrainFront,
  TrendingDown,
  X,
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
import { AirportCombobox, type ComboboxOption } from "@/components/AirportCombobox";
import { FlightProviderLinks } from "@/components/FlightProviderLinks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { getAirportMeta, GLOBAL_AIRPORTS } from "@/lib/airports";
import type {
  AppConfig,
  Full18mGridCell,
  OriginFilter,
  OverviewMap,
  SmartStrategiesResponse,
  SmartStrategiesStatus,
  SmartStrategyItem,
} from "@/lib/types";
import { cn, formatBRL, formatCurrency, formatDateBR, formatDuration } from "@/lib/utils";

const QUICK_ORIGINS = ["GRU", "VCP", "GIG", "BSB", "CNF", "REC", "POA"];

const REGION_PRESETS: { label: string; codes: string[] }[] = [
  { label: "Portugal", codes: ["LIS", "OPO", "FAO"] },
  { label: "Espanha", codes: ["MAD", "BCN", "SVQ"] },
  { label: "Itália", codes: ["FCO", "MXP"] },
  { label: "Europa", codes: ["LIS", "OPO", "MAD", "BCN", "FCO", "MXP", "CDG", "LHR"] },
  { label: "EUA", codes: ["MIA", "MCO", "JFK"] },
  { label: "América do Sul", codes: ["EZE", "SCL", "MVD", "LIM"] },
];

export interface StrategyScanPayload {
  origin?: string;
  origins?: string[];
  destinations?: string[];
  max_jumps: number;
  transfer_buffer_days: number;
  preferred_hubs: string[];
  months_ahead: number;
  target_year_month?: string;
  trip_type?: string;
  min_stay_days?: number;
  max_stay_days?: number;
  adults?: number;
  children?: number;
  carry_on_bags?: number;
  checked_bags?: number;
  seat_type?: string;
  fetch_live: boolean;
  save_preferences?: boolean;
}

interface StrategiesViewProps {
  config: AppConfig | null;
  overview: OverviewMap;
  data: SmartStrategiesResponse | null;
  status: SmartStrategiesStatus | null;
  loading: boolean;
  originFilter: OriginFilter;
  onScanStrategies: (opts: StrategyScanPayload) => Promise<void> | void;
  onStopStrategies: () => Promise<void> | void;
  onSelectCity: (cityCode: string) => void;
  onFilterDestinationChange?: (destCode: string) => void;
}

export function StrategiesView({
  config,
  overview,
  data,
  status,
  loading,
  originFilter,
  onScanStrategies,
  onStopStrategies,
  onSelectCity,
  onFilterDestinationChange,
}: StrategiesViewProps) {
  const s = config?.search;
  const srCfg = s?.smart_routing;
  const configuredDestinations = s?.destinations || [];

  const [selectedOrigins, setSelectedOrigins] = useState<string[]>(["GRU"]);
  const [selectedDestinations, setSelectedDestinations] = useState<string[]>([]);
  const [maxJumps, setMaxJumps] = useState<number>(srCfg?.max_jumps ?? 1);
  const [monthsAhead, setMonthsAhead] = useState<number>(18);
  const [bufferDays, setBufferDays] = useState<number>(srCfg?.transfer_buffer_days ?? 1);
  const [preferredHubsText, setPreferredHubsText] = useState<string>((srCfg?.preferred_hubs || []).join(", "));

  // Detalhes personalizáveis individuais
  const [showCustomDetails, setShowCustomDetails] = useState<boolean>(false);
  const [tripType, setTripType] = useState<string>("round-trip");
  const [minStay, setMinStay] = useState<number>(7);
  const [maxStay, setMaxStay] = useState<number>(12);
  const [adults, setAdults] = useState<number>(2);
  const [children, setChildren] = useState<number>(0);
  const [carryOn, setCarryOn] = useState<number>(2);
  const [checkedBags, setCheckedBags] = useState<number>(2);
  const [seatType, setSeatType] = useState<string>("economy");

  // Filtros de visualização
  const [viewDestFilter, setViewDestFilter] = useState<string>("ALL");
  const [selectedMonth, setSelectedMonth] = useState<string>("ALL");
  const [jumpsFilter, setJumpsFilter] = useState<number | "ALL">("ALL");
  const [onlyCheaper, setOnlyCheaper] = useState<boolean>(false);
  const [perPerson, setPerPerson] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [hydrated, setHydrated] = useState<boolean>(false);

  useEffect(() => {
    if (!s || hydrated) return;
    const origs = s.origins && s.origins.length > 0 ? s.origins : [s.origin || "GRU"];
    setSelectedOrigins(origs.map((o) => o.toUpperCase()));
    setSelectedDestinations((s.destinations || []).map((d) => d.code.toUpperCase()));
    setMaxJumps(s.smart_routing?.max_jumps ?? 1);
    setBufferDays(s.smart_routing?.transfer_buffer_days ?? 1);
    setPreferredHubsText((s.smart_routing?.preferred_hubs || []).join(", "));
    setTripType(s.default_trip_type || "round-trip");
    setMinStay(s.default_min_stay_days || 7);
    setMaxStay(s.default_max_stay_days || 12);
    setAdults(s.adults ?? 2);
    setChildren(s.children ?? 0);
    setCarryOn(s.carry_on_bags ?? 2);
    setCheckedBags(s.checked_bags ?? 2);
    setSeatType(s.seat_type || "economy");
    setHydrated(true);
  }, [s, hydrated]);

  const airportOptions = useMemo<ComboboxOption[]>(() => {
    const monitoredSet = new Set(configuredDestinations.map((d) => d.code.toUpperCase()));
    return GLOBAL_AIRPORTS.map((ap) => {
      const ov = overview[ap.code];
      return {
        value: ap.code,
        codeBadge: ap.code,
        label: `${ap.city} (${ap.code})`,
        subtitle: `${ap.name} · ${ap.country}`,
        keywords: `${ap.code} ${ap.city} ${ap.country} ${ap.region}`,
        group: monitoredSet.has(ap.code) ? "monitored" : "catalog",
        priceBadge: ov?.min_price ? formatBRL(ov.min_price) : undefined,
        flag: ap.flag,
      };
    });
  }, [configuredDestinations, overview]);

  const parsedPreferredHubs = useMemo(
    () =>
      preferredHubsText
        .split(/[,;\s]+/)
        .map((x) => x.trim().toUpperCase())
        .filter((x) => /^[A-Z]{3}$/.test(x)),
    [preferredHubsText]
  );

  const toggleOrigin = (code: string) => {
    const up = code.toUpperCase();
    setSelectedOrigins((prev) => {
      if (prev.includes(up)) return prev.length > 1 ? prev.filter((x) => x !== up) : prev;
      return [...prev, up];
    });
  };

  const addOrigin = (code: string) => {
    const up = code.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(up)) return;
    setSelectedOrigins((prev) => (prev.includes(up) ? prev : [...prev, up]));
  };

  const addDestination = (code: string) => {
    const up = code.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(up)) return;
    setSelectedDestinations((prev) => (prev.includes(up) ? prev : [...prev, up]));
  };

  const removeDestination = (code: string) => {
    const up = code.toUpperCase();
    setSelectedDestinations((prev) => (prev.length > 1 ? prev.filter((x) => x !== up) : prev));
  };

  const strategies = data?.strategies || [];
  const full18mGrid: Full18mGridCell[] = data?.full_18m_grid || [];

  const destSavingsBadge = useMemo(() => {
    const map = new Map<string, { bestSavings: number; count: number }>();
    for (const st of strategies) {
      if (!st.is_cheaper_than_direct) continue;
      const sav = st.net_savings_brl ?? st.net_savings ?? 0;
      const cur = map.get(st.destination);
      if (!cur || sav > cur.bestSavings) {
        map.set(st.destination, { bestSavings: sav, count: (cur?.count || 0) + 1 });
      } else {
        cur.count += 1;
      }
    }
    return map;
  }, [strategies]);

  const filteredStrategies = useMemo(() => {
    return strategies.filter((st) => {
      if (viewDestFilter !== "ALL" && st.destination !== viewDestFilter) return false;
      if (selectedMonth !== "ALL" && st.year_month !== selectedMonth) return false;
      if (jumpsFilter !== "ALL" && (st.jumps || 1) !== jumpsFilter) return false;
      if (onlyCheaper && !st.is_cheaper_than_direct) return false;
      return true;
    });
  }, [strategies, viewDestFilter, selectedMonth, jumpsFilter, onlyCheaper]);

  // Gráfico Normal × Com Jump usando a grade completa
  const chartData = useMemo(() => {
    return full18mGrid
      .filter((c) => c.direct_price !== null || c.jump_price !== null)
      .map((c) => ({
        year_month: c.year_month,
        month: `${c.month_name.slice(0, 3)}/${c.year_month.slice(2, 4)}`,
        normal: c.direct_price,
        jump: c.jump_price,
      }));
  }, [full18mGrid]);

  const isRunning = Boolean(status?.is_running);
  const progressPct = Math.round((status?.progress || 0) * 100);

  const triggerRun = async (fetchLive: boolean, savePrefs = true) => {
    if (submitting || isRunning) return;
    setSubmitting(true);
    try {
      const targetDests =
        viewDestFilter !== "ALL"
          ? [viewDestFilter]
          : selectedDestinations.length > 0
          ? selectedDestinations
          : undefined;
      await onScanStrategies({
        origin: selectedOrigins.length === 1 ? selectedOrigins[0] : originFilter,
        origins: selectedOrigins,
        destinations: targetDests,
        max_jumps: maxJumps,
        transfer_buffer_days: bufferDays,
        preferred_hubs: parsedPreferredHubs,
        months_ahead: monthsAhead,
        trip_type: tripType,
        min_stay_days: minStay,
        max_stay_days: maxStay,
        adults,
        children,
        carry_on_bags: carryOn,
        checked_bags: checkedBags,
        seat_type: seatType,
        fetch_live: fetchLive,
        save_preferences: savePrefs,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleSelectViewDest = (code: string) => {
    setViewDestFilter(code);
    setSelectedMonth("ALL");
    if (onFilterDestinationChange) {
      onFilterDestinationChange(code);
    }
  };

  const formatShownValue = (val: number | null | undefined, item: SmartStrategyItem) => {
    if (val === null || val === undefined) return "--";
    const pax = Math.max(1, (item.adults || adults || 1) + (item.children || children || 0));
    const eff = perPerson ? Math.round((val / pax) * 100) / 100 : val;
    return formatCurrency(eff, item.currency || "BRL");
  };

  const summary = data?.summary;
  const originChoices = useMemo(
    () => Array.from(new Set([...QUICK_ORIGINS, ...selectedOrigins])),
    [selectedOrigins]
  );

  return (
    <div className="space-y-6">
      {/* 1. CONSTRUTOR DINÂMICO DE ESTRATÉGIAS & JUMPS */}
      <Card className="border-emerald-500/35 bg-gradient-to-br from-emerald-950/20 via-card to-indigo-950/20 shadow-xl">
        <CardHeader className="border-b border-border/60 pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                <GitBranch className="h-4.5 w-4.5 text-emerald-400" />
                Estratégias Inteligentes, Meios & Jumps ({monthsAhead} Meses)
                <Badge variant="emerald" className="text-[10px]">
                  Normal × Com Jump
                </Badge>
              </CardTitle>
              <CardDescription className="mt-1 text-xs">
                Compare claramente <strong>quanto pagaria no voo normal</strong> contra{" "}
                <strong>quanto fica com 1 a 3 saltos inteligentes</strong> (ex.: GRU ➔ MAD ➔ OPO) nos próximos 18 meses.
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
                    Cruzar Banco
                  </Button>
                  <Button
                    size="sm"
                    disabled={submitting}
                    onClick={() => triggerRun(true, true)}
                    className="gap-1.5 bg-emerald-600 text-xs font-bold text-white shadow-lg shadow-emerald-950/40 hover:bg-emerald-500"
                  >
                    {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Radar className="h-3.5 w-3.5" />}
                    Garimpar {monthsAhead}M (Ao Vivo)
                  </Button>
                </>
              )}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pt-4">
          {/* Select Dinâmico de Origens e Destinos */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Origens */}
            <div className="space-y-2.5 rounded-xl border border-border/75 bg-background/45 p-3.5">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  <Plane className="h-3.5 w-3.5 text-sky-400" />
                  Origens ({selectedOrigins.length})
                </span>
                <span className="text-[10px] text-muted-foreground">Clique p/ ativar ou busque qualquer IATA</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {originChoices.map((code) => {
                  const active = selectedOrigins.includes(code);
                  const meta = getAirportMeta(code);
                  return (
                    <button
                      key={code}
                      type="button"
                      onClick={() => toggleOrigin(code)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-semibold transition",
                        active
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border bg-secondary/50 text-muted-foreground hover:text-foreground"
                      )}
                    >
                      <span>{meta.flag}</span>
                      <span className="font-mono">{code}</span>
                    </button>
                  );
                })}
              </div>
              <AirportCombobox
                label="Adicionar qualquer origem"
                value={selectedOrigins[selectedOrigins.length - 1] || "GRU"}
                options={airportOptions}
                placeholder="Buscar cidade ou IATA de saída (ex: GIG, FOR, BSB)..."
                onSelect={(code) => addOrigin(code)}
                compact
              />
            </div>

            {/* Destinos Dinâmicos */}
            <div className="space-y-2.5 rounded-xl border border-border/75 bg-background/45 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  <Compass className="h-3.5 w-3.5 text-emerald-400" />
                  Destinos Dinâmicos ({selectedDestinations.length})
                </span>
                <div className="flex flex-wrap gap-1">
                  {configuredDestinations.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setSelectedDestinations(configuredDestinations.map((d) => d.code.toUpperCase()))}
                      className="rounded-md border border-emerald-500/45 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 hover:bg-emerald-500/25"
                    >
                      ★ Monitorados ({configuredDestinations.length})
                    </button>
                  )}
                  {REGION_PRESETS.map((p) => (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => setSelectedDestinations(p.codes)}
                      className="rounded-md border border-border bg-secondary/60 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground hover:text-foreground"
                    >
                      {p.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex max-h-20 flex-wrap gap-1.5 overflow-y-auto pr-1">
                {selectedDestinations.map((code) => {
                  const meta = getAirportMeta(code);
                  return (
                    <Badge
                      key={code}
                      variant="secondary"
                      className="inline-flex items-center gap-1 border border-emerald-500/35 bg-emerald-500/12 px-2 py-0.5 text-xs font-semibold text-emerald-200"
                    >
                      <span>{meta.flag}</span>
                      <span className="font-mono">{code}</span>
                      <span className="text-[10px] opacity-80">{meta.city}</span>
                      {selectedDestinations.length > 1 && (
                        <button
                          type="button"
                          onClick={() => removeDestination(code)}
                          className="ml-0.5 rounded p-0.5 hover:bg-emerald-500/30"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </Badge>
                  );
                })}
              </div>

              <AirportCombobox
                label="Adicionar qualquer destino"
                value={selectedDestinations[0] || "OPO"}
                options={airportOptions}
                placeholder="Buscar cidade, país ou código IATA (ex: OPO, LHR, NRT)..."
                onSelect={(code) => addDestination(code)}
                compact
              />
            </div>
          </div>

          {/* Linha de Estratégia: Saltos, Horizonte 18M, Margem + Personalizar Detalhes */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12">
            {/* Máximo de Saltos */}
            <div className="rounded-xl border border-border/70 bg-background/45 p-3 lg:col-span-4">
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-bold uppercase tracking-wider text-muted-foreground">Saltos (Jumps)</span>
                <span className="text-[10px] text-emerald-400">
                  {maxJumps === 1 ? "Padrão · 2 bilhetes" : `Até ${maxJumps + 1} bilhetes`}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { val: 1, label: "1 Salto", sub: "Padrão" },
                  { val: 2, label: "Até 2", sub: "Cadeia" },
                  { val: 3, label: "Até 3", sub: "Máximo" },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => setMaxJumps(opt.val)}
                    className={cn(
                      "rounded-lg border px-2 py-1.5 text-center transition",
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

            {/* Horizonte em Meses */}
            <div className="rounded-xl border border-border/70 bg-background/45 p-3 lg:col-span-4">
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-bold uppercase tracking-wider text-muted-foreground">Horizonte de Busca</span>
                <span className="text-[10px] text-indigo-300">Grade completa</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {[
                  { val: 6, label: "6 Meses", sub: "Rápido" },
                  { val: 12, label: "12 Meses", sub: "Cias abertas" },
                  { val: 18, label: "18 Meses", sub: "Completo" },
                ].map((opt) => (
                  <button
                    key={opt.val}
                    type="button"
                    onClick={() => setMonthsAhead(opt.val)}
                    className={cn(
                      "rounded-lg border px-2 py-1.5 text-center transition",
                      monthsAhead === opt.val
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

            {/* Margem Self-Transfer */}
            <div className="rounded-xl border border-border/70 bg-background/45 p-3 lg:col-span-4">
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-bold uppercase tracking-wider text-muted-foreground">Folga entre Bilhetes</span>
                <button
                  type="button"
                  onClick={() => setShowCustomDetails((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-indigo-300 hover:underline"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  Detalhes
                  {showCustomDetails ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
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
                      "rounded-lg border px-2 py-1.5 text-center transition",
                      bufferDays === opt.val
                        ? "border-sky-500/70 bg-sky-500/20 text-sky-200 ring-1 ring-sky-500/40"
                        : "border-border/70 bg-secondary/40 text-muted-foreground hover:text-foreground"
                    )}
                  >
                    <div className="text-xs font-bold">{opt.label}</div>
                    <div className="text-[10px] opacity-80">{opt.sub}</div>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Painel Expansível: Detalhes Individuais Personalizáveis */}
          {showCustomDetails && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-indigo-500/35 bg-indigo-950/15 p-3.5 text-xs sm:grid-cols-4 lg:grid-cols-8">
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">Viagem</label>
                <select
                  value={tripType}
                  onChange={(e) => setTripType(e.target.value)}
                  className="h-8 w-full rounded-md border border-input bg-slate-900 px-2 text-xs text-foreground"
                >
                  <option value="round-trip">Ida e Volta</option>
                  <option value="one-way">Só Ida</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">Estadia mín</label>
                <Input
                  type="number"
                  min={1}
                  max={90}
                  value={minStay}
                  onChange={(e) => setMinStay(Math.max(1, Number(e.target.value) || 7))}
                  className="h-8 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">Estadia máx</label>
                <Input
                  type="number"
                  min={1}
                  max={120}
                  value={maxStay}
                  onChange={(e) => setMaxStay(Math.max(minStay, Number(e.target.value) || 12))}
                  className="h-8 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">Adultos</label>
                <Input
                  type="number"
                  min={1}
                  max={9}
                  value={adults}
                  onChange={(e) => setAdults(Math.max(1, Number(e.target.value) || 1))}
                  className="h-8 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">Crianças</label>
                <Input
                  type="number"
                  min={0}
                  max={8}
                  value={children}
                  onChange={(e) => setChildren(Math.max(0, Number(e.target.value) || 0))}
                  className="h-8 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">Malas Mão</label>
                <Input
                  type="number"
                  min={0}
                  max={6}
                  value={carryOn}
                  onChange={(e) => setCarryOn(Math.max(0, Number(e.target.value) || 0))}
                  className="h-8 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">Despachadas</label>
                <Input
                  type="number"
                  min={0}
                  max={6}
                  value={checkedBags}
                  onChange={(e) => setCheckedBags(Math.max(0, Number(e.target.value) || 0))}
                  className="h-8 text-xs"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">Hubs Priorit.</label>
                <Input
                  value={preferredHubsText}
                  onChange={(e) => setPreferredHubsText(e.target.value.toUpperCase())}
                  placeholder="MAD, LIS"
                  className="h-8 font-mono text-xs uppercase"
                />
              </div>
            </div>
          )}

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

      {/* 2. KPIs EXECUTIVOS */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Card className="border-emerald-500/35 bg-gradient-to-br from-emerald-500/12 to-card">
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <TrendingDown className="h-3.5 w-3.5 text-emerald-400" />
              Maior Economia Real
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-black text-emerald-400 tabular-nums">
              {summary && summary.best_savings_amount > 0 ? formatBRL(summary.best_savings_amount, true) : "--"}
            </CardTitle>
          </CardHeader>
          <CardContent className="truncate text-[11px] text-muted-foreground">
            {summary?.best_path ? `${summary.best_path} (-${summary.best_savings_pct}%)` : "Clique em Garimpar Ao Vivo"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              Jumps Mais Baratos
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-black text-amber-300 tabular-nums">
              {summary?.cheaper_count ?? 0}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[11px] text-muted-foreground">
            de {summary?.total_strategies ?? 0} opções · até {data?.max_jumps ?? maxJumps} salto(s)
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <MapPin className="h-3.5 w-3.5 text-sky-400" />
              Destinos com Economia
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-black text-sky-300 tabular-nums">
              {summary?.optimized_destinations_count ?? 0}/{configuredDestinations.length}
            </CardTitle>
          </CardHeader>
          <CardContent className="truncate text-[11px] text-muted-foreground">
            {summary?.optimized_destinations?.length
              ? summary.optimized_destinations.join(", ")
              : "Pronto para análise"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardDescription className="flex items-center gap-1">
              <Calendar className="h-3.5 w-3.5 text-indigo-400" />
              Cobertura dos 18 Meses
            </CardDescription>
            <CardTitle className="font-mono text-2xl font-black text-indigo-300 tabular-nums">
              {summary?.months_covered ?? 0}/18 meses
            </CardTitle>
          </CardHeader>
          <CardContent className="truncate text-[11px] text-muted-foreground">
            {summary?.best_month ? `Melhor mês: ${summary.best_month}` : "Cias publicam até ~12M"}
          </CardContent>
        </Card>
      </div>

      {/* 3. MAPA COMPLETO DOS 18 MESES (NORMAL × COM JUMP) */}
      {full18mGrid.length > 0 && (
        <Card className="border-indigo-500/30 bg-card/85">
          <CardHeader className="border-b border-border/60 pb-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Calendar className="h-4 w-4 text-emerald-400" />
                  Mapa Completo dos 18 Meses: Normal × Com Jump{" "}
                  {viewDestFilter !== "ALL" ? `(${viewDestFilter})` : "(Visão Geral)"}
                </CardTitle>
                <CardDescription className="text-xs">
                  Clique em qualquer mês para filtrar abaixo. Companhias aéreas normalmente abrem tarifas até 11–12 meses à frente; meses 13–18 aparecem como "Aguardando cia" até abrirem venda.
                </CardDescription>
              </div>
              {selectedMonth !== "ALL" && (
                <Button variant="outline" size="xs" onClick={() => setSelectedMonth("ALL")}>
                  Mostrar todos os 18 meses
                </Button>
              )}
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-6">
              {full18mGrid.map((cell) => {
                const isSelected = selectedMonth === cell.year_month;
                const isJumpWin = cell.winner === "jump";
                const isPending = cell.winner === "pending";
                return (
                  <button
                    key={cell.year_month}
                    type="button"
                    onClick={() => setSelectedMonth(isSelected ? "ALL" : cell.year_month)}
                    className={cn(
                      "flex flex-col justify-between rounded-xl border p-2.5 text-left transition-all",
                      isSelected
                        ? "border-amber-400 bg-amber-500/15 ring-2 ring-amber-400/40"
                        : isJumpWin
                        ? "border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/15"
                        : isPending
                        ? "border-border/50 bg-secondary/20 opacity-70 hover:opacity-100"
                        : "border-border/80 bg-secondary/40 hover:border-primary/40"
                    )}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] font-bold text-foreground">
                        {cell.month_name.slice(0, 3)} {cell.year_month.slice(2, 4)}
                      </span>
                      {isJumpWin ? (
                        <span className="rounded bg-emerald-500/25 px-1 py-0.5 font-mono text-[9px] font-bold text-emerald-300">
                          -{cell.jump_savings_pct}%
                        </span>
                      ) : !isPending ? (
                        <span className="rounded bg-indigo-500/20 px-1 py-0.5 text-[9px] font-semibold text-indigo-300">
                          Direto
                        </span>
                      ) : (
                        <span className="text-[9px] text-muted-foreground">Aguard.</span>
                      )}
                    </div>

                    <div className="mt-1.5 space-y-0.5">
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-muted-foreground">Normal:</span>
                        <span
                          className={cn(
                            "font-mono font-semibold tabular-nums",
                            isJumpWin ? "text-muted-foreground line-through" : "text-foreground"
                          )}
                        >
                          {cell.direct_price ? formatBRL(cell.direct_price) : "--"}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="text-muted-foreground">Jump:</span>
                        <span
                          className={cn(
                            "font-mono font-bold tabular-nums",
                            isJumpWin ? "text-emerald-400" : "text-sky-300"
                          )}
                        >
                          {cell.jump_price ? formatBRL(cell.jump_price) : "--"}
                        </span>
                      </div>
                    </div>

                    {cell.jump_path && (
                      <div className="mt-1 truncate font-mono text-[9px] text-emerald-300/90">
                        {cell.jump_path}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>

            {selectedMonth !== "ALL" &&
              (() => {
                const cell = full18mGrid.find((c) => c.year_month === selectedMonth);
                  return cell ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-400/50 bg-amber-500/10 p-3 text-xs">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2 font-bold text-foreground">
                          <Sparkles className="h-3.5 w-3.5 text-amber-400" />
                          <span>Melhor Estratégia para {cell.month_name}:</span>
                          {cell.winner === "jump" && cell.jump_price ? (
                            <Badge variant="emerald" className="text-[10px]">
                              USAR JUMP ({cell.jump_path}) · {formatBRL(cell.jump_price)} (-{cell.jump_savings_pct}%)
                            </Badge>
                          ) : cell.direct_price ? (
                            <Badge variant="sky" className="text-[10px]">
                              Direto: {formatBRL(cell.direct_price)} {cell.jump_price ? `× Jump: ${formatBRL(cell.jump_price)}` : "(Jump ainda não calculado)"}
                            </Badge>
                          ) : (
                            <Badge variant="amber" className="text-[10px]">
                              Sem cálculo salvo ainda para este mês
                            </Badge>
                          )}
                        </div>
                        <p className="text-[11px] text-muted-foreground">
                          Lista abaixo filtrada para <strong>{cell.month_name}</strong>. Você pode recalcular ao vivo apenas este mês em poucos segundos.
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <Button
                          variant="emerald"
                          size="xs"
                          disabled={isRunning}
                          onClick={() =>
                            onScanStrategies({
                              origin: selectedOrigins.length === 1 ? selectedOrigins[0] : "ALL",
                              origins: selectedOrigins,
                              destinations:
                                viewDestFilter !== "ALL"
                                  ? [viewDestFilter]
                                  : selectedDestinations.length > 0
                                  ? selectedDestinations
                                  : undefined,
                              max_jumps: maxJumps,
                              transfer_buffer_days: bufferDays,
                              preferred_hubs: parsedPreferredHubs,
                              months_ahead: monthsAhead,
                              target_year_month: selectedMonth,
                              trip_type: tripType,
                              min_stay_days: minStay,
                              max_stay_days: maxStay,
                              adults,
                              children,
                              carry_on_bags: carryOn,
                              checked_bags: checkedBags,
                              seat_type: seatType,
                              fetch_live: true,
                              save_preferences: false,
                            })
                          }
                        >
                          <Zap className="h-3.5 w-3.5" />
                          Calcular Jump só para {cell.month_name.slice(0, 3)}
                        </Button>
                        <Button variant="outline" size="xs" onClick={() => setSelectedMonth("ALL")}>
                          Ver todos os meses
                        </Button>
                      </div>
                    </div>
                  ) : null;
                })()}

            {chartData.length > 0 && (
              <div className="h-52 w-full rounded-xl border border-border/60 bg-background/40 p-2">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={chartData} margin={{ top: 8, right: 12, left: 4, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.12)" />
                    <XAxis dataKey="month" tick={{ fill: "#94a3b8", fontSize: 11 }} />
                    <YAxis
                      tick={{ fill: "#94a3b8", fontSize: 11 }}
                      tickFormatter={(v) => `R$${(Number(v) / 1000).toFixed(1)}k`}
                    />
                    <RechartsTooltip
                      contentStyle={{
                        backgroundColor: "#0b1220",
                        borderColor: "#334155",
                        borderRadius: "0.75rem",
                        fontSize: "12px",
                      }}
                      formatter={(value: number) => formatBRL(value, true)}
                    />
                    <Legend wrapperStyle={{ fontSize: "12px" }} />
                    <Bar dataKey="normal" name="Voo Normal (Direto)" fill="#6366f1" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="jump" name="Com Estratégia Jump" fill="#10b981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* 4. FILTROS RÁPIDOS DE RESULTADOS */}
      <Card className="border-border/80 bg-card/75">
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
              Filtrar por Destino
            </span>
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <div className="inline-flex rounded-lg border border-border bg-secondary/50 p-0.5">
                {(["ALL", 1, 2, 3] as const).map((j) => (
                  <button
                    key={String(j)}
                    type="button"
                    onClick={() => setJumpsFilter(j)}
                    className={cn(
                      "rounded-md px-2 py-0.5 text-[11px] font-semibold transition",
                      jumpsFilter === j ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {j === "ALL" ? "Todos saltos" : `${j} salto${j > 1 ? "s" : ""}`}
                  </button>
                ))}
              </div>
              <label className="flex cursor-pointer items-center gap-1.5">
                <Switch checked={onlyCheaper} onCheckedChange={setOnlyCheaper} />
                <span className="font-semibold text-emerald-300">Só onde Jump economiza</span>
              </label>
              <label className="flex cursor-pointer items-center gap-1.5">
                <Switch checked={perPerson} onCheckedChange={setPerPerson} />
                <span className="text-muted-foreground">Por pessoa</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              onClick={() => handleSelectViewDest("ALL")}
              className={cn(
                "rounded-lg border px-2.5 py-1 text-xs font-semibold transition",
                viewDestFilter === "ALL"
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-secondary/50 text-muted-foreground hover:text-foreground"
              )}
            >
              Todos ({strategies.length})
            </button>
            {Array.from(
              new Set([
                ...configuredDestinations.map((d) => d.code.toUpperCase()),
                ...strategies.map((st) => st.destination.toUpperCase()),
              ])
            ).map((code) => {
              const meta = getAirportMeta(code);
              const savInfo = destSavingsBadge.get(code);
              const active = viewDestFilter === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => handleSelectViewDest(code)}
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
                  <span className="hidden sm:inline">{meta.city}</span>
                  {savInfo && (
                    <span className="rounded bg-black/25 px-1 font-mono text-[10px]">
                      -{formatBRL(savInfo.bestSavings)}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      {/* 5. CARDS DE COMPARAÇÃO DIRETA: O QUE PAGARIA NO NORMAL × QUANTO FICA NO JUMP */}
      {loading && strategies.length === 0 ? (
        <Card className="p-12 text-center text-sm text-muted-foreground">
          Carregando comparativo Normal × Estratégia Jump...
        </Card>
      ) : filteredStrategies.length === 0 ? (
        <Card className="border-dashed p-10 text-center">
          <Layers className="mx-auto mb-3 h-10 w-10 text-muted-foreground/60" />
          <h3 className="text-base font-bold text-foreground">
            Nenhuma estratégia Jump cotada para este filtro ainda
          </h3>
          <p className="mx-auto mt-1 max-w-lg text-xs text-muted-foreground">
            Selecione os destinos e o horizonte (6M, 12M ou 18M) acima e clique em{" "}
            <strong>Garimpar {monthsAhead}M (Ao Vivo)</strong> para cotar os trechos intermediários (ex.: MAD ⇄ OPO, LIS ⇄ OPO) e comparar automaticamente contra o voo normal!
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Button
              onClick={() => triggerRun(true, true)}
              disabled={isRunning || submitting}
              className="gap-1.5 bg-emerald-600 font-bold text-white hover:bg-emerald-500"
            >
              <Radar className="h-4 w-4" />
              Garimpar {monthsAhead}M (Ao Vivo)
            </Button>
            {(onlyCheaper || selectedMonth !== "ALL" || viewDestFilter !== "ALL") && (
              <Button
                variant="outline"
                onClick={() => {
                  setOnlyCheaper(false);
                  setSelectedMonth("ALL");
                  handleSelectViewDest("ALL");
                }}
              >
                Limpar filtros
              </Button>
            )}
          </div>
        </Card>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span className="font-bold text-foreground">
              {filteredStrategies.length} comparação(ões) Normal × Jump ordenadas por maior economia
            </span>
            <span>
              {perPerson ? "Exibindo valor por passageiro" : "Exibindo valor total do grupo"}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-4">
            {filteredStrategies.slice(0, 60).map((strat, idx) => {
              const legs = (strat.legs && strat.legs.length > 0 ? strat.legs : [strat.leg1, strat.leg2]).filter(
                (x): x is NonNullable<typeof x> => Boolean(x)
              );
              const nodes =
                strat.path_nodes && strat.path_nodes.length > 0
                  ? strat.path_nodes
                  : [strat.origin, ...(strat.hubs || [strat.hub]).filter(Boolean), strat.destination];

              const origMeta = getAirportMeta(strat.origin);
              const destMeta = getAirportMeta(strat.destination);
              const sumFormula = legs
                .map((lg) => {
                  const pax = Math.max(1, (lg.adults || 1) + (lg.children || 0));
                  const p = perPerson ? Math.round((lg.price / pax) * 100) / 100 : lg.price;
                  return formatCurrency(p, lg.currency || strat.currency || "BRL");
                })
                .join(" + ");

              return (
                <Card
                  key={`${strat.id}-${idx}`}
                  className={cn(
                    "overflow-hidden border shadow-lg transition-all",
                    strat.is_cheaper_than_direct
                      ? "border-emerald-500/55 bg-gradient-to-b from-emerald-950/20 via-card to-card"
                      : "border-border/80 bg-card/90"
                  )}
                >
                  {/* Cabeçalho de Contexto */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 bg-secondary/25 px-4 py-2.5 text-xs">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={strat.is_cheaper_than_direct ? "emerald" : "secondary"} className="text-[10px] font-bold">
                        {strat.strategy_label || `${strat.jumps} Salto(s)`}
                      </Badge>
                      <Badge variant="outline" className="text-[10px]">
                        <Calendar className="mr-1 h-3 w-3 text-indigo-400" />
                        {strat.month_name}
                      </Badge>
                      <span className="text-muted-foreground">
                        Ida <strong className="text-foreground">{formatDateBR(strat.departure_date)}</strong>
                        {strat.return_date ? (
                          <>
                            {" "}
                            · Volta <strong className="text-foreground">{formatDateBR(strat.return_date)}</strong>
                          </>
                        ) : (
                          " · Só ida"
                        )}
                      </span>
                      <span className="hidden text-muted-foreground sm:inline">
                        · {legs.length} bilhetes · Margem {strat.transfer_buffer_days}d
                      </span>
                      {strat.total_duration_minutes ? (
                        <span className="hidden items-center gap-0.5 text-muted-foreground md:inline-flex">
                          · <Clock className="h-3 w-3" /> {formatDuration(strat.total_duration_minutes)}
                        </span>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                      {strat.smart_score && (
                        <Badge variant="outline" className="font-mono text-[10px]">
                          <Zap className="mr-0.5 h-2.5 w-2.5 text-amber-400" />
                          Score {strat.smart_score}
                        </Badge>
                      )}
                      <Button variant="outline" size="xs" onClick={() => onSelectCity(strat.destination)}>
                        Abrir {strat.destination}
                      </Button>
                    </div>
                  </div>

                  <CardContent className="space-y-4 p-4">
                    {/* BLOCO PRINCIPAL: O QUE PAGARIA NO NORMAL × QUANTO FICA NO JUMP */}
                    <div className="grid grid-cols-1 items-stretch gap-3 lg:grid-cols-11">
                      {/* Esquerda: Preço Normal (Direto) */}
                      <div className="flex flex-col justify-between rounded-xl border border-border/80 bg-secondary/30 p-3.5 lg:col-span-4">
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                              O que pagaria no Normal (Direto)
                            </span>
                            <Badge variant="secondary" className="font-mono text-[10px]">
                              1 bilhete
                            </Badge>
                          </div>
                          <div className="mt-1.5 flex items-center gap-1.5 text-sm font-bold text-foreground">
                            <span>{origMeta.flag} {strat.origin}</span>
                            <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" />
                            <span>{destMeta.flag} {strat.destination}</span>
                            <span className="text-xs font-normal text-muted-foreground">({destMeta.city})</span>
                          </div>
                        </div>

                        <div className="mt-3 flex items-end justify-between gap-2">
                          <div>
                            <div
                              className={cn(
                                "font-mono text-2xl font-black tabular-nums",
                                strat.is_cheaper_than_direct
                                  ? "text-slate-400 line-through decoration-rose-400/80 decoration-2"
                                  : "text-foreground"
                              )}
                            >
                              {strat.baseline_price ? formatShownValue(strat.baseline_price, strat) : "Sem ref."}
                            </div>
                            <div className="text-[11px] text-muted-foreground">
                              {strat.baseline_flight?.airlines
                                ? `${strat.baseline_flight.airlines} · ${strat.baseline_flight.provider || "Google Flights"}`
                                : "Menor tarifa direta no mês"}
                            </div>
                          </div>
                          {strat.baseline_flight?.provider_link && (
                            <a
                              href={strat.baseline_flight.provider_link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-md border border-border bg-background/70 px-2 py-1 text-[10px] font-semibold text-muted-foreground hover:text-foreground"
                            >
                              Ver normal
                              <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                        </div>
                      </div>

                      {/* Centro: Destaque de Economia / Veredito */}
                      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-border/80 bg-background/50 p-3 text-center lg:col-span-3">
                        {strat.is_cheaper_than_direct ? (
                          <>
                            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400">
                              Você Economiza
                            </span>
                            <div className="mt-1 font-mono text-2xl font-black text-emerald-400 tabular-nums">
                              {formatShownValue(strat.net_savings, strat)}
                            </div>
                            <Badge variant="emerald" className="mt-1 text-xs font-bold">
                              -{strat.savings_pct}% mais barato
                            </Badge>
                          </>
                        ) : strat.baseline_price ? (
                          <>
                            <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                              Neste mês o Normal vence
                            </span>
                            <div className="mt-1 font-mono text-lg font-bold text-slate-300 tabular-nums">
                              +{formatShownValue(Math.abs(strat.net_savings), strat)}
                            </div>
                            <span className="mt-0.5 text-[10px] text-muted-foreground">acima do voo direto</span>
                          </>
                        ) : (
                          <>
                            <span className="text-[10px] font-bold uppercase tracking-wider text-sky-300">
                              Rota via Jump
                            </span>
                            <span className="mt-1 text-xs text-muted-foreground">Sem direto registrado no mês</span>
                          </>
                        )}
                      </div>

                      {/* Direita: Quanto fica com a Estratégia Jump */}
                      <div
                        className={cn(
                          "flex flex-col justify-between rounded-xl border p-3.5 lg:col-span-4",
                          strat.is_cheaper_than_direct
                            ? "border-emerald-500/60 bg-emerald-500/12"
                            : "border-sky-500/35 bg-sky-500/8"
                        )}
                      >
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                              Quanto fica com o Jump
                            </span>
                            <Badge variant="sky" className="font-mono text-[10px]">
                              {strat.jumps} salto{strat.jumps > 1 ? "s" : ""}
                            </Badge>
                          </div>
                          <div className="mt-1.5 flex flex-wrap items-center gap-1 text-xs font-extrabold">
                            {nodes.map((node, nIdx) => {
                              const isHub = nIdx > 0 && nIdx < nodes.length - 1;
                              return (
                                <span key={`${node}-${nIdx}`} className="inline-flex items-center gap-1">
                                  {nIdx > 0 && <ArrowRight className="h-3 w-3 text-emerald-400" />}
                                  <Badge
                                    variant={isHub ? "sky" : nIdx === nodes.length - 1 ? "emerald" : "secondary"}
                                    className="px-1.5 py-0.5 font-mono text-[11px]"
                                  >
                                    {getAirportMeta(node).flag} {node}
                                  </Badge>
                                </span>
                              );
                            })}
                          </div>
                        </div>

                        <div className="mt-3">
                          <div className="font-mono text-2xl font-black text-emerald-300 tabular-nums">
                            {formatShownValue(strat.total_price, strat)}
                          </div>
                          <div className="mt-0.5 font-mono text-[10px] text-emerald-200/85">
                            Soma: {sumFormula}
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* BILHETES INDIVIDUAIS (COM LINKS VALIDADOS) */}
                    <div
                      className={cn(
                        "grid grid-cols-1 gap-3",
                        legs.length === 2 ? "md:grid-cols-2" : legs.length === 3 ? "lg:grid-cols-3" : "lg:grid-cols-2 xl:grid-cols-4"
                      )}
                    >
                      {legs.map((leg, lIdx) => {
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

                    {/* RODAPÉ: MEIO TERRESTRE + MULTI-CITY */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {(strat.ground_tips || []).map((tip, tIdx) => (
                          <div
                            key={tIdx}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2.5 py-1 text-[11px] text-sky-200"
                          >
                            <TrainFront className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                            <span>
                              <strong>Meio Alternativo ({tip.from} ⇄ {tip.to}):</strong> {tip.mode} ({tip.duration_hint} · ~
                              {formatBRL(tip.est_cost_brl)})
                            </span>
                          </div>
                        ))}
                        {(!strat.ground_tips || strat.ground_tips.length === 0) && (
                          <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                            Links validados com passageiros e bagagens sincronizados
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {strat.google_multicity_link && (
                          <a
                            href={strat.google_multicity_link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2.5 py-1 text-[11px] font-semibold text-indigo-200 hover:bg-indigo-500/25"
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
                            className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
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
