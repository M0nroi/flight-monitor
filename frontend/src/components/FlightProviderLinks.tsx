import { ExternalLink, Plane, Share2 } from "lucide-react";
import { buildWhatsAppShareUrl, cn } from "@/lib/utils";
import type { FlightRecord } from "@/lib/types";

interface FlightProviderLinksProps {
  flight: Pick<
    FlightRecord,
    | "origin"
    | "destination"
    | "price"
    | "departure_date"
    | "return_date"
    | "provider"
    | "google_link"
    | "kiwi_link"
    | "skyscanner_link"
    | "kayak_link"
    | "provider_link"
  > &
    Partial<Pick<FlightRecord, "adults" | "children" | "carry_on_bags" | "checked_bags" | "seat_type">>;
  compact?: boolean;
  showWhatsApp?: boolean;
}

export function FlightProviderLinks({ flight, compact = false, showWhatsApp = true }: FlightProviderLinksProps) {
  const isKiwi = flight.provider === "Kiwi";
  const btnCls = compact
    ? "inline-flex items-center justify-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold transition-all"
    : "inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all";

  const adt = flight.adults ?? 1;
  const chd = flight.children ?? 0;
  const carry = flight.carry_on_bags ?? 0;
  const checked = flight.checked_bags ?? 0;
  const paxSummary = `${adt} adt${chd > 0 ? ` + ${chd} chd` : ""}`;
  const bagSummary =
    carry > 0 || checked > 0
      ? ` · ${carry > 0 ? `${carry} mão` : ""}${carry > 0 && checked > 0 ? " + " : ""}${checked > 0 ? `${checked} desp.` : ""}`
      : "";
  const fullSummary = `${paxSummary}${bagSummary}`;

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <a
        href={flight.google_link || "#"}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          btnCls,
          !isKiwi
            ? "bg-primary text-primary-foreground shadow-sm ring-1 ring-indigo-400/60 hover:bg-primary/90"
            : "border border-indigo-500/30 bg-indigo-500/15 text-indigo-300 hover:bg-indigo-500/30"
        )}
        title={`Abrir resultados no Google Flights (${fullSummary})`}
      >
        <ExternalLink className="h-3 w-3" />
        Google
      </a>
      <a
        href={flight.kiwi_link || "#"}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(
          btnCls,
          isKiwi
            ? "bg-emerald-600 text-white shadow-sm ring-1 ring-emerald-400/60 hover:bg-emerald-500"
            : "border border-emerald-500/30 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/30"
        )}
        title={`Abrir resultados na Kiwi.com (${fullSummary})`}
      >
        Kiwi
      </a>
      <a
        href={flight.skyscanner_link || "#"}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(btnCls, "border border-sky-500/30 bg-sky-500/15 text-sky-300 hover:bg-sky-500/30")}
        title={`Abrir resultados no Skyscanner (${paxSummary} — ajuste malas no filtro interno do site)`}
      >
        <Plane className="h-3 w-3" />
        Sky
      </a>
      <a
        href={flight.kayak_link || "#"}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(btnCls, "border border-amber-500/30 bg-amber-500/15 text-amber-300 hover:bg-amber-500/30")}
        title={`Abrir resultados no Kayak (${fullSummary})`}
      >
        Kayak
      </a>
      {showWhatsApp && (
        <a
          href={buildWhatsAppShareUrl(flight)}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(btnCls, "border border-border bg-secondary/70 text-muted-foreground hover:bg-emerald-600/30 hover:text-emerald-200")}
          title="Compartilhar no WhatsApp"
        >
          <Share2 className="h-3 w-3" />
        </a>
      )}
    </div>
  );
}
