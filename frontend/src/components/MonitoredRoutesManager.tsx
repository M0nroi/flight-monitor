import { useMemo, useState } from "react";
import {
  ArrowRight,
  CalendarSearch,
  Check,
  Edit3,
  Eye,
  GitBranch,
  Layers,
  Loader2,
  MapPinned,
  Plus,
  Radar,
  Save,
  Trash2,
  X,
} from "lucide-react";
import { AirportCombobox, type ComboboxOption } from "@/components/AirportCombobox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { getAirportMeta, GLOBAL_AIRPORTS } from "@/lib/airports";
import type { AppConfig, DestinationConfig, OverviewMap } from "@/lib/types";
import { cn, formatBRL } from "@/lib/utils";

export interface BulkDestinationPayload {
  action: "add_many" | "update" | "remove";
  destinations?: DestinationConfig[];
  codes?: string[];
  auto_analyze?: boolean;
  months_ahead?: number;
}

export interface BatchAnalyzePayload {
  destinations: string[];
  origins?: string[];
  months_ahead: number;
  max_jumps?: number;
  include_direct_18m: boolean;
  include_jumps: boolean;
}

interface MonitoredRoutesManagerProps {
  config: AppConfig | null;
  overview: OverviewMap;
  isBusy: boolean;
  onBulkManage: (payload: BulkDestinationPayload) => Promise<void> | void;
  onAnalyzeBatch: (payload: BatchAnalyzePayload) => Promise<void> | void;
  onOpenDetail: (destCode: string) => void;
}

const ROUTE_PACKS: { label: string; codes: string[] }[] = [
  { label: "Portugal", codes: ["LIS", "OPO", "FAO"] },
  { label: "Espanha", codes: ["MAD", "BCN", "SVQ", "AGP"] },
  { label: "Itália", codes: ["FCO", "MXP", "VCE"] },
  { label: "França / UK", codes: ["CDG", "ORY", "LHR"] },
  { label: "EUA", codes: ["MIA", "MCO", "JFK"] },
  { label: "América do Sul", codes: ["SCL", "EZE", "MVD", "LIM"] },
];

const QUICK_ORIGINS = ["GRU", "VCP", "GIG", "BSB", "CNF", "REC", "POA"];

