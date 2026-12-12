import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeftRight,
  Calendar,
  CheckCircle2,
  Compass,
  ExternalLink,
  Flame,
  GitBranch,
  Globe,
  Grid3X3,
  Layers,
  List,
  Loader2,
  Luggage,
  Plane,
  RefreshCw,
  Route,
  Search,
  Sparkles,
  Square,
  TrainFront,
  TrendingDown,
  Users,
  X,
  Zap,
} from "lucide-react";
import { AirportCombobox, type ComboboxOption } from "@/components/AirportCombobox";
import { DynamicFilterBar } from "@/components/DynamicFilterBar";
import { FlightProviderLinks } from "@/components/FlightProviderLinks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { getAirportMeta, GLOBAL_AIRPORTS } from "@/lib/airports";
import { applyFlightFilters } from "@/lib/filterFlights";
import type {
  AdvancedSearchMode,
  AdvancedSearchRequest,
  AdvancedSearchResponse,
  AppConfig,
  DynamicFiltersState,
  FlightRecord,
  MatrixCell,
  OverviewMap,
} from "@/lib/types";
import { cn, formatBRL, formatCurrency, formatDateBR, formatDuration } from "@/lib/utils";

interface AdvancedSearchViewProps {
  config: AppConfig | null;
  overview: OverviewMap;
  advState: AdvancedSearchResponse | null;
  filters: DynamicFiltersState;
  onFiltersChange: (next: DynamicFiltersState) => void;
  onStartSearch: (req: AdvancedSearchRequest) => Promise<void> | void;
  onStopSearch: () => Promise<void> | void;
}

const REGION_PRESETS: { label: string; codes: string[] }[] = [
  { label: "Portugal", codes: ["LIS", "OPO", "FAO"] },
  { label: "Espanha", codes: ["MAD", "BCN"] },
  { label: "Itália", codes: ["FCO", "MXP"] },
  { label: "Europa Top 9", codes: ["LIS", "OPO", "MAD", "BCN", "FCO", "MXP", "CDG", "LHR", "AMS"] },
  { label: "EUA", codes: ["MIA", "MCO", "FLL", "JFK", "EWR"] },
  { label: "América do Sul", codes: ["EZE", "SCL", "MVD", "LIM"] },
];

const QUICK_ORIGIN_CODES = ["GRU", "VCP", "CGH", "GIG", "BSB", "CNF"];
const OPEN_JAW_QUICK_CITIES = ["LIS", "OPO", "MAD", "BCN", "FCO", "MXP", "CDG", "LHR", "AMS"];

const MODE_CARDS: {
  id: AdvancedSearchMode;
  title: string;
  subtitle: string;
  badge: string;
  icon: typeof Search;
}[] = [
  {
    id: "flexible",
    title: "Busca Flexível & Matriz",
    subtitle: "Múltiplas origens × destinos, dias da semana econômicos, arbitragem USD/EUR, heatmap e Error Fares.",
    badge: "Matriz + Smart Score",
    icon: Grid3X3,
  },
  {
    id: "hub_combo",
    title: "Estratégias & Jumps Multi-Salto",
    subtitle: "Descubra saltos via Hubs baratos (ex.: GRU ➔ MAD ➔ OPO) com 1 a 3 saltos configuráveis e opção de 18 meses.",
    badge: "Padrão 1 Salto · 18M",
    icon: GitBranch,
  },
  {
    id: "open_jaw",
    title: "Multi-Trecho / Open-Jaw",
    subtitle: "Chegue por uma cidade (ex: Lisboa) e volte por outra (ex: Roma) com links Google e Kayak Multi-City validados.",
    badge: "Multi-City Validado",
    icon: Route,
  },
];

const WEEKDAY_NAMES_PT = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

function getIsoWeekdayBadge(isoDate: string): string {
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3) return "";
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  const jsDay = dt.getDay(); // 0=Dom..6=Sab
  const pyDay = jsDay === 0 ? 6 : jsDay - 1;
  return WEEKDAY_NAMES_PT[pyDay] || "";
}

function getHeatCellClasses(price: number, minPrice: number, maxPrice: number, selected: boolean): string {
  const ring = selected ? "ring-2 ring-primary ring-offset-1 ring-offset-background" : "";
  if (maxPrice <= minPrice) {
    return cn("border-emerald-500/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25", ring);
  }
  const ratio = (price - minPrice) / (maxPrice - minPrice);
  if (ratio <= 0.25) {
    return cn("border-emerald-500/50 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30", ring);
  }
  if (ratio <= 0.55) {
    return cn("border-sky-500/40 bg-sky-500/15 text-sky-200 hover:bg-sky-500/25", ring);
  }
  if (ratio <= 0.8) {
    return cn("border-amber-500/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25", ring);
  }
  return cn("border-rose-500/35 bg-rose-500/12 text-rose-200 hover:bg-rose-500/22", ring);
}

