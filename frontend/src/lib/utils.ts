import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatBRL(value: number | null | undefined, showDecimals = false): string {
  return formatCurrency(value, "BRL", showDecimals);
}

export function formatCurrency(
  value: number | null | undefined,
  currency = "BRL",
  showDecimals = false
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "--";
  const curr = (currency || "BRL").toUpperCase();
  const locale = curr === "USD" ? "en-US" : "pt-BR";
  return value.toLocaleString(locale, {
    style: "currency",
    currency: curr,
    minimumFractionDigits: showDecimals ? 2 : 0,
    maximumFractionDigits: showDecimals ? 2 : 0,
  });
}

export function formatDuration(minutes: number | null | undefined): string {
  if (!minutes || minutes <= 0) return "--";
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  return `${hrs}h ${String(mins).padStart(2, "0")}m`;
}

export function formatDateBR(isoDate: string | null | undefined): string {
  if (!isoDate) return "--";
  const parts = isoDate.split("-");
  if (parts.length !== 3) return isoDate;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
}

export function buildWhatsAppShareUrl(flight: {
  origin: string;
  destination: string;
  price: number;
  departure_date: string;
  return_date?: string | null;
  provider_link?: string;
  google_link?: string;
}): string {
  const link = flight.provider_link || flight.google_link || "";
  const dates = flight.return_date
    ? `${formatDateBR(flight.departure_date)} a ${formatDateBR(flight.return_date)}`
    : formatDateBR(flight.departure_date);
  const text = `✈️ Oferta FlyDeal: ${flight.origin} ➔ ${flight.destination} por ${formatBRL(flight.price)} (${dates}) — ${link}`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}
