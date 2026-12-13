import { CalendarSearch, GitBranch, Luggage, RefreshCw, Square, Users } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import type { AdvancedSearchResponse, AppConfig, ScanStatus, SmartStrategiesStatus, WorkspaceId } from "@/lib/types";
import { cn, formatDateBR } from "@/lib/utils";

interface TopContextBarProps {
  workspace: WorkspaceId;
  activeDestCode: string;
  config: AppConfig | null;
  scanStatus: ScanStatus | null;
  recStatus: ScanStatus | null;
  advState: AdvancedSearchResponse | null;
  strategiesStatus: SmartStrategiesStatus | null;
  onTriggerScan: (force: boolean) => void;
  onStopScan: () => void;
  onTriggerRecScan: (force: boolean) => void;
  onStopRecScan: () => void;
  onStopAdvSearch: () => void;
  onStopStrategies: () => void;
}

export function TopContextBar({
  workspace,
  activeDestCode,
  config,
  scanStatus,
  recStatus,
  advState,
  strategiesStatus,
  onTriggerScan,
  onStopScan,
  onTriggerRecScan,
  onStopRecScan,
  onStopAdvSearch,
  onStopStrategies,
}: TopContextBarProps) {
  const s = config?.search;
  const destItem = s?.destinations?.find((d) => d.code.toUpperCase() === activeDestCode.toUpperCase());

  const headerMeta: Record<WorkspaceId, { title: string; desc: string }> = {
    client: {
      title: "Central Inteligente do Cliente",
      desc: "Visão consolidada Normal × Jump × Milhas (Preço Real All-In com malas, Stopover grátis e Arbitragem de Moeda)",
    },
    search: {
      title: "Buscador Avançado de Preços",
      desc: "Garimpo multi-origem, matriz de calor, Jumps Multi-Salto, Open-Jaw e arbitragem de moeda",
    },
    strategies: {
      title: "Estratégias Inteligentes, Meios & Jumps (18M)",
      desc: `Rotas via Hub mais baratas que o voo direto para os destinos configurados (padrão ${s?.smart_routing?.max_jumps ?? 1} salto)`,
    },
    deals: {
      title: "Radar de Super Promoções",
      desc: "Ofertas deduplicadas com maior desconto frente à mediana histórica P50",
    },
    countries: {
      title: "Ranking Comparativo por País",
      desc: "Compare destinos por país pesquisado com média ponderada real e melhor mês",
    },
    destinations: {
      title: `Análise de Rota: ${activeDestCode}${destItem ? ` — ${destItem.name}` : ""}`,
      desc: "Termômetro de decisão, projeção de 18 meses e tabela completa com Smart Score",
    },
  };

  const info = headerMeta[workspace];
  const scanPct = Math.round((scanStatus?.progress || 0) * 100);
  const recPct = Math.round((recStatus?.progress || 0) * 100);
  const advPct = Math.round((advState?.progress || 0) * 100);
  const stratPct = Math.round((strategiesStatus?.progress || 0) * 100);

  return (
    <div className="border-b border-border/70 bg-background/70 backdrop-blur-md">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="min-w-0">
          <h1 className="truncate text-base font-extrabold tracking-tight text-foreground sm:text-lg">
            {info.title}
          </h1>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground">
            <span className="truncate">{info.desc}</span>
            {s && (
              <>
                <span className="hidden sm:inline">•</span>
                <Badge variant="secondary" className="hidden font-mono text-[10px] sm:inline-flex">
                  {formatDateBR(s.departure_start_date)} → {formatDateBR(s.departure_end_date)}
                </Badge>
                <Badge variant="secondary" className="hidden text-[10px] md:inline-flex">
                  <Users className="h-3 w-3 text-indigo-400" />
                  {s.adults} adt{s.children > 0 ? `, ${s.children} chd` : ""}
                </Badge>
                <Badge variant="secondary" className="hidden text-[10px] md:inline-flex">
                  <Luggage className="h-3 w-3 text-emerald-400" />
                  {s.carry_on_bags} mão{s.checked_bags > 0 ? `, ${s.checked_bags} desp.` : ""}
                </Badge>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => onTriggerRecScan(true)}
            disabled={Boolean(recStatus?.is_running)}
          >
            <CalendarSearch className={cn("h-3.5 w-3.5 text-emerald-400", recStatus?.is_running && "animate-spin")} />
            <span>{recStatus?.is_running ? "Analisando 18M..." : "18M Global"}</span>
          </Button>
          <Button
            variant="default"
            size="sm"
            onClick={() => onTriggerScan(true)}
            disabled={Boolean(scanStatus?.is_running)}
          >
            <RefreshCw className={cn("h-3.5 w-3.5", scanStatus?.is_running && "animate-spin")} />
            <span>{scanStatus?.is_running ? "Varrendo..." : "Escanear Tudo"}</span>
          </Button>
        </div>
      </div>

      {/* Progresso ao Vivo (somente quando houver tarefa ativa) */}
      {scanStatus?.is_running && (
        <div className="border-t border-indigo-500/20 bg-card/90 px-4 py-2 sm:px-6">
          <div className="mx-auto flex max-w-6xl items-center gap-3 text-xs">
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
            <span className="truncate font-medium">
              Scan: {scanStatus.current_destination || "..."} ({scanStatus.completed}/{scanStatus.total})
            </span>
            <Progress value={scanPct} className="flex-1" />
            <span className="font-mono font-bold text-primary tabular-nums">{scanPct}%</span>
            <Button variant="destructive" size="xs" onClick={onStopScan}>
              <Square className="h-3 w-3" />
              Parar
            </Button>
          </div>
        </div>
      )}

      {recStatus?.is_running && (
        <div className="border-t border-emerald-500/20 bg-card/90 px-4 py-2 sm:px-6">
          <div className="mx-auto flex max-w-6xl items-center gap-3 text-xs">
            <CalendarSearch className="h-3.5 w-3.5 animate-spin text-emerald-400" />
            <span className="truncate font-medium">
              18 Meses: {recStatus.current_destination || "..."} ({recStatus.completed}/{recStatus.total})
            </span>
            <Progress value={recPct} className="flex-1" indicatorClassName="bg-emerald-500" />
            <span className="font-mono font-bold text-emerald-400 tabular-nums">{recPct}%</span>
            <Button variant="destructive" size="xs" onClick={onStopRecScan}>
              <Square className="h-3 w-3" />
              Parar
            </Button>
          </div>
        </div>
      )}

      {advState?.is_running && (
        <div className="border-t border-amber-500/20 bg-card/90 px-4 py-2 sm:px-6">
          <div className="mx-auto flex max-w-6xl items-center gap-3 text-xs">
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-amber-400" />
            <span className="truncate font-medium">{advState.status_text}</span>
            <Progress value={advPct} className="flex-1" indicatorClassName="bg-amber-500" />
            <span className="font-mono font-bold text-amber-400 tabular-nums">{advPct}%</span>
            <Button variant="destructive" size="xs" onClick={onStopAdvSearch}>
              <Square className="h-3 w-3" />
              Parar
            </Button>
          </div>
        </div>
      )}

      {strategiesStatus?.is_running && (
        <div className="border-t border-sky-500/25 bg-card/90 px-4 py-2 sm:px-6">
          <div className="mx-auto flex max-w-6xl items-center gap-3 text-xs">
            <GitBranch className="h-3.5 w-3.5 animate-pulse text-sky-400" />
            <span className="truncate font-medium">
              Jumps 18M: {strategiesStatus.current_task || "..."} ({strategiesStatus.cheaper_count} economias)
            </span>
            <Progress value={stratPct} className="flex-1" indicatorClassName="bg-sky-500" />
            <span className="font-mono font-bold text-sky-400 tabular-nums">{stratPct}%</span>
            <Button variant="destructive" size="xs" onClick={onStopStrategies}>
              <Square className="h-3 w-3" />
              Parar
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
