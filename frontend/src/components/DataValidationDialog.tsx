import { AlertTriangle, CheckCircle2, Database, RefreshCw, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { ClientAuditResult } from "@/lib/validator";
import type { ValidationReport } from "@/lib/types";
import { cn } from "@/lib/utils";

interface DataValidationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  report: ValidationReport | null;
  clientAudit: ClientAuditResult;
  loading: boolean;
  onRevalidate: () => void;
  onTriggerScan: () => void;
}

export function DataValidationDialog({
  open,
  onOpenChange,
  report,
  clientAudit,
  loading,
  onRevalidate,
  onTriggerScan,
}: DataValidationDialogProps) {
  const isAllOk = Boolean(report?.is_valid && clientAudit.isValid);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isAllOk ? (
              <ShieldCheck className="h-5 w-5 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-5 w-5 text-amber-400" />
            )}
            Auditoria e Validação de Dados em Tempo Real
          </DialogTitle>
          <DialogDescription>
            Verifica integridade do banco SQLite, 100% dos links de compra, ausência de duplicatas e sincronia de passageiros.
          </DialogDescription>
        </DialogHeader>

        {!report ? (
          <div className="py-8 text-center text-xs text-muted-foreground">
            Executando auditoria do sistema...
          </div>
        ) : (
          <div className="space-y-4 text-xs">
            {/* Resumo Backend + Client */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-border/80 bg-secondary/40 p-3">
                <span className="text-[11px] text-muted-foreground">Integridade Links</span>
                <div className="mt-1 font-mono text-lg font-black text-emerald-400">
                  {report.valid_links_pct}%
                </div>
                <span className="text-[10px] text-muted-foreground">
                  {report.valid_items}/{report.checked_items} API
                </span>
              </div>
              <div className="rounded-xl border border-border/80 bg-secondary/40 p-3">
                <span className="text-[11px] text-muted-foreground">Duplicatas</span>
                <div className="mt-1 font-mono text-lg font-black text-foreground">
                  {report.duplicates_found}
                </div>
                <span className="text-[10px] text-muted-foreground">nas tabelas ativas</span>
              </div>
              <div className="rounded-xl border border-border/80 bg-secondary/40 p-3">
                <span className="text-[11px] text-muted-foreground">Client Validator</span>
                <div
                  className={cn(
                    "mt-1 font-mono text-lg font-black",
                    clientAudit.isValid ? "text-emerald-400" : "text-amber-400"
                  )}
                >
                  {clientAudit.validCount}/{clientAudit.checkedCount}
                </div>
                <span className="text-[10px] text-muted-foreground">na tela ativa</span>
              </div>
              <div className="rounded-xl border border-border/80 bg-secondary/40 p-3">
                <span className="text-[11px] text-muted-foreground">Pax & Malas</span>
                <div className="mt-1 text-sm font-bold text-foreground">
                  {report.passengers_synced ? "✅ Sincronizado" : "⚠️ Atenção"}
                </div>
                <span className="text-[10px] text-muted-foreground">
                  {report.active_filter_summary.adults} adt / {report.active_filter_summary.checked_bags} desp.
                </span>
              </div>
            </div>

            {/* Banco de Dados */}
            <div className="rounded-xl border border-border/80 bg-secondary/30 p-3.5 space-y-2">
              <div className="flex items-center justify-between font-bold text-foreground">
                <span className="flex items-center gap-1.5">
                  <Database className="h-3.5 w-3.5 text-primary" />
                  Distribuição no Banco ({report.database.total_records.toLocaleString("pt-BR")} registros)
                </span>
                <Badge variant="outline">
                  Rotas ativas: {report.database.active_routes_records.toLocaleString("pt-BR")}
                </Badge>
              </div>
              <div className="flex flex-wrap gap-2">
                {Object.entries(report.database.records_by_origin).map(([orig, cnt]) => (
                  <Badge key={orig} variant={orig === "VCP" ? "emerald" : "default"}>
                    Origem {orig}: {cnt.toLocaleString("pt-BR")}
                  </Badge>
                ))}
                {Object.entries(report.database.records_by_provider).map(([prov, cnt]) => (
                  <Badge key={prov} variant="secondary">
                    {prov}: {cnt.toLocaleString("pt-BR")}
                  </Badge>
                ))}
              </div>
            </div>

            {/* Origens ainda sem dados */}
            {report.missing_origins_pending_scan.length > 0 && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3">
                <div className="text-amber-200">
                  Origem configurada aguardando primeiro scan:{" "}
                  <strong>{report.missing_origins_pending_scan.join(", ")}</strong>
                </div>
                <Button size="xs" variant="outline" onClick={onTriggerScan}>
                  Escanear
                </Button>
              </div>
            )}

            {/* Avisos */}
            {report.warnings.length === 0 && clientAudit.issues.length === 0 ? (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-emerald-300">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                <span>
                  Nenhum problema detectado: 100% das tarifas, datas, parâmetros de passageiros e links estão íntegros.
                </span>
              </div>
            ) : (
              <div className="space-y-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-rose-200">
                <div className="font-bold">Alertas encontrados:</div>
                {[...report.warnings, ...clientAudit.issues].map((w, idx) => (
                  <div key={idx}>• {w}</div>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between pt-2">
              <span className="text-[11px] text-muted-foreground">
                Auditado em {new Date(report.checked_at).toLocaleTimeString("pt-BR")}
              </span>
              <Button size="sm" onClick={onRevalidate} disabled={loading}>
                <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
                Revalidar Agora
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
