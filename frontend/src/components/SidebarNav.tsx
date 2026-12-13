import {
  AlertTriangle,
  Flame,
  GitBranch,
  MapPinned,
  Plane,
  PlaneTakeoff,
  Radar,
  SearchCode,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trophy,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { ClientAuditResult } from "@/lib/validator";
import type {
  AppConfig,
  MonitorStatus,
  OriginFilter,
  OverviewMap,
  WorkspaceId,
} from "@/lib/types";
import { cn, formatBRL } from "@/lib/utils";

interface SidebarNavProps {
  workspace: WorkspaceId;
  activeDestCode: string;
  config: AppConfig | null;
  overview: OverviewMap;
  dealsCount: number;
  strategiesCheaperCount: number;
  originFilter: OriginFilter;
  monitorStatus: MonitorStatus | null;
  clientAudit: ClientAuditResult;
  serverHealthy: boolean | null;
  onSelectWorkspace: (ws: WorkspaceId) => void;
  onSelectDestination: (code: string) => void;
  onOriginChange: (orig: OriginFilter) => void;
  onToggleMonitor: () => void;
  onOpenValidation: () => void;
  onOpenConfig: () => void;
}

export function SidebarNav({
  workspace,
  activeDestCode,
  config,
  overview,
  dealsCount,
  strategiesCheaperCount,
  originFilter,
  monitorStatus,
  clientAudit,
  serverHealthy,
  onSelectWorkspace,
  onSelectDestination,
  onOriginChange,
  onToggleMonitor,
  onOpenValidation,
  onOpenConfig,
}: SidebarNavProps) {
  const s = config?.search;
  const destinations = s?.destinations || [];
  const configuredOrigins = (
    s?.origins && s.origins.length > 0 ? s.origins : [s?.origin || "GRU"]
  ).map((o) => o.toUpperCase());

  const allValid = clientAudit.isValid && serverHealthy !== false;

  const navItems: {
    id: WorkspaceId;
    label: string;
    icon: typeof SearchCode;
    badge?: string;
    badgeVariant?: "default" | "amber" | "emerald" | "secondary";
  }[] = [
    { id: "client", label: "Central do Cliente", icon: Sparkles, badge: "3-EM-1", badgeVariant: "emerald" },
    { id: "search", label: "Buscador Avançado", icon: SearchCode, badge: "PRO", badgeVariant: "default" },
    {
      id: "strategies",
      label: "Estratégias & Jumps",
      icon: GitBranch,
      badge: strategiesCheaperCount > 0 ? String(strategiesCheaperCount) : "18M",
      badgeVariant: "emerald",
    },
    { id: "deals", label: "Radar de Promoções", icon: Flame, badge: String(dealsCount), badgeVariant: "amber" },
    { id: "countries", label: "Ranking por País", icon: Trophy },
    { id: "destinations", label: "Rotas Monitoradas", icon: MapPinned, badge: String(destinations.length), badgeVariant: "secondary" },
  ];

  return (
    <>
      {/* Sidebar Desktop */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-40 lg:flex lg:w-64 lg:flex-col lg:border-r lg:border-border/80 lg:bg-card/90 lg:backdrop-blur-xl">
        {/* Identidade */}
        <div className="flex items-center gap-3 border-b border-border/70 px-4 py-4">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-500 to-emerald-500 text-white shadow-md shadow-indigo-500/20">
            <PlaneTakeoff className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-sm font-extrabold tracking-tight text-foreground">
              FlyDeal <span className="text-primary">Intelligence</span>
            </div>
            <div className="truncate text-[10px] text-muted-foreground">
              Buscador & Radar Aéreo
            </div>
          </div>
        </div>

        {/* Navegação Principal */}
        <div className="flex-1 overflow-y-auto px-3 py-3">
          <div className="mb-1.5 px-2 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
            Módulos
          </div>
          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = workspace === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectWorkspace(item.id)}
                  className={cn(
                    "flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-xs font-semibold transition-all",
                    isActive
                      ? "bg-primary text-primary-foreground shadow-md shadow-indigo-600/20"
                      : "text-muted-foreground hover:bg-secondary/80 hover:text-foreground"
                  )}
                >
                  <span className="flex items-center gap-2.5 truncate">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge && (
                    <Badge
                      variant={isActive ? "secondary" : item.badgeVariant || "secondary"}
                      className={cn("font-mono text-[10px]", isActive && "bg-white/20 text-white border-transparent")}
                    >
                      {item.badge}
                    </Badge>
                  )}
                </button>
              );
            })}
          </nav>

          {/* Lista Limpa de Rotas Monitoradas */}
          <div className="mt-5">
            <div className="mb-1.5 flex items-center justify-between px-2">
              <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                Destinos ({destinations.length})
              </span>
              <span className="text-[10px] text-muted-foreground">Menor tarifa</span>
            </div>
            <div className="space-y-0.5">
              {destinations.map((dest) => {
                const code = dest.code.toUpperCase();
                const ov = overview[code];
                const isActive = workspace === "destinations" && activeDestCode === code;
                const verdict = ov?.decision?.verdict;
                return (
                  <button
                    key={code}
                    type="button"
                    onClick={() => onSelectDestination(code)}
                    className={cn(
                      "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors",
                      isActive
                        ? "bg-primary/20 font-bold text-foreground ring-1 ring-primary/40"
                        : "text-muted-foreground hover:bg-secondary/60 hover:text-foreground"
                    )}
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span
                        className={cn(
                          "h-1.5 w-1.5 shrink-0 rounded-full",
                          verdict === "COMPRAR_AGORA"
                            ? "bg-emerald-400"
                            : verdict === "MONITORAR"
                            ? "bg-amber-400"
                            : verdict === "AGUARDAR"
                            ? "bg-rose-400"
                            : "bg-slate-600"
                        )}
                      />
                      <span className="font-mono text-[11px] font-bold text-foreground">{code}</span>
                      <span className="truncate text-[11px]">{dest.name.split(",")[0]}</span>
                    </span>
                    <span className="shrink-0 font-mono text-[11px] font-semibold text-emerald-400 tabular-nums">
                      {ov?.min_price ? formatBRL(ov.min_price) : "--"}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Rodapé da Sidebar: Origem Rápida + Saúde + Auto-Pilot + Parâmetros */}
        <div className="space-y-2.5 border-t border-border/70 p-3 text-xs">
          <div>
            <div className="mb-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
              Filtro de Origem
            </div>
            <div className="flex flex-wrap gap-1">
              {[
                { key: "ALL", label: "Todas" },
                ...configuredOrigins.map((o) => ({ key: o, label: o })),
              ].map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => onOriginChange(opt.key)}
                  className={cn(
                    "rounded-md border px-2 py-1 font-mono text-[11px] font-bold transition",
                    originFilter.toUpperCase() === opt.key.toUpperCase()
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border/80 bg-secondary/50 text-muted-foreground hover:text-foreground"
                  )}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenValidation}
            className={cn(
              "flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold transition",
              allValid
                ? "border-emerald-500/35 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20"
                : "border-amber-500/40 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20"
            )}
          >
            <span className="flex items-center gap-1.5">
              {allValid ? (
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <AlertTriangle className="h-3.5 w-3.5 text-amber-400" />
              )}
              <span>{allValid ? "Dados Validados" : "Ver Auditoria"}</span>
            </span>
            <span className="font-mono text-[10px]">
              {clientAudit.checkedCount > 0 ? `${clientAudit.validCount}/${clientAudit.checkedCount}` : "100%"}
            </span>
          </button>

          <div className="flex items-center justify-between rounded-lg border border-border/70 bg-secondary/40 px-2.5 py-1.5">
            <span className="flex items-center gap-1.5 text-[11px] font-medium">
              <Radar className={cn("h-3.5 w-3.5", monitorStatus?.enabled ? "animate-pulse text-emerald-400" : "text-muted-foreground")} />
              Auto-Pilot
            </span>
            <Switch
              checked={Boolean(monitorStatus?.enabled)}
              onCheckedChange={onToggleMonitor}
              aria-label="Alternar Auto-Pilot"
            />
          </div>

          <Button variant="outline" size="sm" className="w-full justify-start" onClick={onOpenConfig}>
            <Settings2 className="h-3.5 w-3.5" />
            <span>Parâmetros Globais</span>
          </Button>
        </div>
      </aside>

      {/* Navegação Mobile / Tablet */}
      <div className="sticky top-0 z-40 border-b border-border/80 bg-background/90 px-3 py-2.5 backdrop-blur-xl lg:hidden">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-500 to-emerald-500 text-white">
              <Plane className="h-4 w-4" />
            </div>
            <span className="text-sm font-extrabold">
              FlyDeal <span className="text-primary">Intelligence</span>
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenValidation}
              className={cn(
                "rounded-full border px-2.5 py-1 text-[11px] font-semibold",
                allValid
                  ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                  : "border-amber-500/40 bg-amber-500/15 text-amber-300"
              )}
            >
              {allValid ? "100% Validado" : "Auditoria"}
            </button>
            <Button variant="outline" size="icon" className="h-8 w-8" onClick={onOpenConfig}>
              <Settings2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        <div className="mt-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = workspace === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectWorkspace(item.id)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold",
                  isActive
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border/70 bg-secondary/60 text-muted-foreground"
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </>
  );
}
