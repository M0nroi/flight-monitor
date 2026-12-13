import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Award,
  Check,
  Coins,
  Copy,
  ExternalLink,
  Gift,
  GitBranch,
  Globe2,
  Loader2,
  Luggage,
  MapPin,
  Plane,
  Radar,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  TrendingDown,
} from "lucide-react";
import { FlightProviderLinks } from "@/components/FlightProviderLinks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { getAirportMeta } from "@/lib/airports";
import type {
  ClientConsolidatedResponse,
  ClientRouteIntelligence,
  CurrencyArbitrageResponse,
  IntelligenceConfig,
} from "@/lib/types";
import { cn, formatBRL, formatCurrency, formatDateBR } from "@/lib/utils";

interface ClientHubViewProps {
  data: ClientConsolidatedResponse | null;
  loading: boolean;
  strategiesBusy: boolean;
  onRefresh: () => void;
  onSaveIntelligenceConfig: (next: Partial<IntelligenceConfig>) => Promise<void> | void;
  onOpenDestinationDetail: (destCode: string) => void;
  onScanDestJump: (destCode: string, targetYearMonth?: string) => void;
}

const CPM_LABELS: Record<string, string> = {
  smiles: "Smiles (R$/1k)",
  latam_pass: "LATAM Pass (R$/1k)",
  tudoazul: "Azul (R$/1k)",
  iberia_avios: "Iberia Avios (R$/1k)",
  tap_miles_go: "TAP Miles&Go (R$/1k)",
  aadvantage: "AAdvantage (R$/1k)",
};