export function AdvancedSearchView({
  config,
  overview,
  advState,
  filters,
  onFiltersChange,
  onStartSearch,
  onStopSearch,
}: AdvancedSearchViewProps) {
  const [form, setForm] = useState<AdvancedSearchRequest>(() => ({
    mode: "flexible",
    origins: ["GRU", "VCP"],
    destinations: ["LIS", "MAD", "FCO", "MIA"],
    open_jaw_return_origins: ["FCO", "MAD"],
    trip_type: "round-trip",
    dep_start: "2027-02-01",
    dep_end: "2027-07-31",
    exact_return_date: null,
    min_stay_days: 7,
    max_stay_days: 15,
    weekdays_only: null,
    adults: 1,
    children: 0,
    infants_on_lap: 0,
    carry_on_bags: 1,
    checked_bags: 0,
    seat_type: "economy",
    max_stops: null,
    max_price: null,
    quote_currency: "BRL",
    providers: ["Google Flights", "Kiwi"],
    fetch_live: false,
    max_live_combinations: 12,
    max_jumps: 1,
    transfer_buffer_days: 1,
    preferred_hubs: [],
    scan_18_months: false,
    include_positioning: true,
  }));
  const [prefHubsInput, setPrefHubsInput] = useState("");

  const [initializedFromConfig, setInitializedFromConfig] = useState(false);
  const [resultsTab, setResultsTab] = useState<"list" | "matrix" | "combos">("list");
  const [selectedMatrixCell, setSelectedMatrixCell] = useState<MatrixCell | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Hidrata defaults com base no config global apenas na primeira carga
  useEffect(() => {
    if (!config?.search || initializedFromConfig) return;
    const s = config.search;
    const cfgOrigins = s.origins && s.origins.length > 0 ? s.origins : [s.origin || "GRU"];
    const cfgDests = (s.destinations || []).slice(0, 6).map((d) => d.code);
    setForm((prev) => ({
      ...prev,
      origins: cfgOrigins,
      destinations: cfgDests.length > 0 ? cfgDests : prev.destinations,
      dep_start: s.departure_start_date || prev.dep_start,
      dep_end: s.departure_end_date || prev.dep_end,
      min_stay_days: s.default_min_stay_days || prev.min_stay_days,
      max_stay_days: s.default_max_stay_days || prev.max_stay_days,
      adults: s.adults ?? prev.adults,
      children: s.children ?? prev.children,
      infants_on_lap: s.infants_on_lap ?? prev.infants_on_lap,
      carry_on_bags: s.carry_on_bags ?? prev.carry_on_bags,
      checked_bags: s.checked_bags ?? prev.checked_bags,
      seat_type: s.seat_type || prev.seat_type,
      max_stops: s.max_stops ?? null,
      max_jumps: s.smart_routing?.max_jumps ?? 1,
      transfer_buffer_days: s.smart_routing?.transfer_buffer_days ?? 1,
      preferred_hubs: s.smart_routing?.preferred_hubs ?? [],
      include_positioning: s.smart_routing?.include_positioning ?? true,
    }));
    if (s.smart_routing?.preferred_hubs?.length) {
      setPrefHubsInput(s.smart_routing.preferred_hubs.join(", "));
    }
    setInitializedFromConfig(true);
  }, [config, initializedFromConfig]);

  // Ajusta automaticamente a aba de visualização conforme o modo executado
  useEffect(() => {
    if (!advState) return;
    if (advState.mode === "hub_combo" && advState.hub_combos.length > 0) {
      setResultsTab("combos");
    } else if (advState.mode === "open_jaw" && advState.open_jaw_combos.length > 0) {
      setResultsTab("combos");
    } else if (advState.results.length > 0 && resultsTab === "combos" && advState.mode === "flexible") {
      setResultsTab("list");
    }
  }, [advState?.last_run, advState?.mode]);

  // Seleciona automaticamente a célula mais barata da matriz para preview
  useEffect(() => {
    if (!advState?.matrix || advState.matrix.length === 0) {
      setSelectedMatrixCell(null);
      return;
    }
    const cheapest = [...advState.matrix].sort((a, b) => a.min_price - b.min_price)[0];
    setSelectedMatrixCell(cheapest);
  }, [advState?.matrix]);

  const airportOptions: ComboboxOption[] = useMemo(() => {
    const monitoredSet = new Set((config?.search?.destinations || []).map((d) => d.code.toUpperCase()));
    return GLOBAL_AIRPORTS.map((ap) => {
      const ov = overview[ap.code];
      const isMonitored = monitoredSet.has(ap.code);
      return {
        value: ap.code,
        codeBadge: ap.code,
        label: `${ap.city} (${ap.code})`,
        subtitle: `${ap.name} · ${ap.country}`,
        keywords: `${ap.code} ${ap.city} ${ap.country} ${ap.region}`,
        group: isMonitored ? "monitored" : "catalog",
        priceBadge: ov?.min_price ? formatBRL(ov.min_price) : undefined,
        flag: ap.flag,
      };
    });
  }, [config?.search?.destinations, overview]);

  const originChoiceCodes = useMemo(() => {
    const configured = (config?.search?.available_origins || []).map((o) => o.code.toUpperCase());
    return Array.from(new Set([...QUICK_ORIGIN_CODES, ...configured, ...form.origins]));
  }, [config?.search?.available_origins, form.origins]);

  const toggleOrigin = (code: string) => {
    const upper = code.toUpperCase();
    setForm((prev) => {
      const exists = prev.origins.includes(upper);
      if (exists && prev.origins.length <= 1) return prev;
      return {
        ...prev,
        origins: exists ? prev.origins.filter((o) => o !== upper) : [...prev.origins, upper],
      };
    });
  };

  const addOrigin = (code: string) => {
    const upper = code.trim().toUpperCase();
    if (upper.length !== 3) return;
    setForm((prev) => ({
      ...prev,
      origins: prev.origins.includes(upper) ? prev.origins : [...prev.origins, upper],
    }));
  };

  const removeDestination = (code: string) => {
    const upper = code.toUpperCase();
    setForm((prev) => {
      if (prev.destinations.length <= 1) return prev;
      return { ...prev, destinations: prev.destinations.filter((d) => d !== upper) };
    });
  };

  const addDestination = (code: string) => {
    const upper = code.trim().toUpperCase();
    if (upper.length !== 3) return;
    setForm((prev) => ({
      ...prev,
      destinations: prev.destinations.includes(upper) ? prev.destinations : [...prev.destinations, upper],
    }));
  };

  const applyDestinationPreset = (codes: string[]) => {
    setForm((prev) => ({
      ...prev,
      destinations: Array.from(new Set(codes)),
    }));
  };

  const toggleOpenJawReturn = (code: string) => {
    const upper = code.toUpperCase();
    setForm((prev) => {
      const exists = prev.open_jaw_return_origins.includes(upper);
      if (exists && prev.open_jaw_return_origins.length <= 1) return prev;
      return {
        ...prev,
        open_jaw_return_origins: exists
          ? prev.open_jaw_return_origins.filter((c) => c !== upper)
          : [...prev.open_jaw_return_origins, upper],
      };
    });
  };

  const addOpenJawReturn = (code: string) => {
    const upper = code.trim().toUpperCase();
    if (upper.length !== 3) return;
    setForm((prev) => ({
      ...prev,
      open_jaw_return_origins: prev.open_jaw_return_origins.includes(upper)
        ? prev.open_jaw_return_origins
        : [...prev.open_jaw_return_origins, upper],
    }));
  };

  const syncFromGlobalConfig = () => {
    if (!config?.search) return;
    const s = config.search;
    setForm((prev) => ({
      ...prev,
      origins: s.origins && s.origins.length > 0 ? s.origins : [s.origin || "GRU"],
      dep_start: s.departure_start_date || prev.dep_start,
      dep_end: s.departure_end_date || prev.dep_end,
      min_stay_days: s.default_min_stay_days || prev.min_stay_days,
      max_stay_days: s.default_max_stay_days || prev.max_stay_days,
      adults: s.adults ?? 1,
      children: s.children ?? 0,
      infants_on_lap: s.infants_on_lap ?? 0,
      carry_on_bags: s.carry_on_bags ?? 1,
      checked_bags: s.checked_bags ?? 0,
      seat_type: s.seat_type || "economy",
      max_stops: s.max_stops ?? null,
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || advState?.is_running) return;
    setSubmitting(true);
    try {
      const parsedHubs = prefHubsInput
        .split(/[,;\s]+/)
        .map((x) => x.trim().toUpperCase())
        .filter((x) => /^[A-Z]{3}$/.test(x));
      await onStartSearch({
        ...form,
        preferred_hubs: parsedHubs,
        trip_type: form.mode === "open_jaw" ? "round-trip" : form.trip_type,
        exact_return_date: form.exact_return_date?.trim() ? form.exact_return_date.trim() : null,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const activeCurrency = advState?.quote_currency || form.quote_currency;
  const fxUsd = advState?.fx_rates?.USD;
  const fxEur = advState?.fx_rates?.EUR;

  const filteredResults = useMemo(
    () => applyFlightFilters(advState?.results || [], filters),
    [advState?.results, filters]
  );

  // Construção do Heatmap Data x Destino
  const matrixModel = useMemo(() => {
    const cells = advState?.matrix || [];
    if (cells.length === 0) {
      return { dates: [] as string[], destinations: [] as string[], cellMap: new Map<string, MatrixCell>(), min: 0, max: 0 };
    }
    const dates = Array.from(new Set(cells.map((c) => c.departure_date))).sort();
    const destMinMap = new Map<string, number>();
    const cellMap = new Map<string, MatrixCell>();
    let min = Infinity;
    let max = -Infinity;

    for (const c of cells) {
      if (c.min_price < min) min = c.min_price;
      if (c.min_price > max) max = c.min_price;
      const curDestMin = destMinMap.get(c.destination) ?? Infinity;
      if (c.min_price < curDestMin) destMinMap.set(c.destination, c.min_price);

      const key = `${c.departure_date}__${c.destination}`;
      const existing = cellMap.get(key);
      if (!existing || c.min_price < existing.min_price) {
        cellMap.set(key, c);
      }
    }

    const destinations = Array.from(destMinMap.keys()).sort(
      (a, b) => (destMinMap.get(a) ?? Infinity) - (destMinMap.get(b) ?? Infinity)
    );
    return { dates, destinations, cellMap, min, max };
  }, [advState?.matrix]);

  // Encontra o FlightRecord completo correspondente à célula selecionada (para obter todos os 4 provedores)
  const selectedMatrixFlight: FlightRecord | null = useMemo(() => {
    if (!selectedMatrixCell) return null;
    const match = (advState?.results || []).find(
      (r) =>
        r.origin === selectedMatrixCell.origin &&
        r.destination === selectedMatrixCell.destination &&
        r.departure_date === selectedMatrixCell.departure_date
    );
    if (match) return match;
    return {
      origin: selectedMatrixCell.origin,
      destination: selectedMatrixCell.destination,
      departure_date: selectedMatrixCell.departure_date,
      return_date: selectedMatrixCell.return_date,
      price: selectedMatrixCell.min_price,
      price_brl: selectedMatrixCell.min_price_brl,
      currency: selectedMatrixCell.currency || activeCurrency,
      airlines: selectedMatrixCell.airline,
      stops: 0,
      duration_minutes: 0,
      adults: form.adults,
      children: form.children,
      carry_on_bags: form.carry_on_bags,
      checked_bags: form.checked_bags,
      provider: selectedMatrixCell.provider,
      google_link: selectedMatrixCell.google_link,
      kiwi_link: selectedMatrixCell.kiwi_link,
      skyscanner_link: selectedMatrixCell.skyscanner_link,
      kayak_link: selectedMatrixCell.kayak_link,
      provider_link: selectedMatrixCell.provider_link,
      smart_score: selectedMatrixCell.smart_score,
    };
  }, [selectedMatrixCell, advState?.results, activeCurrency, form.adults, form.children, form.carry_on_bags, form.checked_bags]);

  const computeShownPrice = (flight: FlightRecord) => {
    if (!filters.perPerson) return flight.price;
    const pax = Math.max(1, (flight.adults || 1) + (flight.children || 0));
    if (activeCurrency === "BRL" && flight.price_per_person && flight.price_per_person > 0) {
      return flight.price_per_person;
    }
    return Math.round((flight.price / pax) * 100) / 100;
  };

  const weekdayModeKey =
    form.weekdays_only === null
      ? "any"
      : form.weekdays_only.includes(1)
      ? "cheap"
      : "weekend";

  return (
    <div className="space-y-6">
      {/* 1. Cards dos 3 Modos do Buscador Avançado */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {MODE_CARDS.map((card) => {
          const Icon = card.icon;
          const active = form.mode === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setForm((prev) => ({ ...prev, mode: card.id }))}
              className={cn(
                "group relative flex flex-col justify-between rounded-xl border p-4 text-left transition-all",
                active
                  ? "border-primary/70 bg-primary/10 shadow-md shadow-indigo-950/30 ring-1 ring-primary/40"
                  : "border-border/80 bg-card/70 hover:border-border hover:bg-card"
              )}
            >
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <div
                    className={cn(
                      "flex h-9 w-9 items-center justify-center rounded-lg border",
                      active
                        ? "border-primary/50 bg-primary/20 text-indigo-300"
                        : "border-border bg-secondary/70 text-muted-foreground group-hover:text-foreground"
                    )}
                  >
                    <Icon className="h-4 w-4" />
                  </div>
                  <Badge variant={active ? "sky" : "secondary"} className="text-[10px]">
                    {card.badge}
                  </Badge>
                </div>
                <h3 className="text-sm font-bold text-foreground">{card.title}</h3>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{card.subtitle}</p>
              </div>
            </button>
          );
        })}
      </div>

      {/* 2. Construtor da Pesquisa Multi-Critérios */}
      <Card className="border-border/85 bg-card/85 shadow-xl">
        <CardHeader className="border-b border-border/60 pb-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-base">
                <Sparkles className="h-4 w-4 text-primary" />
                Construtor Inteligente de Tarifas
              </CardTitle>
              <CardDescription className="mt-0.5 text-xs">
                Combine múltiplos aeroportos, regras de estadia, dias da semana e estratégias Hub ou Open-Jaw.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(fxUsd || fxEur) && (
                <Badge variant="outline" className="border-emerald-500/35 bg-emerald-500/10 text-[11px] text-emerald-300">
                  Câmbio Live:
                  {fxUsd ? ` USD R$ ${fxUsd.toFixed(2)}` : ""}
                  {fxEur ? ` · EUR R$ ${fxEur.toFixed(2)}` : ""}
                </Badge>
              )}
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={syncFromGlobalConfig}
                className="gap-1.5 text-xs"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Sincronizar do Global
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-5">
          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Linha Origens e Destinos */}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* Origens Multi-Select */}
              <div className="space-y-2.5 rounded-xl border border-border/70 bg-secondary/25 p-3.5">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    <Plane className="h-3.5 w-3.5 text-sky-400" />
                    Origens Selecionadas ({form.origins.length})
                  </span>
                  <span className="text-[11px] text-muted-foreground">Clique p/ ativar/desativar</span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {originChoiceCodes.map((code) => {
                    const active = form.origins.includes(code);
                    const meta = getAirportMeta(code);
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => toggleOrigin(code)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-all",
                          active
                            ? "border-primary/60 bg-primary text-primary-foreground shadow-sm"
                            : "border-border bg-secondary/60 text-muted-foreground hover:text-foreground"
                        )}
                      >
                        <span>{meta.flag}</span>
                        <span>{code}</span>
                        <span className="hidden text-[10px] opacity-80 sm:inline">{meta.city}</span>
                      </button>
                    );
                  })}
                </div>

                <AirportCombobox
                  label="Adicionar outra origem"
                  value={form.origins[form.origins.length - 1] || "GRU"}
                  options={airportOptions}
                  placeholder="Digitar origem (ex: POA, REC, SSA)..."
                  onSelect={(code) => addOrigin(code)}
                />
              </div>

              {/* Destinos Multi-Select */}
              <div className="space-y-2.5 rounded-xl border border-border/70 bg-secondary/25 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    <Compass className="h-3.5 w-3.5 text-emerald-400" />
                    Destinos ({form.destinations.length})
                  </span>
                  <div className="flex flex-wrap gap-1">
                    {(config?.search?.destinations?.length || 0) > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          applyDestinationPreset(
                            (config?.search?.destinations || []).map((d) => d.code.toUpperCase())
                          )
                        }
                        className="rounded-md border border-emerald-500/50 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-bold text-emerald-300 transition hover:bg-emerald-500/25"
                      >
                        ★ Configurados ({config?.search?.destinations?.length})
                      </button>
                    )}
                    {REGION_PRESETS.map((preset) => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => applyDestinationPreset(preset.codes)}
                        className="rounded-md border border-border bg-secondary/70 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground transition hover:border-primary/50 hover:text-foreground"
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {form.destinations.map((code) => {
                    const meta = getAirportMeta(code);
                    return (
                      <Badge
                        key={code}
                        variant="secondary"
                        className="inline-flex items-center gap-1.5 border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1 text-xs font-semibold text-emerald-200"
                      >
                        <span>{meta.flag}</span>
                        <span>{code}</span>
                        <span className="text-[11px] font-normal text-emerald-300/80">{meta.city}</span>
                        {form.destinations.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeDestination(code)}
                            className="ml-0.5 rounded p-0.5 hover:bg-emerald-500/30"
                            title={`Remover ${code}`}
                          >
                            <X className="h-3 w-3" />
                          </button>
                        )}
                      </Badge>
                    );
                  })}
                </div>

                <AirportCombobox
                  label="Adicionar destino ao conjunto"
                  value={form.destinations[0] || "LIS"}
                  options={airportOptions}
                  placeholder="Adicionar cidade ou código IATA..."
                  onSelect={(code) => addDestination(code)}
                />
              </div>
            </div>

            {/* Painel Estratégico Multi-Salto (Modo hub_combo) */}
            {form.mode === "hub_combo" && (
              <div className="space-y-3 rounded-xl border border-emerald-500/40 bg-emerald-500/8 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-300">
                      <GitBranch className="h-3.5 w-3.5" />
                      Configuração de Saltos Inteligentes (Meios & Jumps)
                    </span>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      Testa hubs inteligentes do corredor (ex.: GRU ➔ MAD ➔ OPO) e compara direto contra a tarifa do destino.
                    </p>
                  </div>
                  <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-emerald-500/35 bg-background/60 px-2.5 py-1.5 text-xs">
                    <Switch
                      checked={Boolean(form.scan_18_months)}
                      onCheckedChange={(checked) => setForm((p) => ({ ...p, scan_18_months: checked }))}
                    />
                    <span className="font-semibold text-emerald-200">Pesquisar nos 18 Meses</span>
                  </label>
                </div>

                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                      Máximo de Saltos (Padrão: 1)
                    </label>
                    <div className="grid grid-cols-3 gap-1">
                      {[1, 2, 3].map((n) => (
                        <button
                          key={n}
                          type="button"
                          onClick={() => setForm((p) => ({ ...p, max_jumps: n }))}
                          className={cn(
                            "rounded-md border px-2 py-1.5 text-xs font-bold transition",
                            (form.max_jumps ?? 1) === n
                              ? "border-emerald-400 bg-emerald-600 text-white"
                              : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {n === 1 ? "1 (Padrão)" : `Até ${n}`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                      Margem entre Bilhetes
                    </label>
                    <div className="grid grid-cols-3 gap-1">
                      {[
                        { val: 0, label: "0d (Mesmo)" },
                        { val: 1, label: "1d (24h)" },
                        { val: 2, label: "2d (Stop)" },
                      ].map((opt) => (
                        <button
                          key={opt.val}
                          type="button"
                          onClick={() => setForm((p) => ({ ...p, transfer_buffer_days: opt.val }))}
                          className={cn(
                            "rounded-md border px-2 py-1.5 text-xs font-semibold transition",
                            (form.transfer_buffer_days ?? 1) === opt.val
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-border bg-background/60 text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-muted-foreground">
                      Hubs Prioritários (opcional)
                    </label>
                    <Input
                      value={prefHubsInput}
                      onChange={(e) => setPrefHubsInput(e.target.value.toUpperCase())}
                      placeholder="Vazio = Auto (ex: MAD, LIS, BCN)"
                      className="h-8 font-mono text-xs uppercase"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* Seletor Exclusivo Open-Jaw */}
            {form.mode === "open_jaw" && (
              <div className="space-y-2.5 rounded-xl border border-indigo-500/40 bg-indigo-500/8 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-indigo-300">
                      <Route className="h-3.5 w-3.5" />
                      Voltar a partir de (Cidades de Retorno Open-Jaw)
                    </span>
                    <p className="mt-0.5 text-[11px] text-muted-foreground">
                      O buscador combina Ida Origem ➔ Destino acima com Retorno Cidade selecionada ➔ Origem.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {Array.from(new Set([...OPEN_JAW_QUICK_CITIES, ...form.open_jaw_return_origins])).map((code) => {
                    const active = form.open_jaw_return_origins.includes(code);
                    const meta = getAirportMeta(code);
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => toggleOpenJawReturn(code)}
                        className={cn(
                          "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold transition-all",
                          active
                            ? "border-indigo-400/70 bg-indigo-600 text-white shadow-sm"
                            : "border-border bg-secondary/60 text-muted-foreground hover:text-foreground"
                        )}
                      >
                        <span>{meta.flag}</span>
                        <span>{code}</span>
                        <span className="hidden text-[10px] opacity-85 sm:inline">{meta.city}</span>
                      </button>
                    );
                  })}
                </div>

                <AirportCombobox
                  label="Adicionar cidade de retorno Open-Jaw"
                  value={form.open_jaw_return_origins[0] || "FCO"}
                  options={airportOptions}
                  placeholder="Adicionar retorno Open-Jaw (ex: FCO, MXP, BCN)..."
                  onSelect={(code) => addOpenJawReturn(code)}
                />
              </div>
            )}

            {/* Linha Datas, Estadia, Passageiros e Bagagens */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
              {/* Datas & Estadia */}
              <div className="space-y-3 rounded-xl border border-border/70 bg-secondary/20 p-3.5 lg:col-span-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                    <Calendar className="h-3.5 w-3.5 text-primary" />
                    Janela de Embarque & Estadia
                  </span>
                  {form.mode === "flexible" ? (
                    <div className="inline-flex rounded-lg border border-border bg-secondary/60 p-0.5">
                      {(
                        [
                          { id: "round-trip", label: "Ida e Volta" },
                          { id: "one-way", label: "Só Ida" },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => setForm((p) => ({ ...p, trip_type: opt.id }))}
                          className={cn(
                            "rounded-md px-2.5 py-1 text-[11px] font-semibold transition",
                            form.trip_type === opt.id
                              ? "bg-primary text-primary-foreground"
                              : "text-muted-foreground hover:text-foreground"
                          )}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <Badge variant="outline" className="text-[10px]">
                      Ida e Volta obrigatório neste modo
                    </Badge>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Ida de</label>
                    <Input
                      type="date"
                      value={form.dep_start}
                      onChange={(e) => setForm((p) => ({ ...p, dep_start: e.target.value }))}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Ida até</label>
                    <Input
                      type="date"
                      value={form.dep_end}
                      onChange={(e) => setForm((p) => ({ ...p, dep_end: e.target.value }))}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Estadia mín (d)</label>
                    <Input
                      type="number"
                      min={1}
                      max={90}
                      disabled={form.mode === "flexible" && form.trip_type === "one-way"}
                      value={form.min_stay_days}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, min_stay_days: Math.max(1, Number(e.target.value) || 7) }))
                      }
                      className="h-8 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Estadia máx (d)</label>
                    <Input
                      type="number"
                      min={1}
                      max={120}
                      disabled={form.mode === "flexible" && form.trip_type === "one-way"}
                      value={form.max_stay_days}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, max_stay_days: Math.max(1, Number(e.target.value) || 15) }))
                      }
                      className="h-8 text-xs"
                    />
                  </div>
                </div>

                {(form.mode !== "flexible" || form.trip_type === "round-trip") && (
                  <div className="flex flex-wrap items-center gap-3 pt-1">
                    <div className="w-44">
                      <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                        Volta fixa (opcional)
                      </label>
                      <Input
                        type="date"
                        value={form.exact_return_date || ""}
                        onChange={(e) =>
                          setForm((p) => ({ ...p, exact_return_date: e.target.value || null }))
                        }
                        className="h-8 text-xs"
                      />
                    </div>
                    {form.exact_return_date && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="mt-4 h-7 text-xs"
                        onClick={() => setForm((p) => ({ ...p, exact_return_date: null }))}
                      >
                        Limpar volta fixa
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {/* Passageiros, Bagagens & Cabine */}
              <div className="space-y-3 rounded-xl border border-border/70 bg-secondary/20 p-3.5 lg:col-span-6">
                <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  <Users className="h-3.5 w-3.5 text-amber-400" />
                  Passageiros, Bagagens & Cabine
                </span>

                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Adultos</label>
                    <Input
                      type="number"
                      min={1}
                      max={9}
                      value={form.adults}
                      onChange={(e) => setForm((p) => ({ ...p, adults: Math.max(1, Number(e.target.value) || 1) }))}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Crianças</label>
                    <Input
                      type="number"
                      min={0}
                      max={8}
                      value={form.children}
                      onChange={(e) => setForm((p) => ({ ...p, children: Math.max(0, Number(e.target.value) || 0) }))}
                      className="h-8 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Bebês</label>
                    <Input
                      type="number"
                      min={0}
                      max={4}
                      value={form.infants_on_lap}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, infants_on_lap: Math.max(0, Number(e.target.value) || 0) }))
                      }
                      className="h-8 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Mão (10kg)</label>
                    <Input
                      type="number"
                      min={0}
                      max={4}
                      value={form.carry_on_bags}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, carry_on_bags: Math.max(0, Number(e.target.value) || 0) }))
                      }
                      className="h-8 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Despach.</label>
                    <Input
                      type="number"
                      min={0}
                      max={4}
                      value={form.checked_bags}
                      onChange={(e) =>
                        setForm((p) => ({ ...p, checked_bags: Math.max(0, Number(e.target.value) || 0) }))
                      }
                      className="h-8 text-xs"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">Cabine</label>
                    <select
                      value={form.seat_type}
                      onChange={(e) => setForm((p) => ({ ...p, seat_type: e.target.value }))}
                      className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs text-foreground"
                    >
                      <option value="economy">Econômica</option>
                      <option value="premium-economy">Premium</option>
                      <option value="business">Executiva</option>
                      <option value="first">Primeira</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <Luggage className="h-3.5 w-3.5 text-emerald-400" />
                    Todos os deep links gerados sincronizam exatamente estes passageiros e bagagens.
                  </span>
                </div>
              </div>
            </div>

            {/* Filtros Finos, Arbitragem & Modo Banco/Ao Vivo */}
            <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-border/70 bg-secondary/25 p-3.5">
              <div className="flex flex-wrap items-end gap-4">
                {/* Dias da Semana */}
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Dias de Embarque
                  </label>
                  <div className="inline-flex rounded-lg border border-border bg-background/60 p-0.5">
                    {[
                      { key: "any", label: "Qualquer dia", val: null as number[] | null },
                      { key: "cheap", label: "Ter/Qua/Sáb (Eco)", val: [1, 2, 5] },
                      { key: "weekend", label: "Sex/Dom", val: [4, 6] },
                    ].map((item) => (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setForm((p) => ({ ...p, weekdays_only: item.val }))}
                        className={cn(
                          "rounded-md px-2.5 py-1 text-xs font-medium transition",
                          weekdayModeKey === item.key
                            ? "bg-primary text-primary-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Escalas Max */}
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Máx. Escalas
                  </label>
                  <div className="inline-flex rounded-lg border border-border bg-background/60 p-0.5">
                    {[
                      { label: "Todas", val: null as number | null },
                      { label: "Direto", val: 0 },
                      { label: "1 parada", val: 1 },
                      { label: "2+", val: 2 },
                    ].map((s) => (
                      <button
                        key={s.label}
                        type="button"
                        onClick={() => setForm((p) => ({ ...p, max_stops: s.val }))}
                        className={cn(
                          "rounded-md px-2.5 py-1 text-xs font-medium transition",
                          form.max_stops === s.val
                            ? "bg-accent text-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {s.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Arbitragem de Moeda */}
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Moeda de Cotação
                  </label>
                  <div className="inline-flex rounded-lg border border-border bg-background/60 p-0.5">
                    {(["BRL", "USD", "EUR"] as const).map((curr) => (
                      <button
                        key={curr}
                        type="button"
                        onClick={() => setForm((p) => ({ ...p, quote_currency: curr }))}
                        className={cn(
                          "rounded-md px-2.5 py-1 text-xs font-bold transition",
                          form.quote_currency === curr
                            ? "bg-emerald-600 text-white shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {curr}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Teto de Preço */}
                <div className="w-36">
                  <label className="mb-1.5 block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    Teto ({form.quote_currency})
                  </label>
                  <Input
                    type="number"
                    min={100}
                    placeholder="Ex: 5500"
                    value={form.max_price ?? ""}
                    onChange={(e) =>
                      setForm((p) => ({
                        ...p,
                        max_price: e.target.value ? Number(e.target.value) : null,
                      }))
                    }
                    className="h-8 text-xs"
                  />
                </div>
              </div>

              {/* Switch Instantâneo vs Ao Vivo + Botão Executar */}
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2.5 rounded-lg border border-border bg-background/70 px-3 py-1.5">
                  <Switch
                    checked={form.fetch_live}
                    onCheckedChange={(checked) => setForm((p) => ({ ...p, fetch_live: checked }))}
                  />
                  <div>
                    <div className="text-xs font-semibold text-foreground">
                      {form.fetch_live ? "Varredura Ao Vivo (Google + Kiwi)" : "Banco Instantâneo (< 1s)"}
                    </div>
                    <div className="text-[10px] text-muted-foreground">
                      {form.fetch_live
                        ? `Até ${form.max_live_combinations} combinações em tempo real`
                        : "Consulta instantânea sobre todas as coletas salvas"}
                    </div>
                  </div>
                </div>

                {form.fetch_live && (
                  <div className="w-24">
                    <label className="mb-1 block text-[10px] text-muted-foreground">Combos live</label>
                    <Input
                      type="number"
                      min={2}
                      max={40}
                      value={form.max_live_combinations}
                      onChange={(e) =>
                        setForm((p) => ({
                          ...p,
                          max_live_combinations: Math.max(2, Math.min(40, Number(e.target.value) || 12)),
                        }))
                      }
                      className="h-8 text-xs"
                    />
                  </div>
                )}

                {advState?.is_running ? (
                  <Button
                    type="button"
                    variant="destructive"
                    onClick={onStopSearch}
                    className="gap-2 font-bold shadow-lg"
                  >
                    <Square className="h-3.5 w-3.5 fill-current" />
                    Parar Busca ({Math.round((advState.progress || 0) * 100)}%)
                  </Button>
                ) : (
                  <Button
                    type="submit"
                    disabled={submitting}
                    className="gap-2 bg-emerald-600 font-bold text-white shadow-lg shadow-emerald-950/40 hover:bg-emerald-500"
                  >
                    {submitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Search className="h-4 w-4" />
                    )}
                    {form.fetch_live ? "Buscar Agora (Live)" : "Buscar Instantâneo"}
                  </Button>
                )}
              </div>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* 3. Barra de Status / Progresso / Validação */}
      {advState && (advState.is_running || advState.error || advState.last_run) && (
        <div
          className={cn(
            "rounded-xl border px-4 py-3 text-xs",
            advState.error
              ? "border-destructive/50 bg-destructive/10 text-red-200"
              : advState.is_running
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-100"
              : "border-border/80 bg-card/70 text-foreground"
          )}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium">
              {advState.is_running ? (
                <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
              ) : advState.error ? (
                <AlertTriangle className="h-4 w-4 text-destructive" />
              ) : (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              )}
              <span>{advState.error ? `Erro: ${advState.error}` : advState.status_text}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {advState.validation && (
                <Badge
                  variant={advState.validation.is_valid ? "emerald" : "amber"}
                  className="text-[11px]"
                >
                  Links {advState.validation.valid_links_pct.toFixed(0)}% válidos ·{" "}
                  {advState.validation.checked_count} auditados
                </Badge>
              )}
              {advState.last_run && (
                <span className="text-[11px] text-muted-foreground">
                  Atualizado: {advState.last_run}
                </span>
              )}
            </div>
          </div>

          {advState.is_running && (
            <div className="mt-2.5 flex items-center gap-3">
              <Progress
                value={Math.round((advState.progress || 0) * 100)}
                className="h-2 flex-1 bg-emerald-950/70"
              />
              <span className="font-mono text-[11px] font-bold text-emerald-300">
                {advState.completed}/{advState.total} ({Math.round((advState.progress || 0) * 100)}%)
              </span>
            </div>
          )}
        </div>
      )}

      {/* 4. KPIs Resumo da Busca Avançada */}
      {advState?.summary && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <Card className="border-emerald-500/35 bg-gradient-to-br from-emerald-500/12 to-card/90">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Menor Tarifa Encontrada</span>
                <TrendingDown className="h-4 w-4 text-emerald-400" />
              </div>
              <div className="mt-1.5 text-2xl font-extrabold text-emerald-300">
                {advState.summary.min_price !== null
                  ? formatCurrency(advState.summary.min_price, activeCurrency)
                  : "--"}
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground">
                {advState.summary.min_route || "Aguardando resultados"} ·{" "}
                {advState.summary.total_results} opções
              </div>
            </CardContent>
          </Card>

          <Card className="border-indigo-500/35 bg-gradient-to-br from-indigo-500/12 to-card/90">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Melhor Smart Score</span>
                <Zap className="h-4 w-4 text-indigo-400" />
              </div>
              <div className="mt-1.5 text-2xl font-extrabold text-indigo-200">
                {advState.summary.best_score !== null ? `${advState.summary.best_score}/100` : "--"}
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground">
                {advState.summary.best_score_route || "Custo-benefício ponderado"}
              </div>
            </CardContent>
          </Card>

          <Card className="border-amber-500/35 bg-gradient-to-br from-amber-500/12 to-card/90">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Alertas Error Fare (≥ 38% off)</span>
                <Flame className="h-4 w-4 text-amber-400" />
              </div>
              <div className="mt-1.5 text-2xl font-extrabold text-amber-300">
                {advState.summary.error_fares_count}
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground">
                Quedas atípicas frente à mediana da rota
              </div>
            </CardContent>
          </Card>

          <Card className="border-sky-500/35 bg-gradient-to-br from-sky-500/12 to-card/90">
            <CardContent className="p-4">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Combos Hub & Open-Jaw</span>
                <Layers className="h-4 w-4 text-sky-400" />
              </div>
              <div className="mt-1.5 text-2xl font-extrabold text-sky-300">
                {advState.summary.best_combo_savings > 0
                  ? formatCurrency(advState.summary.best_combo_savings, activeCurrency)
                  : `${advState.summary.hub_combos_count + advState.summary.open_jaw_count} combos`}
              </div>
              <div className="mt-1 text-[11px] text-muted-foreground">
                {advState.summary.hub_combos_count} Hub + {advState.summary.open_jaw_count} Open-Jaw
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* 5. Abas de Resultados: Lista Inteligente | Matriz Heatmap | Combos */}
      <Tabs
        value={resultsTab}
        onValueChange={(v) => setResultsTab(v as "list" | "matrix" | "combos")}
        className="w-full"
      >
        <TabsList className="grid w-full max-w-2xl grid-cols-3">
          <TabsTrigger value="list" className="gap-1.5 text-xs">
            <List className="h-3.5 w-3.5" />
            Lista ({filteredResults.length})
          </TabsTrigger>
          <TabsTrigger value="matrix" className="gap-1.5 text-xs">
            <Grid3X3 className="h-3.5 w-3.5" />
            Matriz Heatmap ({advState?.matrix?.length || 0})
          </TabsTrigger>
          <TabsTrigger value="combos" className="gap-1.5 text-xs">
            <GitBranch className="h-3.5 w-3.5" />
            Combos Hub / Open-Jaw ({(advState?.hub_combos?.length || 0) + (advState?.open_jaw_combos?.length || 0)})
          </TabsTrigger>
        </TabsList>

        {/* TAB 1: LISTA INTELIGENTE */}
        <TabsContent value="list" className="mt-4 space-y-4">
          <DynamicFilterBar
            filters={filters}
            onChange={onFiltersChange}
            totalCount={advState?.results?.length || 0}
            filteredCount={filteredResults.length}
          />

          {filteredResults.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center py-12 text-center">
                <Globe className="mb-3 h-10 w-10 text-muted-foreground/60" />
                <p className="text-sm font-semibold text-foreground">
                  {advState
                    ? "Nenhum voo encontrado com estes filtros."
                    : "Configure os critérios acima e clique em Buscar Instantâneo ou Buscar Agora (Live)."}
                </p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Dica: use os presets regionais (Portugal, Europa Top 9, EUA) ou ative "Varredura Ao Vivo" para consultar Google Flights e Kiwi em tempo real.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-2.5">
              {filteredResults.slice(0, 80).map((flight, idx) => {
                const origMeta = getAirportMeta(flight.origin);
                const destMeta = getAirportMeta(flight.destination);
                const shownPrice = computeShownPrice(flight);
                const paxCount = Math.max(1, (flight.adults || 1) + (flight.children || 0));
                const perPersonBrl =
                  flight.price_brl && filters.perPerson
                    ? Math.round((flight.price_brl / paxCount) * 100) / 100
                    : flight.price_brl;

                return (
                  <div
                    key={`${flight.origin}-${flight.destination}-${flight.departure_date}-${flight.provider}-${idx}`}
                    className={cn(
                      "flex flex-col justify-between gap-3 rounded-xl border bg-card/85 p-3.5 transition hover:border-primary/45 lg:flex-row lg:items-center",
                      flight.is_error_fare
                        ? "border-amber-500/60 bg-amber-500/8"
                        : flight.is_best_value
                        ? "border-emerald-500/45 bg-emerald-500/5"
                        : "border-border/80"
                    )}
                  >
                    {/* Rota e Companhia */}
                    <div className="flex min-w-0 flex-1 flex-col gap-1.5 sm:flex-row sm:items-center sm:gap-4">
                      <div className="min-w-[170px]">
                        <div className="flex items-center gap-1.5 text-sm font-bold text-foreground">
                          <span>{origMeta.flag}</span>
                          <span>{flight.origin}</span>
                          <ArrowLeftRight className="h-3.5 w-3.5 text-muted-foreground" />
                          <span>{destMeta.flag}</span>
                          <span>{flight.destination}</span>
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          {origMeta.city} ➔ {destMeta.city}
                        </div>
                      </div>

                      <div className="min-w-[165px]">
                        <div className="text-xs font-semibold text-foreground">
                          {formatDateBR(flight.departure_date)}
                          {flight.return_date ? ` ➔ ${formatDateBR(flight.return_date)}` : " (Só ida)"}
                        </div>
                        <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                          <span>{flight.airlines || "Companhia"}</span>
                          <span>·</span>
                          <span>{flight.stops === 0 ? "Direto" : `${flight.stops} parada(s)`}</span>
                          {flight.duration_minutes > 0 && (
                            <>
                              <span>·</span>
                              <span>{formatDuration(flight.duration_minutes)}</span>
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {flight.is_error_fare && (
                          <Badge variant="amber" className="gap-1 text-[10px] font-bold">
                            <Flame className="h-3 w-3" />
                            Error Fare
                          </Badge>
                        )}
                        {flight.is_best_value && (
                          <Badge variant="emerald" className="gap-1 text-[10px]">
                            <Zap className="h-3 w-3" />
                            Melhor Escolha
                          </Badge>
                        )}
                        {flight.smart_score !== undefined && (
                          <Badge variant="outline" className="text-[10px]">
                            Score {flight.smart_score}
                          </Badge>
                        )}
                        {flight.historical_discount !== null &&
                          flight.historical_discount !== undefined &&
                          flight.historical_discount >= 15 && (
                            <Badge variant="sky" className="text-[10px]">
                              -{Math.round(flight.historical_discount)}% vs mediana
                            </Badge>
                          )}
                      </div>
                    </div>

                    {/* Preço & Links dos 4 Provedores */}
                    <div className="flex flex-wrap items-center justify-between gap-3 lg:justify-end">
                      <div className="text-left lg:text-right">
                        <div className="text-lg font-extrabold tracking-tight text-emerald-300">
                          {formatCurrency(shownPrice, activeCurrency)}
                        </div>
                        <div className="text-[10px] text-muted-foreground">
                          {filters.perPerson ? "por pessoa" : `total ${paxCount} pax`}
                          {activeCurrency !== "BRL" && perPersonBrl
                            ? ` · ≈ ${formatBRL(perPersonBrl)}`
                            : ""}
                          {` · ${flight.provider}`}
                        </div>
                      </div>
                      <FlightProviderLinks flight={flight} compact={true} />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </TabsContent>

        {/* TAB 2: MATRIZ HEATMAP DATA × DESTINO */}
        <TabsContent value="matrix" className="mt-4 space-y-4">
          {matrixModel.dates.length === 0 ? (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center py-12 text-center">
                <Grid3X3 className="mb-3 h-10 w-10 text-muted-foreground/60" />
                <p className="text-sm font-semibold">Sem células na Matriz de Calor</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Execute uma busca Flexível para gerar o mapa Data × Destino.
                </p>
              </CardContent>
            </Card>
          ) : (
            <div className="space-y-4">
              {/* Detalhes da Célula Selecionada */}
              {selectedMatrixCell && selectedMatrixFlight && (
                <Card className="border-primary/40 bg-primary/8">
                  <CardContent className="flex flex-wrap items-center justify-between gap-3 p-3.5">
                    <div>
                      <div className="flex items-center gap-2 text-xs font-bold text-foreground">
                        <span>
                          {getAirportMeta(selectedMatrixCell.origin).flag} {selectedMatrixCell.origin} ➔{" "}
                          {getAirportMeta(selectedMatrixCell.destination).flag}{" "}
                          {selectedMatrixCell.destination} ({getAirportMeta(selectedMatrixCell.destination).city})
                        </span>
                        <Badge variant="emerald" className="text-xs font-bold">
                          {formatCurrency(selectedMatrixCell.min_price, activeCurrency)}
                        </Badge>
                      </div>
                      <p className="mt-0.5 text-[11px] text-muted-foreground">
                        Ida: {formatDateBR(selectedMatrixCell.departure_date)} ({getIsoWeekdayBadge(selectedMatrixCell.departure_date)})
                        {selectedMatrixCell.return_date
                          ? ` · Volta: ${formatDateBR(selectedMatrixCell.return_date)}`
                          : ""}
                        {` · ${selectedMatrixCell.airline} (${selectedMatrixCell.provider})`}
                      </p>
                    </div>
                    <FlightProviderLinks flight={selectedMatrixFlight} compact={true} />
                  </CardContent>
                </Card>
              )}

              {/* Tabela Heatmap */}
              <div className="overflow-x-auto rounded-xl border border-border bg-card/85">
                <table className="w-full border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-border bg-secondary/40">
                      <th className="sticky left-0 z-10 bg-card/95 px-3 py-2.5 text-left font-bold text-muted-foreground">
                        Data Ida
                      </th>
                      {matrixModel.destinations.map((dest) => {
                        const meta = getAirportMeta(dest);
                        return (
                          <th key={dest} className="min-w-[110px] px-2.5 py-2.5 text-center font-bold text-foreground">
                            <div>
                              {meta.flag} {dest}
                            </div>
                            <div className="text-[10px] font-normal text-muted-foreground">{meta.city}</div>
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/50">
                    {matrixModel.dates.slice(0, 60).map((depDate) => (
                      <tr key={depDate} className="hover:bg-secondary/20">
                        <td className="sticky left-0 z-10 whitespace-nowrap bg-card/95 px-3 py-2 font-semibold text-foreground">
                          <span>{formatDateBR(depDate)}</span>
                          <span className="ml-1.5 text-[10px] font-normal text-muted-foreground">
                            {getIsoWeekdayBadge(depDate)}
                          </span>
                        </td>
                        {matrixModel.destinations.map((dest) => {
                          const cell = matrixModel.cellMap.get(`${depDate}__${dest}`);
                          if (!cell) {
                            return (
                              <td key={dest} className="px-2 py-2 text-center text-muted-foreground/40">
                                —
                              </td>
                            );
                          }
                          const isSelected =
                            selectedMatrixCell?.departure_date === cell.departure_date &&
                            selectedMatrixCell?.destination === cell.destination;
                          return (
                            <td key={dest} className="p-1.5 text-center">
                              <button
                                type="button"
                                onClick={() => setSelectedMatrixCell(cell)}
                                className={cn(
                                  "w-full rounded-lg border px-2 py-1.5 text-center transition-all",
                                  getHeatCellClasses(
                                    cell.min_price,
                                    matrixModel.min,
                                    matrixModel.max,
                                    isSelected
                                  )
                                )}
                              >
                                <div className="font-bold">
                                  {formatCurrency(cell.min_price, activeCurrency)}
                                </div>
                                <div className="truncate text-[9px] opacity-85">
                                  {cell.origin} · {cell.airline.split(",")[0]}
                                </div>
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </TabsContent>

        {/* TAB 3: COMBOS HUB + LOW-COST & OPEN-JAW */}
        <TabsContent value="combos" className="mt-4 space-y-6">
          {(advState?.hub_combos?.length || 0) === 0 && (advState?.open_jaw_combos?.length || 0) === 0 ? (
            <Card className="border-dashed">
              <CardContent className="flex flex-col items-center justify-center py-12 text-center">
                <GitBranch className="mb-3 h-10 w-10 text-muted-foreground/60" />
                <p className="text-sm font-semibold">Nenhum combo calculado ainda</p>
                <p className="mt-1 max-w-md text-xs text-muted-foreground">
                  Selecione o card <strong>Estratégia Hub + Low-Cost</strong> ou <strong>Multi-Trecho / Open-Jaw</strong> acima e execute a busca.
                </p>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* HUB + LOW-COST COMBOS */}
              {advState && advState.hub_combos.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
                      <GitBranch className="h-4 w-4 text-emerald-400" />
                      Combos Estratégicos via Hub ({advState.hub_combos.length})
                    </h3>
                    <span className="text-xs text-muted-foreground">
                      2 bilhetes separados (Long-Haul + Low-Cost) com 24h de segurança
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    {advState.hub_combos.map((combo, idx) => {
                      const legs = combo.legs && combo.legs.length > 0 ? combo.legs : [combo.leg1, combo.leg2].filter(Boolean);
                      const nodes =
                        combo.path_nodes && combo.path_nodes.length > 0
                          ? combo.path_nodes
                          : [combo.origin, ...(combo.hubs || [combo.hub]).filter(Boolean), combo.destination];
                      return (
                        <Card
                          key={`${combo.id || idx}-${combo.origin}-${combo.hub}-${combo.destination}-${combo.departure_date}`}
                          className={cn(
                            "border bg-card/90",
                            combo.is_cheaper_than_direct ? "border-emerald-500/50" : "border-border/80"
                          )}
                        >
                          <CardHeader className="border-b border-border/50 pb-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <CardTitle className="flex flex-wrap items-center gap-1.5 text-sm">
                                {nodes.map((node, nIdx) => {
                                  const isHub = nIdx > 0 && nIdx < nodes.length - 1;
                                  return (
                                    <span key={`${node}-${nIdx}`} className="inline-flex items-center gap-1">
                                      {nIdx > 0 && <span className="text-muted-foreground">➔</span>}
                                      {isHub ? (
                                        <Badge variant="sky" className="font-bold">
                                          {getAirportMeta(node).flag} {node}
                                        </Badge>
                                      ) : (
                                        <span>
                                          {getAirportMeta(node).flag} {node}
                                        </span>
                                      )}
                                    </span>
                                  );
                                })}
                                {combo.jumps && (
                                  <Badge variant="outline" className="text-[10px]">
                                    {combo.jumps} salto{combo.jumps > 1 ? "s" : ""}
                                  </Badge>
                                )}
                              </CardTitle>
                              <div className="flex items-center gap-2">
                                {combo.is_cheaper_than_direct && (
                                  <Badge variant="emerald" className="text-[11px] font-bold">
                                    Economia de {formatCurrency(combo.net_savings, combo.currency)} ({combo.savings_pct}%)
                                  </Badge>
                                )}
                                <span className="text-lg font-extrabold text-emerald-300">
                                  {formatCurrency(combo.combo_total_price, combo.currency)}
                                </span>
                              </div>
                            </div>
                            <CardDescription className="text-[11px]">
                              {combo.month_name ? `${combo.month_name} · ` : ""}
                              Ida {formatDateBR(combo.departure_date)}
                              {combo.return_date ? ` · Volta ${formatDateBR(combo.return_date)}` : ""}
                              {combo.baseline_price
                                ? ` · Voo direto referência: ${formatCurrency(combo.baseline_price, combo.currency)}`
                                : ""}
                            </CardDescription>
                          </CardHeader>
                          <CardContent className="space-y-3 pt-3">
                            <div className={cn("grid grid-cols-1 gap-3", legs.length >= 3 ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
                              {legs.map((lg, lIdx) =>
                                lg ? (
                                  <div key={lIdx} className="rounded-lg border border-border/70 bg-secondary/25 p-2.5">
                                    <div className="mb-1 flex items-center justify-between text-xs font-bold">
                                      <span>
                                        {lIdx + 1}. {lg.origin} ⇄ {lg.destination}
                                      </span>
                                      <span className={lIdx === 0 ? "text-emerald-300" : "text-sky-300"}>
                                        {formatCurrency(lg.price, lg.currency || combo.currency)}
                                      </span>
                                    </div>
                                    <p className="mb-2 text-[11px] text-muted-foreground">
                                      {formatDateBR(lg.departure_date)} · {lg.airlines}
                                    </p>
                                    <FlightProviderLinks flight={lg} compact={true} showWhatsApp={false} />
                                  </div>
                                ) : null
                              )}
                            </div>

                            {((combo.ground_tips && combo.ground_tips.length > 0) || combo.google_multicity_link) && (
                              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2 text-[11px]">
                                <div className="flex flex-wrap gap-1.5">
                                  {(combo.ground_tips || []).map((tip, tIdx) => (
                                    <span
                                      key={tIdx}
                                      className="inline-flex items-center gap-1 rounded border border-sky-500/35 bg-sky-500/10 px-2 py-0.5 text-[10px] text-sky-200"
                                    >
                                      <TrainFront className="h-3 w-3 text-sky-400" />
                                      {tip.from}⇄{tip.to}: {tip.mode} (~{formatBRL(tip.est_cost_brl)})
                                    </span>
                                  ))}
                                </div>
                                {combo.google_multicity_link && (
                                  <a
                                    href={combo.google_multicity_link}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-0.5 text-[10px] font-semibold text-indigo-200 hover:bg-indigo-500/25"
                                  >
                                    Google Multi-City
                                    <ExternalLink className="h-2.5 w-2.5" />
                                  </a>
                                )}
                              </div>
                            )}
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* OPEN-JAW MULTI-CITY COMBOS */}
              {advState && advState.open_jaw_combos.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="flex items-center gap-2 text-sm font-bold text-foreground">
                      <Route className="h-4 w-4 text-indigo-400" />
                      Combos Multi-Trecho / Open-Jaw ({advState.open_jaw_combos.length})
                    </h3>
                    <span className="text-xs text-muted-foreground">
                      Chegue por uma cidade, volte por outra — sem pagar deslocamento de retorno
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    {advState.open_jaw_combos.map((oj, idx) => (
                      <Card
                        key={`${oj.origin}-${oj.city_in}-${oj.city_out}-${oj.departure_date}-${idx}`}
                        className="border-indigo-500/40 bg-card/90"
                      >
                        <CardHeader className="border-b border-border/50 pb-3">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <CardTitle className="flex flex-wrap items-center gap-1.5 text-sm">
                              <span>{getAirportMeta(oj.origin).flag} {oj.origin}</span>
                              <span>➔</span>
                              <Badge variant="emerald">{getAirportMeta(oj.city_in).flag} {oj.city_in}</Badge>
                              <span className="text-muted-foreground">//</span>
                              <Badge variant="sky">{getAirportMeta(oj.city_out).flag} {oj.city_out}</Badge>
                              <span>➔</span>
                              <span>{getAirportMeta(oj.origin).flag} {oj.origin}</span>
                            </CardTitle>
                            <div className="flex items-center gap-2">
                              {oj.savings_vs_roundtrip > 0 && (
                                <Badge variant="emerald" className="text-[11px]">
                                  Economiza {formatCurrency(oj.savings_vs_roundtrip, oj.currency)}
                                </Badge>
                              )}
                              <span className="text-lg font-extrabold text-indigo-200">
                                {formatCurrency(oj.total_price, oj.currency)}
                              </span>
                            </div>
                          </div>
                          <CardDescription className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                            <span>
                              Ida {formatDateBR(oj.departure_date)} · Volta {formatDateBR(oj.return_date)}
                            </span>
                            {oj.links_validated && (
                              <Badge variant="outline" className="border-emerald-500/40 text-[10px] text-emerald-300">
                                Multi-City Validado
                              </Badge>
                            )}
                          </CardDescription>
                        </CardHeader>

                        <CardContent className="space-y-3 pt-3">
                          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                            <div className="rounded-lg border border-border/70 bg-secondary/25 p-2.5 text-xs">
                              <div className="flex justify-between font-bold">
                                <span>Ida: {oj.outbound.origin} ➔ {oj.outbound.destination}</span>
                                <span className="text-emerald-300">
                                  {formatCurrency(oj.outbound.price, oj.currency)}
                                </span>
                              </div>
                              <p className="mt-1 text-[11px] text-muted-foreground">
                                {formatDateBR(oj.outbound.departure_date)} · {oj.outbound.airlines}
                              </p>
                            </div>
                            <div className="rounded-lg border border-border/70 bg-secondary/25 p-2.5 text-xs">
                              <div className="flex justify-between font-bold">
                                <span>Volta: {oj.inbound.origin} ➔ {oj.inbound.destination}</span>
                                <span className="text-sky-300">
                                  {formatCurrency(oj.inbound.price, oj.currency)}
                                </span>
                              </div>
                              <p className="mt-1 text-[11px] text-muted-foreground">
                                {formatDateBR(oj.inbound.departure_date)} · {oj.inbound.airlines}
                              </p>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <a
                              href={oj.google_multicity_link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-semibold text-primary-foreground shadow-sm transition hover:bg-primary/90"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Abrir no Google Flights Multi-Trecho
                            </a>
                            <a
                              href={oj.kayak_multicity_link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/30"
                            >
                              <ExternalLink className="h-3.5 w-3.5" />
                              Abrir no Kayak Multi-Trecho
                            </a>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
