import type { DynamicFiltersState, FlightRecord } from "./types";

export function applyFlightFilters(
  flights: FlightRecord[],
  filters: DynamicFiltersState
): FlightRecord[] {
  const q = filters.searchQuery.trim().toLowerCase();

  const filtered = flights.filter((f) => {
    if (filters.stops === "direct" && f.stops !== 0) return false;
    if (filters.stops === "one_stop" && f.stops > 1) return false;
    if (filters.provider !== "all" && f.provider !== filters.provider) return false;
    if (filters.selectedMonth && !f.departure_date.startsWith(filters.selectedMonth)) return false;

    if (q) {
      const hay = `${f.origin} ${f.destination} ${f.airlines} ${f.departure_date} ${f.return_date || ""} ${f.provider}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    switch (filters.sortBy) {
      case "smart_score":
        return (b.smart_score || 0) - (a.smart_score || 0) || a.price - b.price;
      case "duration":
        return (a.duration_minutes || 9999) - (b.duration_minutes || 9999) || a.price - b.price;
      case "discount":
        return (b.historical_discount || -999) - (a.historical_discount || -999) || a.price - b.price;
      case "price":
      default:
        return a.price - b.price;
    }
  });
}

export function getDisplayPrice(flight: FlightRecord, perPerson: boolean): number {
  if (!perPerson) return flight.price;
  if (flight.price_per_person && flight.price_per_person > 0) return flight.price_per_person;
  const pax = Math.max(1, (flight.adults || 1) + (flight.children || 0));
  return Math.round((flight.price / pax) * 100) / 100;
}