export function ClientHubView({
  data,
  loading,
  strategiesBusy,
  onRefresh,
  onSaveIntelligenceConfig,
  onOpenDestinationDetail,
  onScanDestJump,
}: ClientHubViewProps) {
  const routes = data?.routes || [];
  const [selectedCode, setSelectedCode] = useState<string>("");
  const [winnerFilter, setWinnerFilter] = useState<"all" | "miles" | "jump" | "direct">("all");
  const [showCalibrator, setShowCalibrator] = useState(false);
  const [savingIntel, setSavingIntel] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Estado local do calibrador de milheiro / IOF / Bagagem All-In
  const [cpmDraft, setCpmDraft] = useState<Record<string, number>>({});
  const [bonusDraft, setBonusDraft] = useState<number>(80);
  const [spreadDraft, setSpreadDraft] = useState<number>(2.2);
  const [allInDraft, setAllInDraft] = useState<boolean>(true);

  // Estado do teste ao vivo de arbitragem de moeda (POS)
  const [arbLoading, setArbLoading] = useState(false);
  const [arbResult, setArbResult] = useState<CurrencyArbitrageResponse | null>(null);
  const [arbError, setArbError] = useState<string | null>(null);

  useEffect(() => {
    if (data?.intelligence_config) {
      setCpmDraft({ ...data.intelligence_config.miles_cpm });
      setBonusDraft(data.intelligence_config.transfer_bonus_pct);
      setSpreadDraft(data.intelligence_config.fx_spread_iof_pct);
      setAllInDraft(data.intelligence_config.include_baggage_all_in);
    }
  }, [data?.intelligence_config]);

  useEffect(() => {
    if (routes.length > 0 && (!selectedCode || !routes.some((r) => r.code === selectedCode))) {
      setSelectedCode(routes[0].code);
    }
  }, [routes, selectedCode]);

  const activeRoute: ClientRouteIntelligence | null = useMemo(
    () => routes.find((r) => r.code === selectedCode) || routes[0] || null,
    [routes, selectedCode]
  );

  const filteredRoutes = useMemo(() => {
    if (winnerFilter === "all") return routes;
    return routes.filter((r) => r.winner.strategy === winnerFilter);
  }, [routes, winnerFilter]);

  const handleCopyProposal = async (route: ClientRouteIntelligence) => {
    try {
      await navigator.clipboard.writeText(route.proposal_whatsapp_text);
      setCopiedCode(route.code);
      setTimeout(() => setCopiedCode(null), 2500);
    } catch {
      // Fallback para browsers sem clipboard permission
      window.prompt("Copie a proposta formatada para WhatsApp:", route.proposal_whatsapp_text);
    }
  };

  const handleSaveCalibrator = async () => {
    setSavingIntel(true);
    try {
      await onSaveIntelligenceConfig({
        miles_cpm: cpmDraft,
        transfer_bonus_pct: bonusDraft,
        fx_spread_iof_pct: spreadDraft,
        include_baggage_all_in: allInDraft,
      });
      setShowCalibrator(false);
    } finally {
      setSavingIntel(false);
    }
  };

  const handleRunCurrencyArbitrage = async (route: ClientRouteIntelligence) => {
    if (!route.departure_date) {
      setArbError("Esta rota ainda não tem data de referência salva. Faça uma varredura de 18M primeiro.");
      return;
    }
    setArbLoading(true);
    setArbError(null);
    setArbResult(null);
    try {
      const res = await fetch("/api/intelligence/currency-arbitrage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          origin: route.origin,
          destination: route.code,
          departure_date: route.departure_date,
          return_date: route.return_date,
          fx_spread_iof_pct: spreadDraft,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        setArbError(err.detail || "Falha ao consultar arbitragem de moeda.");
        return;
      }
      setArbResult(await res.json());
    } catch {
      setArbError("Erro de conexão ao consultar lojas internacionais.");
    } finally {
      setArbLoading(false);
    }
  };

  if (loading && !data) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-20 text-sm text-muted-foreground">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
        Consolidando Normal × Jump × Milhas (Preço Real All-In)...
      </div>
    );
  }

  if (!data || routes.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          Nenhum destino monitorado encontrado ainda. Adicione rotas em <strong>Rotas Monitoradas</strong> para ativar a Central do Cliente.
        </CardContent>
      </Card>
    );
  }

  const sp = data.search_profile;
  const sm = data.summary;
  const paxCount = Math.max(1, sp.adults + sp.children);

  return (
    <div className="space-y-5">
      {/* 1. CABEÇALHO EXECUTIVO + KPIs CONSOLIDADOS */}
      <Card className="border-indigo-500/35 bg-gradient-to-br from-indigo-950/35 via-card to-emerald-950/25 shadow-xl">
        <CardHeader className="border-b border-border/60 pb-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="flex flex-wrap items-center gap-2 text-base sm:text-lg">
                <Sparkles className="h-5 w-5 text-emerald-400" />
                Central Inteligente do Cliente
                <Badge variant="emerald" className="text-[10px] font-bold">
                  Normal × Jump × Milhas (All-In)
                </Badge>
              </CardTitle>
              <CardDescription className="mt-1 text-xs">
                Decisão consolidada em tempo real para{" "}
                <strong>
                  {sp.adults} adulto(s){sp.children > 0 ? ` + ${sp.children} criança(s)` : ""}
                </strong>
                ,{" "}
                <strong>
                  {sp.carry_on_bags} mão + {sp.checked_bags} despachada(s)
                </strong>{" "}
                — comparando preço real com bagagem inclusa, saltos estratégicos, milhas e stopovers grátis.
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowCalibrator((v) => !v)}
                className="gap-1.5 text-xs"
              >
                <SlidersHorizontal className="h-3.5 w-3.5 text-amber-400" />
                Calibrar Milheiro & Bagagem
              </Button>
              <Button variant="secondary" size="sm" onClick={onRefresh} className="gap-1.5 text-xs">
                <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
                Atualizar
              </Button>
            </div>
          </div>
        </CardHeader>

        {/* Painel recolhível de calibração de milheiro, bônus, IOF e bagagem All-In */}
        {showCalibrator && (
          <div className="border-b border-border/60 bg-background/55 px-4 py-4 sm:px-6">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-foreground">
                Calibração Personalizada (Custo do Milheiro, Bônus de Transferência e Malas All-In)
              </span>
              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <span className="text-muted-foreground">Somar taxa estimada de malas despachadas (All-In)</span>
                <Switch checked={allInDraft} onCheckedChange={setAllInDraft} />
              </label>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {Object.entries(CPM_LABELS).map(([k, label]) => (
                <div key={k} className="min-w-0">
                  <label className="mb-1 block truncate text-[10px] font-semibold text-muted-foreground">{label}</label>
                  <Input
                    type="number"
                    step="0.5"
                    min={5}
                    max={250}
                    value={cpmDraft[k] ?? 20}
                    onChange={(e) => setCpmDraft({ ...cpmDraft, [k]: Number(e.target.value) || 0 })}
                    className="h-8 font-mono text-xs"
                  />
                </div>
              ))}
            </div>

            <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
              <div className="grid w-full grid-cols-2 gap-3 sm:w-auto sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                    Bônus Transferência (%)
                  </label>
                  <Input
                    type="number"
                    min={0}
                    max={150}
                    value={bonusDraft}
                    onChange={(e) => setBonusDraft(Number(e.target.value) || 0)}
                    className="h-8 w-full font-mono text-xs sm:w-36"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[10px] font-semibold text-muted-foreground">
                    IOF + Spread FX (%)
                  </label>
                  <Input
                    type="number"
                    step="0.1"
                    min={0}
                    max={15}
                    value={spreadDraft}
                    onChange={(e) => setSpreadDraft(Number(e.target.value) || 0)}
                    className="h-8 w-full font-mono text-xs sm:w-36"
                  />
                </div>
              </div>
              <Button variant="emerald" size="sm" disabled={savingIntel} onClick={handleSaveCalibrator}>
                <Save className="h-3.5 w-3.5" />
                {savingIntel ? "Recalculando..." : "Salvar & Recalcular Tudo"}
              </Button>
            </div>
          </div>
        )}

        {/* KPIs Consolidados */}
        <CardContent className="grid grid-cols-2 gap-3 pt-4 lg:grid-cols-4">
          <div className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 p-3">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-emerald-300">
              <Award className="h-3.5 w-3.5" />
              Maior Economia Real
            </div>
            <div className="mt-1 font-mono text-xl font-black text-emerald-300 tabular-nums">
              {sm.max_savings_brl > 0 ? formatBRL(sm.max_savings_brl) : "--"}
            </div>
            <div className="mt-0.5 truncate text-[11px] text-emerald-200/80">
              {sm.best_opportunity
                ? `${sm.best_opportunity.code} · ${sm.best_opportunity.label}`
                : "Analisando oportunidades"}
            </div>
          </div>

          <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-3">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-amber-300">
              <Coins className="h-3.5 w-3.5" />
              Milhas Vencem
            </div>
            <div className="mt-1 font-mono text-xl font-black text-amber-300 tabular-nums">
              {sm.wins_miles} / {sm.total_routes}
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              Destinos onde emitir pontos bate o dinheiro
            </div>
          </div>

          <div className="rounded-xl border border-sky-500/35 bg-sky-500/10 p-3">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-sky-300">
              <GitBranch className="h-3.5 w-3.5" />
              Jump Vence (All-In)
            </div>
            <div className="mt-1 font-mono text-xl font-black text-sky-300 tabular-nums">
              {sm.wins_jump} / {sm.total_routes}
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              Rotas via Hub mais baratas com malas
            </div>
          </div>

          <div className="rounded-xl border border-indigo-500/35 bg-indigo-500/10 p-3">
            <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase text-indigo-300">
              <Luggage className="h-3.5 w-3.5" />
              Modo Preço Real
            </div>
            <div className="mt-1 text-base font-black text-foreground">
              {data.intelligence_config.include_baggage_all_in ? "All-In (c/ Malas)" : "Tarifa Base"}
            </div>
            <div className="mt-0.5 text-[11px] text-muted-foreground">
              Bônus {data.intelligence_config.transfer_bonus_pct}% · IOF/FX {data.intelligence_config.fx_spread_iof_pct}%
            </div>
          </div>
        </CardContent>
      </Card>

      {/* 2. SELETOR RÁPIDO DE DESTINO + DOSSIÊ 3-EM-1 (NORMAL × JUMP × MILHAS) */}
      <div className="flex flex-wrap items-center gap-1.5">
        {routes.map((r) => {
          const meta = getAirportMeta(r.code);
          const isActive = activeRoute?.code === r.code;
          const badgeTone =
            r.winner.strategy === "miles"
              ? "text-amber-300"
              : r.winner.strategy === "jump"
              ? "text-emerald-300"
              : "text-indigo-300";
          return (
            <button
              key={r.code}
              type="button"
              onClick={() => {
                setSelectedCode(r.code);
                setArbResult(null);
                setArbError(null);
              }}
              className={cn(
                "flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-bold transition-all",
                isActive
                  ? "border-primary bg-primary/20 text-foreground ring-1 ring-primary/50"
                  : "border-border/80 bg-card/70 text-muted-foreground hover:border-border hover:text-foreground"
              )}
            >
              <span>{meta.flag}</span>
              <span className="font-mono">{r.code}</span>
              <span className={cn("text-[10px] font-extrabold uppercase", badgeTone)}>
                {r.winner.strategy === "miles" ? "Milhas" : r.winner.strategy === "jump" ? "Jump" : "Direto"}
              </span>
            </button>
          );
        })}
      </div>

      {activeRoute && (
        <Card className="border-border/80 bg-card/90 shadow-xl">
          <CardHeader className="border-b border-border/60 pb-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xl">{getAirportMeta(activeRoute.code).flag}</span>
                  <CardTitle className="text-base sm:text-lg">
                    {activeRoute.origin} ⇄ {activeRoute.name} ({activeRoute.code})
                  </CardTitle>
                  <Badge
                    variant={
                      activeRoute.winner.strategy === "miles"
                        ? "amber"
                        : activeRoute.winner.strategy === "jump"
                        ? "emerald"
                        : "default"
                    }
                    className="text-[11px] font-bold"
                  >
                    🏆 {activeRoute.winner.label}
                    {activeRoute.winner.savings_vs_direct_brl > 0
                      ? ` (-${formatBRL(activeRoute.winner.savings_vs_direct_brl)} / -${activeRoute.winner.savings_vs_direct_pct}%)`
                      : ""}
                  </Badge>
                </div>
                <CardDescription className="mt-1 text-xs">
                  Melhor mês mapeado: <strong>{activeRoute.best_month_name || "--"}</strong>
                  {activeRoute.departure_date
                    ? ` (Ida ${formatDateBR(activeRoute.departure_date)}${
                        activeRoute.return_date ? ` ➔ Volta ${formatDateBR(activeRoute.return_date)}` : ""
                      })`
                    : ""}{" "}
                  · Cobertura {activeRoute.months_covered}/18 meses
                </CardDescription>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="emerald"
                  size="sm"
                  onClick={() => handleCopyProposal(activeRoute)}
                  className="gap-1.5 text-xs font-bold"
                >
                  {copiedCode === activeRoute.code ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedCode === activeRoute.code ? "Proposta Copiada!" : "Copiar Proposta WhatsApp"}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => onOpenDestinationDetail(activeRoute.code)}
                  className="gap-1.5 text-xs"
                >
                  <MapPin className="h-3.5 w-3.5" />
                  Abrir Grade 18M
                </Button>
              </div>
            </div>
          </CardHeader>

          <CardContent className="space-y-4 pt-4">
            {/* 3 PILARES LADO A LADO: NORMAL × JUMP × MILHAS */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
              {/* PILAR 1: VOO NORMAL (DIRETO) ALL-IN */}
              <div
                className={cn(
                  "flex flex-col justify-between gap-3 rounded-2xl border p-4",
                  activeRoute.winner.strategy === "direct"
                    ? "border-indigo-400/70 bg-indigo-500/12 ring-1 ring-indigo-400/30"
                    : "border-border/80 bg-secondary/20"
                )}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-indigo-300">
                      <Plane className="h-3.5 w-3.5" />
                      1. Voo Normal (Direto)
                    </span>
                    {activeRoute.winner.strategy === "direct" && (
                      <Badge variant="default" className="text-[10px] font-bold">
                        MAIS BARATO
                      </Badge>
                    )}
                  </div>

                  <div>
                    <div className="font-mono text-2xl font-black text-foreground tabular-nums">
                      {activeRoute.direct.all_in_price_brl ? formatBRL(activeRoute.direct.all_in_price_brl) : "--"}
                    </div>
                    <div className="text-[11px] text-muted-foreground">
                      {activeRoute.direct.all_in_price_brl
                        ? `${formatBRL(activeRoute.direct.all_in_price_brl / paxCount)}/pessoa (All-In)`
                        : "Sem dados ainda"}
                    </div>
                  </div>

                  {activeRoute.direct.baggage && activeRoute.direct.baggage.estimated_checked_bag_fee_brl > 0 && (
                    <div className="rounded-lg border border-border/60 bg-background/50 p-2 text-[11px]">
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Tarifa anunciada:</span>
                        <span className="font-mono font-semibold">{formatBRL(activeRoute.direct.base_price_brl)}</span>
                      </div>
                      <div className="flex justify-between text-amber-300">
                        <span>+ Malas despachadas (est.):</span>
                        <span className="font-mono font-semibold">
                          +{formatBRL(activeRoute.direct.baggage.estimated_checked_bag_fee_brl)}
                        </span>
                      </div>
                      <div className="mt-1 text-[10px] text-muted-foreground">
                        {activeRoute.direct.baggage.bag_fee_reason}
                      </div>
                    </div>
                  )}

                  <div className="text-[11px] text-muted-foreground">
                    Cia: <strong className="text-foreground">{activeRoute.direct.airline || "--"}</strong> ·{" "}
                    {activeRoute.decision?.label || "Monitoramento ativo"}
                  </div>
                </div>

                {activeRoute.direct.google_link && (
                  <FlightProviderLinks
                    flight={{
                      origin: activeRoute.origin,
                      destination: activeRoute.code,
                      price: activeRoute.direct.base_price_brl || 0,
                      departure_date: activeRoute.departure_date || "",
                      return_date: activeRoute.return_date || null,
                      provider: activeRoute.direct.provider || "Google Flights",
                      google_link: activeRoute.direct.google_link || undefined,
                      kiwi_link: activeRoute.direct.kiwi_link || undefined,
                      skyscanner_link: activeRoute.direct.skyscanner_link || undefined,
                      kayak_link: activeRoute.direct.kayak_link || undefined,
                      provider_link: activeRoute.direct.provider_link || undefined,
                      adults: sp.adults,
                      children: sp.children,
                      carry_on_bags: sp.carry_on_bags,
                      checked_bags: sp.checked_bags,
                    }}
                    compact
                    showWhatsApp={false}
                  />
                )}
              </div>

              {/* PILAR 2: MELHOR ESTRATÉGIA JUMP ALL-IN */}
              <div
                className={cn(
                  "flex flex-col justify-between gap-3 rounded-2xl border p-4",
                  activeRoute.winner.strategy === "jump"
                    ? "border-emerald-400/70 bg-emerald-500/12 ring-1 ring-emerald-400/30"
                    : "border-border/80 bg-secondary/20"
                )}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-300">
                      <GitBranch className="h-3.5 w-3.5" />
                      2. Estratégia Jump (All-In)
                    </span>
                    {activeRoute.winner.strategy === "jump" && (
                      <Badge variant="emerald" className="text-[10px] font-bold">
                        CAMPEÃ
                      </Badge>
                    )}
                  </div>

                  {activeRoute.jump ? (
                    <>
                      <div>
                        <div className="font-mono text-2xl font-black text-emerald-300 tabular-nums">
                          {formatBRL(activeRoute.jump.all_in_price_brl)}
                        </div>
                        <div className="text-[11px] font-bold text-foreground">
                          {activeRoute.jump.path_label} ({activeRoute.jump.jumps} salto · {activeRoute.jump.month_name})
                        </div>
                      </div>

                      <div className="rounded-lg border border-border/60 bg-background/50 p-2 text-[11px]">
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">Soma dos bilhetes:</span>
                          <span className="font-mono font-semibold">{formatBRL(activeRoute.jump.base_price_brl)}</span>
                        </div>
                        <div className="flex justify-between text-amber-300">
                          <span>+ Malas em cada bilhete:</span>
                          <span className="font-mono font-semibold">
                            +{formatBRL(activeRoute.jump.estimated_checked_bag_fee_brl)}
                          </span>
                        </div>
                        <div className="mt-1 flex justify-between border-t border-border/50 pt-1 font-bold">
                          <span>Diferença vs Direto All-In:</span>
                          <span className={activeRoute.jump.savings_all_in_brl > 0 ? "text-emerald-400" : "text-rose-300"}>
                            {activeRoute.jump.savings_all_in_brl > 0
                              ? `-${formatBRL(activeRoute.jump.savings_all_in_brl)} (-${activeRoute.jump.savings_all_in_pct}%)`
                              : `+${formatBRL(Math.abs(activeRoute.jump.savings_all_in_brl))}`}
                          </span>
                        </div>
                      </div>

                      {activeRoute.jump.has_low_cost_bag_trap && (
                        <div className="flex items-start gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[10px] text-amber-200">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                          <span>
                            Atenção: trecho com bagagem à parte em bilhete separado. O valor All-In acima já soma as malas nos dois bilhetes!
                          </span>
                        </div>
                      )}
                    </>
                  ) : (
                    <div className="rounded-xl border border-dashed border-border/80 bg-background/40 p-4 text-center text-xs text-muted-foreground">
                      Nenhum Jump calculado ainda para <strong>{activeRoute.code}</strong>.
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="emerald"
                    size="xs"
                    disabled={strategiesBusy}
                    onClick={() => onScanDestJump(activeRoute.code, activeRoute.best_year_month || undefined)}
                  >
                    <Radar className={cn("h-3 w-3", strategiesBusy && "animate-spin")} />
                    {strategiesBusy ? "Garimpando..." : activeRoute.jump ? "Recalcular Jump" : `Garimpar Jump ${activeRoute.code}`}
                  </Button>
                  {activeRoute.jump?.google_multicity_link && (
                    <a
                      href={activeRoute.jump.google_multicity_link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-indigo-500/40 bg-indigo-500/15 px-2 py-1 text-[11px] font-semibold text-indigo-300 hover:bg-indigo-500/25"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Multi-City
                    </a>
                  )}
                </div>
              </div>

              {/* PILAR 3: RADAR DE MILHAS (EMISSÃO INTELIGENTE) */}
              <div
                className={cn(
                  "flex flex-col justify-between gap-3 rounded-2xl border p-4",
                  activeRoute.winner.strategy === "miles"
                    ? "border-amber-400/75 bg-amber-500/12 ring-1 ring-amber-400/35"
                    : "border-border/80 bg-secondary/20"
                )}
              >
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-amber-300">
                      <Coins className="h-3.5 w-3.5" />
                      3. Radar de Milhas
                    </span>
                    {activeRoute.winner.strategy === "miles" && (
                      <Badge variant="amber" className="text-[10px] font-bold">
                        CAMPEÃ EM MILHAS
                      </Badge>
                    )}
                  </div>

                  {activeRoute.miles.best_option ? (
                    (() => {
                      const bm = activeRoute.miles.best_option;
                      return (
                        <>
                          <div>
                            <div className="font-mono text-2xl font-black text-amber-300 tabular-nums">
                              {formatBRL(bm.total_brl)}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold text-foreground">
                              <span>{bm.program_name}</span>
                              <Badge variant="outline" className="text-[9px]">
                                {bm.badge}
                              </Badge>
                            </div>
                          </div>

                          <div className="rounded-lg border border-border/60 bg-background/50 p-2 text-[11px]">
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Pontos totais ({paxCount} pax):</span>
                              <span className="font-mono font-bold text-foreground">
                                {bm.total_points.toLocaleString("pt-BR")} pts
                              </span>
                            </div>
                            <div className="flex justify-between">
                              <span className="text-muted-foreground">Milheiro (R$ {bm.cpm_brl.toFixed(2)}) + taxas:</span>
                              <span className="font-mono font-semibold">
                                +{formatBRL(bm.taxes_brl + bm.extra_bag_fee_brl)}
                              </span>
                            </div>
                            <div className="mt-1 flex justify-between border-t border-border/50 pt-1 text-emerald-300">
                              <span>Com bônus {bm.bonus_pct_applied}%:</span>
                              <span className="font-mono font-extrabold">~{formatBRL(bm.total_brl_with_bonus)}</span>
                            </div>
                          </div>

                          {/* Top programas comparados */}
                          <div className="space-y-1">
                            {activeRoute.miles.options.slice(0, 4).map((opt) => (
                              <a
                                key={opt.program_id}
                                href={opt.program_link}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="flex items-center justify-between rounded-md border border-border/50 bg-background/35 px-2 py-1 text-[10px] transition hover:border-amber-400/50"
                              >
                                <span className="truncate font-semibold text-foreground">{opt.program_name}</span>
                                <span className="shrink-0 font-mono text-amber-300">
                                  {(opt.total_points / 1000).toFixed(0)}k pts · {formatBRL(opt.total_brl)}
                                </span>
                              </a>
                            ))}
                          </div>
                        </>
                      );
                    })()
                  ) : (
                    <div className="text-xs text-muted-foreground">Sem tabela de milhas disponível para este corredor.</div>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {activeRoute.miles.links.seats_aero && (
                    <a
                      href={activeRoute.miles.links.seats_aero}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md bg-amber-500/20 px-2 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-500/30"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Seats.aero
                    </a>
                  )}
                  {activeRoute.miles.links.smiles && (
                    <a
                      href={activeRoute.miles.links.smiles}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-secondary/50 px-2 py-1 text-[11px] font-semibold text-foreground hover:bg-secondary"
                    >
                      Smiles
                    </a>
                  )}
                  {activeRoute.miles.links.latam_pass && (
                    <a
                      href={activeRoute.miles.links.latam_pass}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-md border border-border/80 bg-secondary/50 px-2 py-1 text-[11px] font-semibold text-foreground hover:bg-secondary"
                    >
                      LATAM Pass
                    </a>
                  )}
                </div>
              </div>
            </div>

            {/* FAIXA DE DIFERENCIAIS DA ROTA: STOPOVER GRÁTIS + ARBITRAGEM DE MOEDA AO VIVO */}
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {/* Stopover Oficial Gratuito */}
              <div className="rounded-xl border border-sky-500/30 bg-sky-950/15 p-3.5">
                <div className="mb-2 flex items-center gap-2 text-xs font-bold text-sky-300">
                  <Gift className="h-4 w-4" />
                  Stopover Gratuito Oficial ("2 Cidades pelo Preço de 1")
                </div>
                {activeRoute.stopovers.length > 0 ? (
                  <div className="space-y-2">
                    {activeRoute.stopovers.map((st, idx) => (
                      <div key={idx} className="rounded-lg border border-sky-500/25 bg-background/50 p-2.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <span className="font-bold text-foreground">
                            {st.airline} — {st.title}
                          </span>
                          <a
                            href={st.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-sky-300 hover:underline"
                          >
                            Ver programa <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                        <p className="mt-1 text-[11px] text-muted-foreground">{st.benefit}</p>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    Esta rota já é hub direto ou não possui programa oficial de stopover gratuito mapeado.
                  </p>
                )}
              </div>

              {/* Arbitragem de Moeda / Ponto de Venda (Ao Vivo) */}
              <div className="rounded-xl border border-indigo-500/30 bg-indigo-950/15 p-3.5">
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-xs font-bold text-indigo-300">
                    <Globe2 className="h-4 w-4" />
                    Arbitragem de Moeda / Ponto de Venda (BR × US × EU)
                  </span>
                  <Button
                    variant="default"
                    size="xs"
                    disabled={arbLoading || !activeRoute.departure_date}
                    onClick={() => handleRunCurrencyArbitrage(activeRoute)}
                  >
                    {arbLoading ? <Loader2 className="h-3 w-3 animate-spin" /> : <TrendingDown className="h-3 w-3" />}
                    {arbLoading ? "Consultando 3 lojas..." : "Testar Ao Vivo Agora"}
                  </Button>
                </div>

                {arbError && <p className="text-[11px] text-rose-300">{arbError}</p>}

                {arbResult && arbResult.quotes.length > 0 ? (
                  <div className="space-y-2">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                      {arbResult.quotes.map((q) => {
                        const isBest = arbResult.best_market?.market_id === q.market_id;
                        return (
                          <a
                            key={q.market_id}
                            href={q.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={cn(
                              "rounded-lg border p-2 text-xs transition",
                              isBest
                                ? "border-emerald-500/60 bg-emerald-500/15"
                                : "border-border/60 bg-background/45 hover:border-border"
                            )}
                          >
                            <div className="flex items-center justify-between text-[10px] font-bold">
                              <span>{q.label}</span>
                              {isBest && <span className="text-emerald-300">MELHOR</span>}
                            </div>
                            <div className="mt-1 font-mono text-sm font-black text-foreground">
                              {formatBRL(q.net_brl)}
                            </div>
                            <div className="text-[10px] text-muted-foreground">
                              {formatCurrency(q.native_price, q.currency)}
                              {q.spread_iof_pct > 0 ? ` (+${q.spread_iof_pct}% FX)` : " (sem FX)"}
                            </div>
                          </a>
                        );
                      })}
                    </div>
                    <p className="text-[11px] text-emerald-300">
                      {arbResult.savings_brl > 0
                        ? `Economia líquida de ${formatBRL(arbResult.savings_brl)} (-${arbResult.savings_pct}%) comprando na loja ${arbResult.best_market?.label}!`
                        : "Comprar na loja Brasil (BRL) já está com o melhor preço líquido nesta data."}
                    </p>
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    Consulta o mesmo voo ({activeRoute.origin} ➔ {activeRoute.code} em{" "}
                    {activeRoute.departure_date ? formatDateBR(activeRoute.departure_date) : "--"}) nas lojas do Brasil, EUA e Europa já somando{" "}
                    {spreadDraft}% de IOF + spread.
                  </p>
                )}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* 3. MATRIZ CONSOLIDADA DE TODOS OS DESTINOS */}
      <Card>
        <CardHeader className="border-b border-border/60 pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <CardTitle className="text-sm">Ranking Consolidado de Todos os Destinos (Preço Real All-In)</CardTitle>
              <CardDescription className="text-xs">
                Compare em uma única tabela qual estratégia entrega o menor custo real para cada destino monitorado.
              </CardDescription>
            </div>
            <div className="flex flex-wrap gap-1">
              {(
                [
                  { id: "all", label: `Todos (${routes.length})` },
                  { id: "miles", label: `Milhas (${sm.wins_miles})` },
                  { id: "jump", label: `Jump (${sm.wins_jump})` },
                  { id: "direct", label: `Direto (${sm.wins_direct})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setWinnerFilter(tab.id)}
                  className={cn(
                    "rounded-lg border px-2.5 py-1 text-[11px] font-bold transition",
                    winnerFilter === tab.id
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border bg-secondary/50 text-muted-foreground hover:text-foreground"
                  )}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border/60 bg-secondary/30 text-[10px] font-bold uppercase text-muted-foreground">
                  <th className="px-4 py-2.5">Destino</th>
                  <th className="px-3 py-2.5">Melhor Mês</th>
                  <th className="px-3 py-2.5">Normal (All-In)</th>
                  <th className="px-3 py-2.5">Jump (All-In)</th>
                  <th className="px-3 py-2.5">Milhas (Melhor)</th>
                  <th className="px-3 py-2.5">Estratégia Campeã</th>
                  <th className="px-4 py-2.5 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/50">
                {filteredRoutes.map((r) => (
                  <tr
                    key={r.code}
                    onClick={() => setSelectedCode(r.code)}
                    className={cn(
                      "cursor-pointer transition-colors hover:bg-secondary/35",
                      activeRoute?.code === r.code && "bg-primary/10"
                    )}
                  >
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2 font-bold text-foreground">
                        <span>{getAirportMeta(r.code).flag}</span>
                        <span className="font-mono">{r.code}</span>
                        <span className="hidden truncate font-normal text-muted-foreground sm:inline">
                          {r.name.split(",")[0]}
                        </span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-muted-foreground">
                      {r.best_month_name || "--"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono font-bold tabular-nums">
                      {r.direct.all_in_price_brl ? formatBRL(r.direct.all_in_price_brl) : "--"}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono tabular-nums">
                      {r.jump ? (
                        <span className="font-bold text-emerald-300">{formatBRL(r.jump.all_in_price_brl)}</span>
                      ) : (
                        <span className="text-muted-foreground">--</span>
                      )}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 font-mono tabular-nums">
                      {r.miles.best_option ? (
                        <div>
                          <span className="font-bold text-amber-300">{formatBRL(r.miles.best_option.total_brl)}</span>
                          <span className="ml-1 text-[10px] text-muted-foreground">
                            ({(r.miles.best_option.total_points / 1000).toFixed(0)}k)
                          </span>
                        </div>
                      ) : (
                        "--"
                      )}
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge
                        variant={
                          r.winner.strategy === "miles"
                            ? "amber"
                            : r.winner.strategy === "jump"
                            ? "emerald"
                            : "secondary"
                        }
                        className="text-[10px] font-bold"
                      >
                        {r.winner.strategy === "miles"
                          ? `MILHAS -${r.winner.savings_vs_direct_pct}%`
                          : r.winner.strategy === "jump"
                          ? `JUMP -${r.winner.savings_vs_direct_pct}%`
                          : "IR DIRETO"}
                      </Badge>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right" onClick={(e) => e.stopPropagation()}>
                      <div className="inline-flex items-center gap-1.5">
                        <Button variant="ghost" size="xs" onClick={() => handleCopyProposal(r)} title="Copiar proposta WhatsApp">
                          {copiedCode === r.code ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                        </Button>
                        <Button variant="outline" size="xs" onClick={() => onOpenDestinationDetail(r.code)}>
                          18M
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
