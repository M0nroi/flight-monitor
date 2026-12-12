import { ArrowUpDown, RotateCcw, Search, SlidersHorizontal } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { DynamicFiltersState, ProviderFilter, SortMode, StopsFilter } from "@/lib/types";
import { cn } from "@/lib/utils";

interface DynamicFilterBarProps {
  filters: DynamicFiltersState;
  onChange: (next: DynamicFiltersState) => void;
  totalCount: number;
  filteredCount: number;
}

export function DynamicFilterBar({ filters, onChange, totalCount, filteredCount }: DynamicFilterBarProps) {
  const hasActiveFilter =
    filters.stops !== "all" ||
    filters.provider !== "all" ||
    Boolean(filters.searchQuery.trim()) ||
    Boolean(filters.selectedMonth);

  const update = (patch: Partial<DynamicFiltersState>) => onChange({ ...filters, ...patch });

  return (
    <div className="mb-5 rounded-xl border border-border/80 bg-card/75 p-3 shadow-sm backdrop-blur-md">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {/* Ordenação instantânea */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-muted-foreground">
            <ArrowUpDown className="h-3.5 w-3.5 text-primary" />
            Ordenar:
          </span>
          <div className="inline-flex flex-wrap rounded-lg border border-border bg-secondary/60 p-0.5">
            {(
              [
                { key: "smart_score", label: "Smart Score" },
                { key: "price", label: "Menor Preço" },
                { key: "duration", label: "Mais Rápido" },
                { key: "discount", label: "Maior Desconto" },
              ] as { key: SortMode; label: string }[]
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => update({ sortBy: opt.key })}
                className={cn(
                  "rounded-md px-2.5 py-1 text-xs font-semibold transition-all",
                  filters.sortBy === opt.key
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Filtro de escalas & provedor */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-border bg-secondary/60 p-0.5">
            {(
              [
                { key: "all", label: "Todas Escalas" },
                { key: "direct", label: "Direto" },
                { key: "one_stop", label: "Até 1 parada" },
              ] as { key: StopsFilter; label: string }[]
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => update({ stops: opt.key })}
                className={cn(
                  "rounded-md px-2 py-1 text-xs font-medium transition-all",
                  filters.stops === opt.key
                    ? "bg-accent text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="inline-flex rounded-lg border border-border bg-secondary/60 p-0.5">
            {(
              [
                { key: "all", label: "Todos Sites" },
                { key: "Google Flights", label: "Google" },
                { key: "Kiwi", label: "Kiwi" },
              ] as { key: ProviderFilter; label: string }[]
            ).map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => update({ provider: opt.key })}
                className={cn(
                  "rounded-md px-2 py-1 text-xs font-medium transition-all",
                  filters.provider === opt.key
                    ? "bg-emerald-600/80 text-white shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Segunda linha: Busca textual + Total vs Por Pessoa + Contagem */}
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-2.5">
        <div className="relative min-w-[220px] flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            value={filters.searchQuery}
            onChange={(e) => update({ searchQuery: e.target.value })}
            placeholder="Filtrar cia aérea, aeroporto (ORY, VCP) ou data..."
            className="h-8 pl-8 text-xs"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {filters.selectedMonth && (
            <Badge variant="emerald" className="cursor-pointer" onClick={() => update({ selectedMonth: null })}>
              Mês: {filters.selectedMonth} ×
            </Badge>
          )}

          <div className="inline-flex rounded-lg border border-border bg-secondary/60 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => update({ perPerson: false })}
              className={cn(
                "rounded-md px-2.5 py-1 font-medium transition",
                !filters.perPerson ? "bg-primary/90 text-white" : "text-muted-foreground hover:text-foreground"
              )}
            >
              Preço Total Grupo
            </button>
            <button
              type="button"
              onClick={() => update({ perPerson: true })}
              className={cn(
                "rounded-md px-2.5 py-1 font-medium transition",
                filters.perPerson ? "bg-primary/90 text-white" : "text-muted-foreground hover:text-foreground"
              )}
            >
              Por Pessoa
            </button>
          </div>

          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <SlidersHorizontal className="h-3 w-3" />
            <strong className="font-mono text-foreground">{filteredCount}</strong>/{totalCount} voos
          </span>

          {hasActiveFilter && (
            <Button
              variant="ghost"
              size="xs"
              onClick={() =>
                update({ stops: "all", provider: "all", searchQuery: "", selectedMonth: null })
              }
            >
              <RotateCcw className="h-3 w-3" />
              Limpar
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}
