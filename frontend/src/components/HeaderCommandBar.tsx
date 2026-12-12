import {
  AlertTriangle,
  CalendarSearch,
  Luggage,
  PlaneTakeoff,
  Radar,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Square,
  Users,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import type { ClientAuditResult } from "@/lib/validator";
import type { AppConfig, MonitorStatus, OriginFilter, ScanStatus } from "@/lib/types";
import { cn, formatDateBR } from "@/lib/utils";

interface HeaderCommandBarProps {
  config: AppConfig | null;
  originFilter: OriginFilter;
  onOriginChange: (orig: OriginFilter) => void;
  scanStatus: ScanStatus | null;
  recStatus: ScanStatus | null;
  monitorStatus: MonitorStatus | null;
  clientAudit: ClientAuditResult;
  serverHealthy: boolean | null;
  onTriggerScan: (force: boolean) => void;
  onStopScan: () => void;
  onTriggerRecScan: (force: boolean) => void;
  onStopRecScan: () => void;
  onToggleMonitor: () => void;
  onOpenValidation: () => void;
  onOpenConfig: () => void;
}

export function HeaderCommandBar({
  config,
  originFilter,
  onOriginChange,
  scanStatus,
  recStatus,
  monitorStatus,
  clientAudit,
  serverHealthy,
  onTriggerScan,
  onStopScan,
  onTriggerRecScan,
  onStopRecScan,
  onToggleMonitor,
  onOpenValidation,
  onOpenConfig,
}: HeaderCommandBarProps) {
  const s = config?.search;
  const allValid = clientAudit.isValid && serverHealthy !== false;
  const scanPct = Math.round((scanStatus?.progress || 0) * 100);
  const recPct = Math.round((recStatus?.progress || 0) * 100);

  return (
    <TooltipProvider>
      <header className="sticky top-0 z-40 border-b border-border/80 bg-background/85 backdrop-blur-xl">
        <div className="mx-auto max-w-7xl px-4 py-3 sm:px-6">
          {/* Linha superior: Logo + Status Saúde + Ações principais */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-emerald-500 text-white shadow-lg shadow-indigo-500/20">
                <PlaneTakeoff className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-base font-extrabold tracking-tight text-foreground sm:text-lg">
                    FlyDeal <span className="text-primary">Intelligence</span>
                  </h1>
                  <Badge variant="outline" className="hidden text-[10px] font-mono sm:inline-flex">
                    REACT + SHADCN
                  </Badge>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  Motor Paralelo (Google Flights & Kiwi) • Mediana, Smart Score & Multi-Aeroportos
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Pílula de Auditoria/Validação em Tempo Real */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <button
                    type="button"
                    onClick={onOpenValidation}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all",
                      allValid
                        ? "border-emerald-500/35 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25"
                        : "border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25"
                    )}
                  >
                    {allValid ? (
                      <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
                    )}
                    <span>{allValid ? "Dados Validados • 100%" : "Verificar Auditoria"}</span>
                    {clientAudit.checkedCount > 0 && (
                      <span className="rounded bg-black/25 px-1.5 py-0.5 font-mono text-[10px]">
                        {clientAudit.validCount}/{clientAudit.checkedCount}
                      </span>
                    )}
                  </button>
                </TooltipTrigger>
                <TooltipContent>
                  Clique para abrir a auditoria completa de links, banco e sincronia
                </TooltipContent>
              </Tooltip>

              {/* Auto-Pilot Switch */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <div className="flex items-center gap-2 rounded-lg border border-border/80 bg-secondary/50 px-2.5 py-1.5 text-xs">
                    <Radar className={cn("h-3.5 w-3.5", monitorStatus?.enabled ? "animate-pulse text-emerald-400" : "text-muted-foreground")} />
                    <span className="hidden font-medium text-muted-foreground sm:inline">Auto-Pilot</span>
                    <Switch
                      checked={Boolean(monitorStatus?.enabled)}
                      onCheckedChange={onToggleMonitor}
                      aria-label="Alternar Auto-Pilot"
                    />
                  </div>
                </TooltipTrigger>
                <TooltipContent>
                  Varredura automática periódica a cada {monitorStatus?.interval_minutes || 60} min
                </TooltipContent>
              </Tooltip>

              <Button
                variant="emerald"
                size="sm"
                onClick={() => onTriggerRecScan(true)}
                disabled={Boolean(recStatus?.is_running)}
              >
                <CalendarSearch className={cn("h-4 w-4", recStatus?.is_running && "animate-spin")} />
                <span>{recStatus?.is_running ? "Analisando 18M..." : "Melhor Mês (18M)"}</span>
              </Button>

              <Button
                variant="default"
                size="sm"
                onClick={() => onTriggerScan(true)}
                disabled={Boolean(scanStatus?.is_running)}
              >
                <RefreshCw className={cn("h-4 w-4", scanStatus?.is_running && "animate-spin")} />
                <span>{scanStatus?.is_running ? "Varrendo..." : "Escanear Datas"}</span>
              </Button>

              <Button variant="outline" size="sm" onClick={onOpenConfig}>
                <Settings2 className="h-4 w-4" />
                <span className="hidden sm:inline">Parâmetros</span>
              </Button>
            </div>
          </div>

          {/* Linha secundária: Seletor Dinâmico de Origem + Resumo sincronizado */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-border/50 pt-2.5 text-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex items-center gap-1.5">
                <span className="font-medium text-muted-foreground">Origem:</span>
                <div className="inline-flex flex-wrap rounded-lg border border-border bg-secondary/70 p-0.5">
                  {(() => {
                    const baseOrigins = (
                      s?.origins && s.origins.length > 0 ? s.origins : [s?.origin || "GRU"]
                    ).map((o) => o.toUpperCase());
                    const availNames = new Map(
                      (s?.available_origins || []).map((a) => [a.code.toUpperCase(), a.name])
                    );
                    const opts = [
                      { key: "ALL", label: `Todas (${baseOrigins.join("+")})` },
                      ...baseOrigins.map((code) => ({
                        key: code,
                        label: `${code}${availNames.get(code) ? ` ${availNames.get(code)!.split(" (")[0]}` : ""}`,
                      })),
                    ];
                    if (originFilter !== "ALL" && !baseOrigins.includes(originFilter.toUpperCase())) {
                      opts.push({ key: originFilter.toUpperCase(), label: `${originFilter.toUpperCase()} (avulso)` });
                    }
                    return opts.map((opt) => (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => onOriginChange(opt.key)}
                        className={cn(
                          "rounded-md px-2.5 py-1 text-xs font-semibold transition-all",
                          originFilter.toUpperCase() === opt.key.toUpperCase()
                            ? "bg-primary text-primary-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {opt.label}
                      </button>
                    ));
                  })()}
                </div>
              </div>

              {s && (
                <div className="flex flex-wrap items-center gap-2 text-muted-foreground">
                  <Badge variant="secondary" className="font-mono text-[11px]">
                    {formatDateBR(s.departure_start_date)} → {formatDateBR(s.departure_end_date)}
                  </Badge>
                  <Badge variant="secondary">
                    <Users className="h-3 w-3 text-indigo-400" />
                    {s.adults} adt{s.children > 0 ? `, ${s.children} chd` : ""}
                  </Badge>
                  <Badge variant="secondary">
                    <Luggage className="h-3 w-3 text-emerald-400" />
                    {s.carry_on_bags} mão{s.checked_bags > 0 ? `, ${s.checked_bags} desp.` : ""}
                  </Badge>
                </div>
              )}
            </div>

            <div className="text-[11px] text-muted-foreground">
              {scanStatus?.last_run ? `Último scan: ${scanStatus.last_run}` : "Pronto para monitorar"}
            </div>
          </div>
        </div>

        {/* Barra de progresso Scan Regular */}
        {scanStatus?.is_running && (
          <div className="border-t border-indigo-500/20 bg-card/95 px-4 py-2 sm:px-6">
            <div className="mx-auto flex max-w-7xl items-center gap-3 text-xs">
              <RefreshCw className="h-3.5 w-3.5 animate-spin text-primary" />
              <span className="truncate font-medium text-foreground">
                Varrendo {scanStatus.current_destination || "..."} ({scanStatus.completed}/{scanStatus.total})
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

        {/* Barra de progresso Recomendação 18 Meses */}
        {recStatus?.is_running && (
          <div className="border-t border-emerald-500/20 bg-card/95 px-4 py-2 sm:px-6">
            <div className="mx-auto flex max-w-7xl items-center gap-3 text-xs">
              <CalendarSearch className="h-3.5 w-3.5 animate-spin text-emerald-400" />
              <span className="truncate font-medium text-foreground">
                18 Meses + Zoom-In: {recStatus.current_destination || "..."} ({recStatus.completed}/{recStatus.total})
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
      </header>
    </TooltipProvider>
  );
}
