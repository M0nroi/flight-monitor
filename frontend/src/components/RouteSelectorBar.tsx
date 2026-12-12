import { useMemo } from "react";
import { ArrowLeftRight, CalendarSearch, Pin, X, Zap } from "lucide-react";
import { AirportCombobox, type ComboboxOption } from "@/components/AirportCombobox";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { GLOBAL_AIRPORTS, getAirportMeta } from "@/lib/airports";
import type { AppConfig, OriginFilter, OverviewMap } from "@/lib/types";
import { cn, formatBRL } from "@/lib/utils";

interface RouteSelectorBarProps {
  config: AppConfig | null;
  overview: OverviewMap;
  originFilter: OriginFilter;
  activeTab: string;
  isBusy: boolean;
  onOriginChange: (orig: OriginFilter) => void;
  onSelectDestination: (destValue: string, label?: string) => void;
  onSwapRoute: (newOrigin: string, newDest: string) => void;
  onManageOrigin: (code: string, name: string, action: "add" | "remove" | "set_primary") => void;
  onScanSingleRoute: (origin: string, destCode: string, destName: string, mode: "dates" | "18months") => void;
}

export function RouteSelectorBar({
  config,
  overview,
  originFilter,
  activeTab,
  isBusy,
  onOriginChange,
  onSelectDestination,
  onSwapRoute,
  onManageOrigin,
  onScanSingleRoute,
}: RouteSelectorBarProps) {
  const configuredOrigins = useMemo(
    () =>
      (config?.search?.origins && config.search.origins.length > 0
        ? config.search.origins
        : [config?.search?.origin || "GRU"]
      ).map((o) => o.toUpperCase()),
    [config]
  );

  const monitoredDests = useMemo(() => config?.search?.destinations || [], [config]);

  const originOptions = useMemo<ComboboxOption[]>(() => {
    const opts: ComboboxOption[] = [
      {
        value: "ALL",
        codeBadge: "TODOS",
        label: `Todas as Origens (${configuredOrigins.join(" + ")})`,
        subtitle: "Compara todas as partidas configuradas simultaneamente",
        keywords: "todos all ambos gru vcp",
        group: "special",
        flag: "✈️",
      },
    ];

    const seen = new Set<string>(["ALL"]);
    const availMap = new Map(
      (config?.search?.available_origins || []).map((a) => [a.code.toUpperCase(), a.name])
    );

    for (const code of configuredOrigins) {
      const meta = getAirportMeta(code);
      opts.push({
        value: code,
        codeBadge: code,
        label: availMap.get(code) || `${meta.city} (${meta.name})`,
        subtitle: `${meta.country} • Origem monitorada`,
        keywords: `${code} ${meta.city} ${meta.name} ${meta.country}`,
        group: "monitored",
        flag: meta.flag,
      });
      seen.add(code);
    }

    for (const a of GLOBAL_AIRPORTS) {
      if (seen.has(a.code)) continue;
      opts.push({
        value: a.code,
        codeBadge: a.code,
        label: `${a.city} (${a.name})`,
        subtitle: `${a.country} • ${a.region}`,
        keywords: `${a.code} ${a.city} ${a.name} ${a.country} ${a.region}`,
        group: "catalog",
        flag: a.flag,
      });
      seen.add(a.code);
    }

    return opts;
  }, [config, configuredOrigins]);

  const destinationOptions = useMemo<ComboboxOption[]>(() => {
    const opts: ComboboxOption[] = [
      {
        value: "deals",
        codeBadge: "RADAR",
        label: "Todas as Promoções",
        subtitle: "Feed consolidado de quedas reais e recordes",
        keywords: "promocoes ofertas deals radar",
        group: "special",
        flag: "🔥",
      },
      {
        value: "countries",
        codeBadge: "PAÍS",
        label: "Ranking por País Pesquisado",
        subtitle: "Comparativo e Pódio Top 3 entre países",
        keywords: "ranking pais comparativo europa",
        group: "special",
        flag: "🌍",
      },
    ];

    const seen = new Set<string>(["deals", "countries"]);

    for (const d of monitoredDests) {
      const code = d.code.toUpperCase();
      const meta = getAirportMeta(code);
      const ov = overview[code];
      const altText = d.alt_airports?.length ? ` (+${d.alt_airports.join("/")})` : "";
      opts.push({
        value: code,
        codeBadge: code,
        label: `${d.name.split(",")[0]}${altText}`,
        subtitle: `${d.name} • Monitorado`,
        keywords: `${code} ${d.name} ${(d.alt_airports || []).join(" ")}`,
        group: "monitored",
        priceBadge: ov?.min_price ? formatBRL(ov.min_price) : undefined,
        flag: meta.flag,
      });
      seen.add(code);
    }

    for (const a of GLOBAL_AIRPORTS) {
      if (seen.has(a.code)) continue;
      opts.push({
        value: a.code,
        codeBadge: a.code,
        label: `${a.city} (${a.name})`,
        subtitle: `${a.country} • ${a.region}`,
        keywords: `${a.code} ${a.city} ${a.name} ${a.country} ${a.region}`,
        group: "catalog",
        flag: a.flag,
      });
      seen.add(a.code);
    }

    return opts;
  }, [monitoredDests, overview]);

  const isSpecificDest = activeTab !== "deals" && activeTab !== "countries" && /^[A-Z]{3}$/.test(activeTab);
  const canSwap = originFilter !== "ALL" && /^[A-Z]{3}$/.test(originFilter) && isSpecificDest;
  const isOriginUnpinned =
    originFilter !== "ALL" &&
    /^[A-Z]{3}$/.test(originFilter) &&
    !configuredOrigins.includes(originFilter.toUpperCase());

  const activeDestMeta = isSpecificDest ? getAirportMeta(activeTab) : null;
  const activeDestName =
    monitoredDests.find((d) => d.code.toUpperCase() === activeTab)?.name ||
    (activeDestMeta ? `${activeDestMeta.city}, ${activeDestMeta.country}` : activeTab);

  return (
    <Card className="mb-5 border-indigo-500/25 bg-gradient-to-r from-card via-card to-indigo-950/20">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
          {/* Seletor De -> Para + Botão Inverter */}
          <div className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-end">
            <AirportCombobox
              label="De: Aeroporto de Origem"
              value={originFilter}
              options={originOptions}
              placeholder="Filtrar ou digitar IATA de saída (ex: GIG, BSB, VCP)..."
              onSelect={(val) => onOriginChange(val.toUpperCase())}
            />

            <Button
              type="button"
              variant="outline"
              size="icon"
              disabled={!canSwap}
              onClick={() => canSwap && onSwapRoute(activeTab, originFilter)}
              title={canSwap ? "Inverter Origem e Destino" : "Selecione origem e destino IATA específicos para inverter"}
              className="h-10 w-full shrink-0 rounded-xl sm:w-10"
            >
              <ArrowLeftRight className="h-4 w-4" />
            </Button>

            <AirportCombobox
              label="Para: Destino ou Visão"
              value={activeTab}
              options={destinationOptions}
              placeholder="Escolher destino monitorado ou adicionar novo IATA (ex: LHR, EZE)..."
              onSelect={(val, opt) => {
                if (val === "deals" || val === "countries") {
                  onSelectDestination(val);
                } else {
                  const meta = getAirportMeta(val);
                  const niceName = opt?.subtitle?.includes("Monitorado")
                    ? opt.subtitle.split(" • ")[0]
                    : meta.country !== "Internacional"
                    ? `${meta.city}, ${meta.country}`
                    : val;
                  onSelectDestination(val.toUpperCase(), niceName);
                }
              }}
            />
          </div>

          {/* Ações Rápidas Contextuais da Rota */}
          <div className="flex flex-wrap items-center gap-2 lg:shrink-0">
            {isOriginUnpinned && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
                onClick={() => {
                  const meta = getAirportMeta(originFilter);
                  onManageOrigin(originFilter, `${meta.city} (${meta.name})`, "add");
                }}
              >
                <Pin className="h-3.5 w-3.5" />
                Fixar {originFilter} nas Origens
              </Button>
            )}

            {isSpecificDest && (
              <>
                <Button
                  type="button"
                  variant="default"
                  size="sm"
                  className="h-10"
                  title={isBusy ? "Interrompe a varredura atual e prioriza imediatamente esta rota" : "Varrer datas configuradas desta rota"}
                  onClick={() => onScanSingleRoute(originFilter, activeTab, activeDestName, "dates")}
                >
                  <Zap className="h-3.5 w-3.5 text-amber-300" />
                  Garimpar {originFilter === "ALL" ? "Todas" : originFilter} ➔ {activeTab}
                </Button>
                <Button
                  type="button"
                  variant="emerald"
                  size="sm"
                  className="h-10"
                  title={isBusy ? "Interrompe a varredura atual e analisa os próximos 18 meses desta rota" : "Analisar 18 meses só desta rota"}
                  onClick={() => onScanSingleRoute(originFilter, activeTab, activeDestName, "18months")}
                >
                  <CalendarSearch className="h-3.5 w-3.5" />
                  18M Só desta Rota
                </Button>
              </>
            )}
          </div>
        </div>

        {/* Faixa de Origens Monitoradas + Resumo Rápido */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-2.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium text-muted-foreground">Origens no scan global:</span>
            {configuredOrigins.map((orig) => {
              const meta = getAirportMeta(orig);
              const isSelected = originFilter === orig;
              return (
                <div
                  key={orig}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[11px] font-bold transition",
                    isSelected
                      ? "border-primary bg-primary/20 text-indigo-200"
                      : "border-border/80 bg-secondary/60 text-foreground"
                  )}
                >
                  <button
                    type="button"
                    onClick={() => onOriginChange(orig)}
                    className="inline-flex items-center gap-1 hover:text-primary"
                    title={`Filtrar partidas por ${meta.city} (${orig})`}
                  >
                    <span>{meta.flag}</span>
                    <span>{orig}</span>
                  </button>
                  {configuredOrigins.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onManageOrigin(orig, meta.city, "remove")}
                      className="ml-0.5 rounded text-muted-foreground hover:text-rose-400"
                      title={`Remover ${orig} das origens fixas`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <span className="text-muted-foreground">
            {monitoredDests.length} destinos ativos • Use qualquer código IATA no seletor para descobrir rotas na hora
          </span>
        </div>
      </CardContent>
    </Card>
  );
}
