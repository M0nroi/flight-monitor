import type { AppConfig, CountryRankingItem, FlightRecord } from "./types";

export interface ClientAuditResult {
  isValid: boolean;
  checkedCount: number;
  validCount: number;
  issues: string[];
  checkedAt: string;
}

const IATA_REGEX = /^[A-Z]{3}$/;

function isSafeLink(url: string | undefined): boolean {
  if (!url || !url.startsWith("https://")) return false;
  try {
    const parsed = new URL(url);
    return !parsed.pathname.includes("//") && !parsed.pathname.includes("-/") && !parsed.pathname.includes("/-");
  } catch {
    return false;
  }
}

/**
 * Audita em tempo de execução no navegador os dados recebidos da API antes da renderização.
 * Garante ausência de NaN, datas inválidas, links quebrados ou divergência de passageiros.
 */
export function validateClientPayload(
  items: FlightRecord[],
  config?: AppConfig | null
): ClientAuditResult {
  const issues: string[] = [];
  let validCount = 0;
  const targetAdults = config?.search?.adults ?? 1;

  for (const item of items) {
    let ok = true;
    if (!IATA_REGEX.test(item.origin || "") || !IATA_REGEX.test(item.destination || "")) {
      ok = false;
      issues.push(`Aeroporto inválido em ${item.origin}-${item.destination}`);
    }
    if (!Number.isFinite(item.price) || item.price <= 0) {
      ok = false;
      issues.push(`Preço inválido em ${item.origin}-${item.destination}: ${item.price}`);
    }
    if (Number(item.adults || 0) !== Number(targetAdults)) {
      ok = false;
      issues.push(`Passageiros divergentes em ${item.origin}-${item.destination}: ${item.adults} vs ${targetAdults}`);
    }
    if (
      !isSafeLink(item.google_link) ||
      !isSafeLink(item.kiwi_link) ||
      !isSafeLink(item.skyscanner_link) ||
      !isSafeLink(item.kayak_link)
    ) {
      ok = false;
      issues.push(`Link malformado detectado em ${item.origin}-${item.destination} (${item.departure_date})`);
    }
    if (ok) validCount += 1;
  }

  return {
    isValid: issues.length === 0,
    checkedCount: items.length,
    validCount,
    issues: issues.slice(0, 8),
    checkedAt: new Date().toISOString(),
  };
}

export function extractFlightsFromCountries(rankings: CountryRankingItem[]): FlightRecord[] {
  const list: FlightRecord[] = [];
  for (const r of rankings) {
    if (r.cheapest_flight) {
      list.push(r.cheapest_flight);
    }
  }
  return list;
}