export function MonitoredRoutesManager({
  config,
  overview,
  isBusy,
  onBulkManage,
  onAnalyzeBatch,
  onOpenDetail,
}: MonitoredRoutesManagerProps) {
  const sCfg = config?.search;
  const destinations = sCfg?.destinations || [];
  const defaultOrigins = useMemo(
    () => (sCfg?.origins && sCfg.origins.length > 0 ? sCfg.origins : [sCfg?.origin || "GRU"]).map((o) => o.toUpperCase()),
    [sCfg]
  );

  // Estado do adicionador de múltiplas rotas
  const [queueCodes, setQueueCodes] = useState<string[]>([]);
  const [newOrigins, setNewOrigins] = useState<string[]>(defaultOrigins);
  const [newMinStay, setNewMinStay] = useState<number>(sCfg?.default_min_stay_days ?? 7);
  const [newMaxStay, setNewMaxStay] = useState<number>(sCfg?.default_max_stay_days ?? 12);
  const [newAlertPrice, setNewAlertPrice] = useState<string>("");
  const [newMaxJumps, setNewMaxJumps] = useState<number>(sCfg?.smart_routing?.max_jumps ?? 1);
  const [newPrefHubs, setNewPrefHubs] = useState<string>("");
  const [autoAnalyzeOnAdd, setAutoAnalyzeOnAdd] = useState<boolean>(true);
  const [horizonMonths, setHorizonMonths] = useState<number>(18);
  const [submitting, setSubmitting] = useState<boolean>(false);

  // Seleção em lote para análise automática
  const [checkedCodes, setCheckedCodes] = useState<string[]>([]);
  const [batchJumps, setBatchJumps] = useState<number>(sCfg?.smart_routing?.max_jumps ?? 1);

  // Edição individual inline de uma rota
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    originsText: string;
    minStay: number;
    maxStay: number;
    tripType: string;
    alertPrice: string;
    maxJumps: number;
    prefHubsText: string;
  } | null>(null);

  const monitoredSet = useMemo(
    () => new Set(destinations.map((d) => d.code.toUpperCase())),
    [destinations]
  );

  const airportOptions = useMemo<ComboboxOption[]>(() => {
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
  }, [monitoredSet, overview]);

  const addToQueue = (code: string) => {
    const u = code.trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(u)) return;
    setQueueCodes((prev) => (prev.includes(u) ? prev : [...prev, u]));
  };

  const addPackToQueue = (codes: string[]) => {
    setQueueCodes((prev) => Array.from(new Set([...prev, ...codes.map((c) => c.toUpperCase())])));
  };

  const toggleNewOrigin = (code: string) => {
    const u = code.toUpperCase();
    setNewOrigins((prev) => {
      if (prev.includes(u)) return prev.length > 1 ? prev.filter((x) => x !== u) : prev;
      return [...prev, u];
    });
  };

  const handleAddMany = async () => {
    if (queueCodes.length === 0 || submitting) return;
    setSubmitting(true);
    try {
      const parsedHubs = newPrefHubs
        .split(/[,;\s]+/)
        .map((x) => x.trim().toUpperCase())
        .filter((x) => /^[A-Z]{3}$/.test(x));
      const payloadDests: DestinationConfig[] = queueCodes.map((code) => {
        const meta = getAirportMeta(code);
        return {
          code,
          name: meta.country !== "Internacional" ? `${meta.city}, ${meta.country}` : code,
          origins: newOrigins.length > 0 ? newOrigins : defaultOrigins,
          alert_price_threshold: newAlertPrice ? Number(newAlertPrice) : meta.suggestedAlertPrice,
          trip_type: "round-trip",
          min_stay_days: newMinStay,
          max_stay_days: Math.max(newMinStay, newMaxStay),
          max_jumps: newMaxJumps,
          preferred_hubs: parsedHubs,
        };
      });
      await onBulkManage({
        action: "add_many",
        destinations: payloadDests,
        auto_analyze: autoAnalyzeOnAdd,
        months_ahead: horizonMonths,
      });
      setQueueCodes([]);
      setNewAlertPrice("");
    } finally {
      setSubmitting(false);
    }
  };

  const startEdit = (d: DestinationConfig) => {
    const ov = overview[d.code.toUpperCase()];
    const curOrigs = d.origins || ov?.origins || defaultOrigins;
    setEditingCode(d.code.toUpperCase());
    setEditDraft({
      originsText: curOrigs.join(", "),
      minStay: d.min_stay_days ?? ov?.min_stay_days ?? 7,
      maxStay: d.max_stay_days ?? ov?.max_stay_days ?? 12,
      tripType: d.trip_type || ov?.trip_type || "round-trip",
      alertPrice: d.alert_price_threshold ? String(d.alert_price_threshold) : "",
      maxJumps: d.max_jumps ?? ov?.max_jumps ?? sCfg?.smart_routing?.max_jumps ?? 1,
      prefHubsText: (d.preferred_hubs || ov?.preferred_hubs || []).join(", "),
    });
  };

  const saveEdit = async (d: DestinationConfig, reanalyze = false) => {
    if (!editDraft || submitting) return;
    setSubmitting(true);
    try {
      const origs = editDraft.originsText
        .split(/[,;\s]+/)
        .map((x) => x.trim().toUpperCase())
        .filter((x) => /^[A-Z]{3}$/.test(x));
      const hubs = editDraft.prefHubsText
        .split(/[,;\s]+/)
        .map((x) => x.trim().toUpperCase())
        .filter((x) => /^[A-Z]{3}$/.test(x));
      await onBulkManage({
        action: "update",
        destinations: [
          {
            code: d.code.toUpperCase(),
            name: d.name,
            origins: origs.length > 0 ? origs : defaultOrigins,
            trip_type: editDraft.tripType,
            min_stay_days: Math.max(1, editDraft.minStay),
            max_stay_days: Math.max(editDraft.minStay, editDraft.maxStay),
            alert_price_threshold: editDraft.alertPrice ? Number(editDraft.alertPrice) : null,
            max_jumps: Math.max(1, Math.min(3, editDraft.maxJumps)),
            preferred_hubs: hubs,
          },
        ],
        auto_analyze: reanalyze,
        months_ahead: horizonMonths,
      });
      setEditingCode(null);
      setEditDraft(null);
    } finally {
      setSubmitting(false);
    }
  };

  const toggleCheck = (code: string) => {
    const u = code.toUpperCase();
    setCheckedCodes((prev) => (prev.includes(u) ? prev.filter((x) => x !== u) : [...prev, u]));
  };

  const allChecked = destinations.length > 0 && checkedCodes.length === destinations.length;

  return (
    <div className="space-y-5">
      {/* 1. ADICIONADOR DE MÚLTIPLAS ROTAS COM ANÁLISE AUTOMÁTICA */}
      <Card className="border-emerald-500/35 bg-gradient-to-br from-emerald-950/20 via-card to-indigo-950/20 shadow-lg">
        <CardHeader className="border-b border-border/60 pb-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
                <Plus className="h-4 w-4 text-emerald-400" />
                Adicionar Múltiplas Rotas ao Monitoramento + Análise Automática de Jump
              </CardTitle>
              <CardDescription className="mt-0.5 text-xs">
                Monte um lote de destinos, personalize origens, estadia e número de saltos (1 a 3) e deixe o sistema
                descobrir automaticamente se compensa voar direto ou usar Jump nos próximos {horizonMonths} meses.
              </CardDescription>
            </div>
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/35 bg-background/50 px-2.5 py-1.5 text-xs">
              <Switch checked={autoAnalyzeOnAdd} onCheckedChange={setAutoAnalyzeOnAdd} />
              <span className="font-semibold text-emerald-200">Analisar {horizonMonths}M + Jump automático</span>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-4 pt-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Select Dinâmico de Múltiplos Destinos */}
            <div className="space-y-2.5 lg:col-span-6">
              <AirportCombobox
                label="Escolher Destinos para Adicionar (pode adicionar vários)"
                value={queueCodes[queueCodes.length - 1] || "OPO"}
                options={airportOptions}
                placeholder="Digite cidade, país ou código IATA (ex: Porto, Roma, Londres, Tóquio)..."
                onSelect={(code) => addToQueue(code)}
              />

              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-1 text-[10px] font-bold uppercase text-muted-foreground">Pacotes:</span>
                {ROUTE_PACKS.map((pk) => (
                  <button
                    key={pk.label}
                    type="button"
                    onClick={() => addPackToQueue(pk.codes)}
                    className="rounded-md border border-border bg-secondary/60 px-2 py-0.5 text-[10px] font-semibold text-muted-foreground transition hover:border-emerald-500/50 hover:text-emerald-300"
                  >
                    + {pk.label}
                  </button>
                ))}
              </div>

              {queueCodes.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/8 p-2.5">
                  <span className="text-[11px] font-bold text-emerald-300">Na fila ({queueCodes.length}):</span>
                  {queueCodes.map((c) => {
                    const meta = getAirportMeta(c);
                    const already = monitoredSet.has(c);
                    return (
                      <Badge
                        key={c}
                        variant={already ? "secondary" : "emerald"}
                        className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px]"
                      >
                        <span>{meta.flag}</span>
                        <span className="font-mono">{c}</span>
                        <span className="font-normal">{meta.city}</span>
                        {already && <span className="text-[9px] opacity-75">(já monitorado)</span>}
                        <button
                          type="button"
                          onClick={() => setQueueCodes((prev) => prev.filter((x) => x !== c))}
                          className="ml-0.5 rounded hover:bg-black/25"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </Badge>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Personalização das Novas Rotas */}
            <div className="space-y-3 rounded-xl border border-border/70 bg-background/40 p-3 lg:col-span-6">
              <div>
                <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                  Origens destas rotas
                </span>
                <div className="flex flex-wrap gap-1">
                  {Array.from(new Set([...QUICK_ORIGINS, ...defaultOrigins])).map((orig) => {
                    const active = newOrigins.includes(orig);
                    return (
                      <button
                        key={orig}
                        type="button"
                        onClick={() => toggleNewOrigin(orig)}
                        className={cn(
                          "rounded-md border px-2 py-1 font-mono text-[11px] font-bold transition",
                          active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-secondary/50 text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {orig}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <div>
                  <label className="mb-1 block text-[10px] text-muted-foreground">Estadia mín</label>
                  <Input
                    type="number"
                    min={1}
                    max={90}
                    value={newMinStay}
                    onChange={(e) => setNewMinStay(Math.max(1, Number(e.target.value) || 7))}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-muted-foreground">Estadia máx</label>
                  <Input
                    type="number"
                    min={1}
                    max={120}
                    value={newMaxStay}
                    onChange={(e) => setNewMaxStay(Math.max(newMinStay, Number(e.target.value) || 12))}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-muted-foreground">Teto (R$)</label>
                  <Input
                    type="number"
                    min={500}
                    placeholder="Auto"
                    value={newAlertPrice}
                    onChange={(e) => setNewAlertPrice(e.target.value)}
                    className="h-8 text-xs"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-muted-foreground">Saltos Jump</label>
                  <select
                    value={String(newMaxJumps)}
                    onChange={(e) => setNewMaxJumps(Number(e.target.value) || 1)}
                    className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs font-semibold"
                  >
                    <option value="1">1 (Padrão)</option>
                    <option value="2">Até 2</option>
                    <option value="3">Até 3</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[10px] text-muted-foreground">Horizonte</label>
                  <select
                    value={String(horizonMonths)}
                    onChange={(e) => setHorizonMonths(Number(e.target.value) || 18)}
                    className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs font-semibold"
                  >
                    <option value="6">6M</option>
                    <option value="12">12M</option>
                    <option value="18">18M</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Input
                  value={newPrefHubs}
                  onChange={(e) => setNewPrefHubs(e.target.value.toUpperCase())}
                  placeholder="Hubs prioritários opcionais (ex: MAD, LIS, BCN)"
                  className="h-8 flex-1 font-mono text-xs uppercase"
                />
                <Button
                  type="button"
                  disabled={queueCodes.length === 0 || submitting}
                  onClick={handleAddMany}
                  className="gap-1.5 bg-emerald-600 text-xs font-bold text-white hover:bg-emerald-500"
                >
                  {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
                  Adicionar {queueCodes.length > 0 ? `${queueCodes.length} Rota(s)` : "Rotas"}
                </Button>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 2. PAINEL CONSOLIDADO DE TODAS AS ROTAS MONITORADAS (NORMAL × MELHOR JUMP AUTOMÁTICO) */}
      <Card className="border-border/85 bg-card/90 shadow-lg">
        <CardHeader className="border-b border-border/60 pb-3.5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2 text-sm sm:text-base">
                <MapPinned className="h-4 w-4 text-primary" />
                Rotas Monitoradas ({destinations.length}) — Normal × Melhor Estratégia Jump
              </CardTitle>
              <CardDescription className="mt-0.5 text-xs">
                Veja qual estratégia compensa mais em cada rota, edite origens/saltos individualmente ou analise várias rotas de uma vez.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={String(batchJumps)}
                onChange={(e) => setBatchJumps(Number(e.target.value) || 1)}
                className="h-8 rounded-lg border border-input bg-secondary/60 px-2 text-xs font-semibold"
                title="Saltos para análise em lote"
              >
                <option value="1">1 Salto (Padrão)</option>
                <option value="2">Até 2 Saltos</option>
                <option value="3">Até 3 Saltos</option>
              </select>

              <Button
                variant="outline"
                size="sm"
                onClick={() =>
                  setCheckedCodes(allChecked ? [] : destinations.map((d) => d.code.toUpperCase()))
                }
                className="text-xs"
              >
                {allChecked ? "Desmarcar todas" : "Selecionar todas"}
              </Button>

              <Button
                size="sm"
                disabled={isBusy || destinations.length === 0}
                onClick={() =>
                  onAnalyzeBatch({
                    destinations:
                      checkedCodes.length > 0
                        ? checkedCodes
                        : destinations.map((d) => d.code.toUpperCase()),
                    months_ahead: horizonMonths,
                    max_jumps: batchJumps,
                    include_direct_18m: true,
                    include_jumps: true,
                  })
                }
                className="gap-1.5 bg-indigo-600 text-xs font-bold text-white hover:bg-indigo-500"
              >
                <Radar className={cn("h-3.5 w-3.5", isBusy && "animate-spin")} />
                {checkedCodes.length > 0
                  ? `Analisar ${checkedCodes.length} Selecionada(s) (${horizonMonths}M + Jump)`
                  : `Analisar Todas (${horizonMonths}M + Jump)`}
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="divide-y divide-border/60 p-0">
          {destinations.length === 0 ? (
            <div className="p-10 text-center text-xs text-muted-foreground">
              Nenhuma rota monitorada ainda. Use o seletor acima para adicionar seus primeiros destinos!
            </div>
          ) : (
            destinations.map((d) => {
              const code = d.code.toUpperCase();
              const ov = overview[code];
              const meta = getAirportMeta(code);
              const routeOrigins = d.origins || ov?.origins || defaultOrigins;
              const isChecked = checkedCodes.includes(code);
              const isEditing = editingCode === code;
              const bestStrat = ov?.best_strategy;
              const jumpWins = Boolean(bestStrat && bestStrat.is_cheaper_than_direct);
              const monthsCov = ov?.months_covered ?? 0;

              return (
                <div
                  key={code}
                  className={cn(
                    "p-3.5 transition-colors hover:bg-secondary/20",
                    jumpWins && "bg-emerald-950/12"
                  )}
                >
                  <div className="flex flex-col justify-between gap-3 xl:flex-row xl:items-center">
                    {/* Coluna 1: Checkbox + Rota + Config Individual */}
                    <div className="flex min-w-0 items-start gap-3 xl:w-[30%]">
                      <button
                        type="button"
                        onClick={() => toggleCheck(code)}
                        className={cn(
                          "mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded border transition",
                          isChecked
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border bg-secondary/50 hover:border-primary/60"
                        )}
                        title="Selecionar para análise em lote"
                      >
                        {isChecked && <Check className="h-3.5 w-3.5" />}
                      </button>

                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-base">{meta.flag}</span>
                          <span className="font-mono text-xs font-bold text-indigo-300">
                            {routeOrigins.join("/")}
                          </span>
                          <ArrowRight className="h-3 w-3 text-muted-foreground" />
                          <button
                            type="button"
                            onClick={() => onOpenDetail(code)}
                            className="font-mono text-sm font-extrabold text-foreground hover:text-primary hover:underline"
                          >
                            {code}
                          </button>
                          <span className="truncate text-xs font-semibold text-foreground/90">
                            {d.name.split(",")[0]}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-muted-foreground">
                          <Badge variant="secondary" className="text-[10px]">
                            {d.min_stay_days ?? ov?.min_stay_days ?? 7}–{d.max_stay_days ?? ov?.max_stay_days ?? 12}d
                          </Badge>
                          <Badge variant="outline" className="text-[10px]">
                            Até {d.max_jumps ?? ov?.max_jumps ?? 1} salto(s)
                          </Badge>
                          <Badge variant={monthsCov >= 10 ? "emerald" : "amber"} className="text-[10px]">
                            {monthsCov}/18 meses
                          </Badge>
                          {d.alert_price_threshold && (
                            <span>Teto: {formatBRL(d.alert_price_threshold)}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    {/* Coluna 2: Comparação Clara Normal × Melhor Jump */}
                    <div className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-3">
                      {/* Normal */}
                      <div className="rounded-lg border border-border/60 bg-background/45 px-2.5 py-2">
                        <div className="text-[10px] font-bold uppercase text-muted-foreground">
                          No Normal (Direto)
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-extrabold text-foreground tabular-nums">
                          {ov?.min_price ? formatBRL(ov.min_price, true) : "Sem coleta"}
                        </div>
                        <div className="truncate text-[10px] text-muted-foreground">
                          {ov?.best_month?.month_name
                            ? `Melhor mês: ${ov.best_month.month_name}`
                            : ov?.cheapest_airline || "--"}
                        </div>
                      </div>

                      {/* Melhor Jump */}
                      <div
                        className={cn(
                          "rounded-lg border px-2.5 py-2",
                          jumpWins
                            ? "border-emerald-500/45 bg-emerald-500/10"
                            : "border-border/60 bg-background/45"
                        )}
                      >
                        <div className="flex items-center justify-between text-[10px] font-bold uppercase text-emerald-300">
                          <span className="flex items-center gap-1">
                            <GitBranch className="h-3 w-3" />
                            Melhor Jump
                          </span>
                          {bestStrat && <span>{bestStrat.jumps}s</span>}
                        </div>
                        <div className="mt-0.5 font-mono text-sm font-black text-emerald-300 tabular-nums">
                          {bestStrat ? formatBRL(bestStrat.total_price, true) : "Não garimpado"}
                        </div>
                        <div className="truncate text-[10px] text-muted-foreground">
                          {bestStrat ? `${bestStrat.path_label} (${bestStrat.month_name})` : "Clique em Jump 18M →"}
                        </div>
                      </div>

                      {/* Veredito Automático */}
                      <div className="flex flex-col justify-center rounded-lg border border-border/60 bg-background/45 px-2.5 py-2">
                        <div className="text-[10px] font-bold uppercase text-muted-foreground">
                          Melhor Estratégia
                        </div>
                        {jumpWins && bestStrat ? (
                          <div className="mt-0.5">
                            <Badge variant="emerald" className="text-[10px] font-extrabold">
                              USAR JUMP · -{formatBRL(bestStrat.net_savings)} ({bestStrat.savings_pct}%)
                            </Badge>
                          </div>
                        ) : bestStrat ? (
                          <div className="mt-0.5">
                            <Badge variant="sky" className="text-[10px] font-bold">
                              IR DIRETO (mais barato)
                            </Badge>
                          </div>
                        ) : ov?.min_price ? (
                          <div className="mt-0.5">
                            <Badge variant="amber" className="text-[10px]">
                              Aguardando análise Jump
                            </Badge>
                          </div>
                        ) : (
                          <div className="mt-0.5">
                            <Badge variant="secondary" className="text-[10px]">
                              Aguardando 18M
                            </Badge>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Coluna 3: Ações Individuais da Rota */}
                    <div className="flex flex-wrap items-center gap-1.5 xl:justify-end">
                      <Button
                        variant="outline"
                        size="xs"
                        onClick={() => (isEditing ? setEditingCode(null) : startEdit(d))}
                        title="Personalizar origens, estadia, teto e saltos desta rota"
                      >
                        <Edit3 className="h-3 w-3" />
                        Editar
                      </Button>
                      <Button
                        variant="emerald"
                        size="xs"
                        disabled={isBusy}
                        onClick={() =>
                          onAnalyzeBatch({
                            destinations: [code],
                            origins: routeOrigins,
                            months_ahead: horizonMonths,
                            max_jumps: d.max_jumps ?? ov?.max_jumps ?? batchJumps,
                            include_direct_18m: monthsCov < 10,
                            include_jumps: true,
                          })
                        }
                        title={`Rodar análise automática ${horizonMonths}M + Jump para ${code}`}
                      >
                        <CalendarSearch className="h-3 w-3" />
                        Jump {horizonMonths}M
                      </Button>
                      <Button variant="default" size="xs" onClick={() => onOpenDetail(code)}>
                        <Eye className="h-3 w-3" />
                        Detalhes
                      </Button>
                      <Button
                        variant="ghost"
                        size="xs"
                        onClick={() => onBulkManage({ action: "remove", codes: [code] })}
                        className="text-rose-400 hover:bg-rose-500/15 hover:text-rose-300"
                        title={`Remover ${code}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>

                  {/* Painel Inline de Edição Individual da Rota */}
                  {isEditing && editDraft && (
                    <div className="mt-3 rounded-xl border border-indigo-500/40 bg-indigo-950/20 p-3 text-xs">
                      <div className="mb-2 flex items-center justify-between font-bold text-indigo-200">
                        <span className="flex items-center gap-1.5">
                          <Layers className="h-3.5 w-3.5" />
                          Personalizar Rota Individual: {code} ({d.name})
                        </span>
                        <button type="button" onClick={() => setEditingCode(null)} className="text-muted-foreground hover:text-foreground">
                          <X className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
                        <div>
                          <label className="mb-1 block text-[10px] text-muted-foreground">Origens (vírgula)</label>
                          <Input
                            value={editDraft.originsText}
                            onChange={(e) => setEditDraft({ ...editDraft, originsText: e.target.value.toUpperCase() })}
                            placeholder="GRU, VCP"
                            className="h-8 font-mono text-xs uppercase"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] text-muted-foreground">Estadia mín (d)</label>
                          <Input
                            type="number"
                            min={1}
                            value={editDraft.minStay}
                            onChange={(e) => setEditDraft({ ...editDraft, minStay: Math.max(1, Number(e.target.value) || 7) })}
                            className="h-8 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] text-muted-foreground">Estadia máx (d)</label>
                          <Input
                            type="number"
                            min={1}
                            value={editDraft.maxStay}
                            onChange={(e) => setEditDraft({ ...editDraft, maxStay: Math.max(editDraft.minStay, Number(e.target.value) || 12) })}
                            className="h-8 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] text-muted-foreground">Teto Alerta (R$)</label>
                          <Input
                            type="number"
                            min={0}
                            value={editDraft.alertPrice}
                            onChange={(e) => setEditDraft({ ...editDraft, alertPrice: e.target.value })}
                            className="h-8 text-xs"
                          />
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] text-muted-foreground">Máx. Saltos Jump</label>
                          <select
                            value={String(editDraft.maxJumps)}
                            onChange={(e) => setEditDraft({ ...editDraft, maxJumps: Number(e.target.value) || 1 })}
                            className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs font-bold"
                          >
                            <option value="1">1 Salto (Padrão)</option>
                            <option value="2">Até 2 Saltos</option>
                            <option value="3">Até 3 Saltos</option>
                          </select>
                        </div>
                        <div>
                          <label className="mb-1 block text-[10px] text-muted-foreground">Hubs desta rota</label>
                          <Input
                            value={editDraft.prefHubsText}
                            onChange={(e) => setEditDraft({ ...editDraft, prefHubsText: e.target.value.toUpperCase() })}
                            placeholder="Auto (ex: MAD, LIS)"
                            className="h-8 font-mono text-xs uppercase"
                          />
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap justify-end gap-2">
                        <Button variant="outline" size="xs" onClick={() => setEditingCode(null)}>
                          Cancelar
                        </Button>
                        <Button variant="default" size="xs" disabled={submitting} onClick={() => saveEdit(d, false)}>
                          <Save className="h-3 w-3" />
                          Salvar Rota
                        </Button>
                        <Button variant="emerald" size="xs" disabled={submitting} onClick={() => saveEdit(d, true)}>
                          <Radar className="h-3 w-3" />
                          Salvar & Recalcular Jump
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </CardContent>
      </Card>
    </div>
  );
}
