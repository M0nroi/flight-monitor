import { useMemo } from "react";
import { Flame, Globe2, Sparkles, TicketSlash, Trophy, Zap } from "lucide-react";
import { DynamicFilterBar } from "@/components/DynamicFilterBar";
import { FlightProviderLinks } from "@/components/FlightProviderLinks";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { applyFlightFilters, getDisplayPrice } from "@/lib/filterFlights";
import type { DynamicFiltersState, FlightRecord, OriginFilter } from "@/lib/types";
import { cn, formatBRL, formatDateBR, formatDuration } from "@/lib/utils";

interface DealsRadarViewProps {
  deals: FlightRecord[];
  loading: boolean;
  originFilter: OriginFilter;
  filters: DynamicFiltersState;
  onFiltersChange: (next: DynamicFiltersState) => void;
  onOpenCountries: () => void;
  onOpenCity: (cityCode: string) => void;
  onTriggerScan: (force: boolean) => void;
}

export function DealsRadarView({
  deals,
  loading,
  originFilter,
  filters,
  onFiltersChange,
  onOpenCountries,
  onOpenCity,
  onTriggerScan,
}: DealsRadarViewProps) {
  const filteredDeals = useMemo(() => applyFlightFilters(deals, filters), [deals, filters]);

  if (loading && deals.length === 0) {
    return (
      <div className="py-16 text-center text-sm text-muted-foreground">
        Carregando radar inteligente de promoções...
      </div>
    );
  }

  if (deals.length === 0) {
    return (
      <Card className="p-12 text-center">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-secondary text-muted-foreground">
          <TicketSlash className="h-7 w-7" />
        </div>
        <h3 className="text-lg font-bold">Nenhuma super promoção encontrada para esta origem</h3>
        <p className="mx-auto mt-1 mb-6 max-w-md text-xs text-muted-foreground">
          Execute uma varredura ou selecione "Ambos (GRU + VCP)" para visualizar promoções de Guarulhos e Viracopos.
        </p>
        <Button onClick={() => onTriggerScan(true)}>Iniciar Varredura Agora</Button>
      </Card>
    );
  }

  const origLabel = originFilter === "ALL" ? "Todas as Origens" : originFilter;

  const minDeal = deals.reduce((acc, d) => (d.price < acc.price ? d : acc), deals[0]);
  const maxDiscount = deals.reduce((acc, d) => Math.max(acc, d.historical_discount || 0), 0);

  return (
    <div className="space-y-5">
      {/* Banner Atalho para Ranking por País + Resumo KPI */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="border-amber-500/25 bg-gradient-to-r from-amber-950/25 via-card to-indigo-950/25 lg:col-span-2">
          <CardContent className="flex flex-col justify-between gap-4 p-4 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                <Globe2 className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-foreground">
                  Comparativo por País Pesquisado ({origLabel})
                </div>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Veja o ranking de Portugal, Espanha, Itália, França e EUA ordenados da menor tarifa para a maior.
                </p>
              </div>
            </div>
            <Button size="sm" onClick={onOpenCountries} className="shrink-0">
              <Trophy className="h-3.5 w-3.5 text-amber-300" />
              Ver Ranking por País
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="flex items-center justify-between p-4">
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Menor Oferta Ativa
              </span>
              <div className="font-mono text-xl font-black text-emerald-400 tabular-nums">
                {formatBRL(getDisplayPrice(minDeal, filters.perPerson), true)}
              </div>
              <span className="text-[11px] text-muted-foreground">
                {minDeal.origin} ➔ {minDeal.destination} • até -{maxDiscount.toFixed(0)}%
              </span>
            </div>
            <Badge variant="emerald" className="px-2.5 py-1 text-xs">
              <Sparkles className="h-3.5 w-3.5" />
              {deals.length} ofertas
            </Badge>
          </CardContent>
        </Card>
      </div>

      {/* Filtros Dinâmicos Instantâneos */}
      <DynamicFilterBar
        filters={filters}
        onChange={onFiltersChange}
        totalCount={deals.length}
        filteredCount={filteredDeals.length}
      />

      {/* Cabeçalho */}
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-base font-bold">
          <Flame className="h-4 w-4 text-amber-400" />
          Radar de Super Promoções ({filteredDeals.length})
        </h2>
        <span className="text-xs text-muted-foreground">
          {filters.perPerson ? "Exibindo valor estimado por passageiro" : "Exibindo valor total do grupo"}
        </span>
      </div>

      {/* Grid de Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
        {filteredDeals.map((deal, idx) => {
          const shownPrice = getDisplayPrice(deal, filters.perPerson);
          const isRecord = deal.deal_type?.includes("RECORDE");
          return (
            <Card
              key={`${deal.id || idx}-${deal.origin}-${deal.destination}-${deal.departure_date}`}
              className={cn(
                "flex flex-col justify-between transition-all hover:border-primary/45",
                deal.is_best_value && "ring-1 ring-emerald-500/40"
              )}
            >
              <CardContent className="flex h-full flex-col justify-between p-4">
                <div>
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenCity(deal.destination)}
                      className="inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/15 px-2 py-0.5 font-mono text-xs font-bold text-indigo-300 transition hover:bg-indigo-500/30"
                      title="Abrir aba completa deste destino"
                    >
                      {deal.origin} ➔ {deal.destination}
                    </button>

                    <div className="flex items-center gap-1">
                      {deal.is_best_value && (
                        <Badge variant="emerald">
                          <Zap className="h-3 w-3" /> Melhor Escolha
                        </Badge>
                      )}
                      {deal.deal_type && (
                        <Badge variant={isRecord ? "amber" : "destructive"}>{deal.deal_type}</Badge>
                      )}
                    </div>
                  </div>

                  <div className="mb-2 flex items-baseline justify-between gap-2">
                    <div className="flex items-baseline gap-2">
                      <span className="font-mono text-2xl font-black text-emerald-400 tabular-nums">
                        {formatBRL(shownPrice, true)}
                      </span>
                      {deal.historical_discount ? (
                        <Badge variant="destructive">-{deal.historical_discount}%</Badge>
                      ) : null}
                    </div>
                    {deal.smart_score && (
                      <Badge variant="outline" className="font-mono text-[11px]">
                        Score {deal.smart_score}/100
                      </Badge>
                    )}
                  </div>

                  <div className="mb-3 flex flex-wrap items-center gap-1.5">
                    <Badge variant={deal.provider === "Kiwi" ? "emerald" : "default"}>
                      {deal.provider}
                    </Badge>
                    <span className="text-xs font-semibold text-foreground">{deal.airlines}</span>
                  </div>

                  <div className="mb-3 flex flex-wrap gap-1.5 text-[11px]">
                    <Badge variant="secondary">
                      {deal.adults} adt{deal.children ? `, ${deal.children} chd` : ""}
                    </Badge>
                    <Badge variant="secondary">
                      {deal.carry_on_bags} mão{deal.checked_bags ? `, ${deal.checked_bags} desp.` : ""}
                    </Badge>
                    <Badge variant={deal.stops === 0 ? "emerald" : "secondary"}>
                      {deal.stops === 0 ? "Direto" : `${deal.stops} parada(s)`}
                    </Badge>
                  </div>

                  <div className="mb-4 space-y-1 rounded-lg border border-border/70 bg-secondary/40 p-2.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Ida:</span>
                      <span className="font-mono font-medium">
                        {formatDateBR(deal.departure_date)} ({deal.departure_time || "--:--"})
                      </span>
                    </div>
                    {deal.return_date && (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">Volta:</span>
                        <span className="font-mono font-medium">{formatDateBR(deal.return_date)}</span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Duração:</span>
                      <span className="font-mono">{formatDuration(deal.duration_minutes)}</span>
                    </div>
                  </div>
                </div>

                <div className="border-t border-border/70 pt-3">
                  <FlightProviderLinks flight={deal} compact />
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>
    </div>
  );
}
