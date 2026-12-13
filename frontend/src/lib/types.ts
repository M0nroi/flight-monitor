export type OriginFilter = string;

export type SortMode = "smart_score" | "price" | "duration" | "discount";
export type StopsFilter = "all" | "direct" | "one_stop";
export type ProviderFilter = "all" | "Google Flights" | "Kiwi";

export interface DynamicFiltersState {
  sortBy: SortMode;
  stops: StopsFilter;
  provider: ProviderFilter;
  searchQuery: string;
  perPerson: boolean;
  selectedMonth: string | null;
}

export interface DestinationConfig {
  code: string;
  name: string;
  alt_airports?: string[];
  origins?: string[];
  alert_price_threshold?: number | null;
  trip_type?: string;
  min_stay_days?: number;
  max_stay_days?: number;
  max_jumps?: number;
  preferred_hubs?: string[];
}

export interface SmartRoutingConfig {
  enabled: boolean;
  max_jumps: number; // Padrão: 1 (1..3)
  include_in_18m_scan: boolean;
  min_savings_amount: number;
  min_savings_pct: number;
  transfer_buffer_days: number;
  max_hubs_per_hop: number;
  max_months_live: number;
  preferred_hubs: string[];
  include_ground_tips: boolean;
  include_positioning: boolean;
}

export interface AppConfig {
  search: {
    origin: string;
    origins?: string[];
    available_origins?: { code: string; name: string }[];
    destinations: DestinationConfig[];
    default_trip_type: string;
    departure_start_date: string;
    departure_end_date: string;
    default_min_stay_days: number;
    default_max_stay_days: number;
    adults: number;
    children: number;
    infants_on_lap: number;
    carry_on_bags: number;
    checked_bags: number;
    seat_type: string;
    max_stops: number | null;
    currency: string;
    min_discount_percent_deal: number;
    smart_routing?: SmartRoutingConfig;
  };
  monitoring?: {
    enabled: boolean;
    interval_minutes: number;
    sound_alert?: boolean;
  };
  notifications?: {
    telegram?: { enabled: boolean; bot_token: string; chat_id: string };
    whatsapp?: { enabled: boolean; webhook_url: string; phone_number: string };
  };
  providers?: {
    google_flights?: boolean;
    kiwi_api_key?: string;
  };
}

export interface RouteDecision {
  verdict: "COMPRAR_AGORA" | "MONITORAR" | "AGUARDAR";
  label: string;
  current_ref_price: number;
  live_min_price: number | null;
  historical_min_price: number | null;
  median_price: number;
  p10_price: number | null;
  p25_price: number | null;
  alert_price: number | null;
  discount_vs_median_pct: number;
  reason: string;
}

export interface FlightRecord {
  id?: number;
  origin: string;
  destination: string;
  route?: string;
  departure_date: string;
  departure_time?: string;
  return_date?: string | null;
  trip_type?: string;
  price: number;
  price_brl?: number;
  price_per_person?: number;
  smart_score?: number;
  is_cheapest?: boolean;
  is_best_value?: boolean;
  is_error_fare?: boolean;
  currency?: string;
  airlines: string;
  stops: number;
  duration_minutes: number;
  adults: number;
  children: number;
  infants_on_lap?: number;
  carry_on_bags: number;
  checked_bags: number;
  seat_type?: string;
  provider: string;
  is_deal?: number | boolean;
  deal_type?: string | null;
  historical_discount?: number | null;
  found_at?: string;
  google_link?: string;
  kiwi_link?: string;
  skyscanner_link?: string;
  kayak_link?: string;
  provider_link?: string;
  deep_link?: string;
  data_validated?: boolean;
}

export interface MonthlyStat {
  year_month: string;
  month_name: string;
  origin?: string;
  destination?: string;
  total_samples: number;
  min_price: number | null;
  avg_price: number | null;
  max_price: number | null;
  cheapest_provider: string;
  cheapest_airline: string;
  cheapest_date?: string;
  cheapest_return_date?: string | null;
  savings_vs_other_months?: number;
  savings_pct?: number;
  google_link?: string;
  kiwi_link?: string;
  skyscanner_link?: string;
  kayak_link?: string;
  provider_link?: string;
  data_validated?: boolean;
}

export interface RouteStats {
  total_samples: number;
  min_price: number | null;
  avg_price: number | null;
  max_price: number | null;
  median_price: number | null;
  p10_price: number | null;
  p25_price: number | null;
  live_min_price: number | null;
  decision?: RouteDecision | null;
  cheapest_provider: string;
  cheapest_airline: string;
  cheapest_flight?: FlightRecord | null;
}

export interface BestStrategyBrief {
  id?: string;
  path_label: string;
  hubs: string[];
  jumps: number;
  year_month: string;
  month_name: string;
  total_price: number;
  baseline_price: number | null;
  net_savings: number;
  savings_pct: number;
  is_cheaper_than_direct: boolean;
  strategy_label?: string;
}

export interface Full18mGridCell {
  year_month: string;
  month_name: string;
  direct_price: number | null;
  direct_airline?: string | null;
  direct_provider?: string | null;
  direct_origin?: string | null;
  direct_destination?: string | null;
  direct_date?: string | null;
  direct_return_date?: string | null;
  direct_link?: string | null;
  direct_samples?: number;
  jump_price: number | null;
  jump_path?: string | null;
  jump_jumps?: number | null;
  jump_destination?: string | null;
  jump_savings: number;
  jump_savings_pct: number;
  jump_is_cheaper: boolean;
  winner: "jump" | "direct" | "pending";
}

export interface DestinationOverviewItem {
  code: string;
  name: string;
  alt_airports?: string[];
  origins?: string[];
  trip_type?: string;
  min_stay_days?: number;
  max_stay_days?: number;
  alert_price_threshold?: number | null;
  max_jumps?: number;
  preferred_hubs?: string[];
  min_price: number | null;
  avg_price: number | null;
  median_price: number | null;
  p10_price?: number | null;
  live_min_price?: number | null;
  decision?: RouteDecision | null;
  cheapest_provider: string;
  cheapest_airline: string;
  cheapest_flight?: FlightRecord | null;
  smart_score?: number | null;
  total_samples: number;
  months_covered?: number;
  best_month?: MonthlyStat | null;
  best_strategy?: BestStrategyBrief | null;
}

export type OverviewMap = Record<string, DestinationOverviewItem>;

export interface CountryCitySummary {
  code: string;
  name: string;
  min_price: number | null;
  median_price: number | null;
  avg_price: number | null;
  airline: string;
  provider: string;
  total_samples: number;
  decision?: RouteDecision | null;
}

export interface CountryRankingItem {
  rank: number | "--";
  badge: string;
  country: string;
  flag: string;
  min_price: number | null;
  avg_price: number | null;
  median_price: number | null;
  cheapest_destination?: {
    code: string;
    airport_code?: string;
    name: string;
    price: number;
    airline: string;
    provider: string;
    origin: string;
    decision?: RouteDecision | null;
  } | null;
  cheapest_flight?: FlightRecord | null;
  best_month?: MonthlyStat | null;
  cities: CountryCitySummary[];
  total_cities: number;
  total_samples: number;
  has_data: boolean;
}

export interface CountryRankingsResponse {
  origin: string;
  available_origins: { code: string; name: string }[];
  total_countries: number;
  smart_insights: string[];
  rankings: CountryRankingItem[];
}

export interface DestinationDetailResponse {
  destination: string;
  airports_included: string[];
  origin: string;
  trip_type?: string;
  alert_price_threshold?: number | null;
  route_config?: DestinationConfig;
  stats: RouteStats;
  decision?: RouteDecision | null;
  best_month?: MonthlyStat | null;
  monthly_stats: MonthlyStat[];
  full_18m_grid?: Full18mGridCell[];
  flights: FlightRecord[];
  trends: {
    departure_date: string;
    min_price: number;
    avg_price: number;
    sample_return?: string | null;
  }[];
  smart_strategies?: SmartStrategyItem[];
  smart_routing_config?: SmartRoutingConfig;
  validation?: {
    is_valid: boolean;
    checked_count: number;
    valid_count: number;
    valid_links_pct: number;
    passengers_synced: boolean;
    duplicates_found: number;
    warnings: string[];
    checked_at: string;
  };
  search_params: {
    adults: number;
    children: number;
    carry_on_bags: number;
    checked_bags: number;
    seat_type: string;
  };
}

export interface ScanStatus {
  is_running: boolean;
  current_destination: string;
  completed: number;
  total: number;
  progress: number;
  last_run: string | null;
  error: string | null;
}

export interface MonitorStatus {
  enabled: boolean;
  interval_minutes: number;
  last_auto_trigger: string | null;
}

export interface ValidationReport {
  status: "ok" | "warning";
  is_valid: boolean;
  valid_links_pct: number;
  checked_items: number;
  valid_items: number;
  duplicates_found: number;
  passengers_synced: boolean;
  warnings: string[];
  missing_origins_pending_scan: string[];
  database: {
    total_records: number;
    active_routes_records: number;
    records_by_origin: Record<string, number>;
    records_by_provider: Record<string, number>;
    invalid_price_records: number;
    last_record_at: string | null;
  };
  providers: {
    google_flights: { enabled: boolean; status: string };
    kiwi_graphql: { enabled: boolean; status: string };
  };
  active_filter_summary: {
    origins: string[];
    destinations_count: number;
    airports_monitored: string[];
    adults: number;
    children: number;
    carry_on_bags: number;
    checked_bags: number;
    seat_type: string;
  };
  checked_at: string;
}

export type WorkspaceId = "client" | "search" | "strategies" | "deals" | "countries" | "destinations";
export type AdvancedSearchMode = "flexible" | "hub_combo" | "open_jaw";

export interface GroundTip {
  leg_index?: number;
  from?: string;
  to?: string;
  mode: string;
  duration_hint: string;
  est_cost_brl: number;
  note: string;
}

export interface SmartStrategyLeg extends FlightRecord {
  ground_alternative?: GroundTip;
}

export interface SmartStrategyItem {
  id: string;
  origin: string;
  destination: string;
  hub: string;
  hubs: string[];
  path_nodes: string[];
  path_label: string;
  jumps: number;
  tickets_count: number;
  strategy_type: string;
  strategy_label: string;
  year_month: string;
  month_name: string;
  trip_type: string;
  departure_date: string;
  return_date?: string | null;
  transfer_buffer_days: number;
  currency: string;
  combo_total_price: number;
  total_price: number;
  total_price_brl: number;
  price_per_person?: number;
  baseline_price: number | null;
  baseline_price_brl?: number | null;
  baseline_flight?: FlightRecord | null;
  net_savings: number;
  net_savings_brl?: number;
  savings_pct: number;
  is_cheaper_than_direct: boolean;
  meets_savings_threshold?: boolean;
  total_duration_minutes?: number;
  total_stops?: number;
  smart_score?: number;
  adults?: number;
  children?: number;
  legs: SmartStrategyLeg[];
  leg1?: SmartStrategyLeg | null;
  leg2?: SmartStrategyLeg | null;
  ground_tips?: GroundTip[];
  google_multicity_link?: string;
  kayak_multicity_link?: string;
  found_at?: string;
  updated_at?: string;
}

export interface MonthlyJumpComparison {
  year_month: string;
  month_name: string;
  best_jump_price: number;
  direct_price: number | null;
  best_savings: number;
  best_savings_pct: number;
  best_path: string;
  destination: string;
  jumps: number;
  is_cheaper: boolean;
  count: number;
}

export interface SmartStrategiesStatus {
  is_running: boolean;
  mode: string;
  max_jumps: number;
  current_task: string;
  completed: number;
  total: number;
  progress: number;
  strategies_found: number;
  cheaper_count: number;
  best_savings: number;
  last_run: string | null;
  error: string | null;
}

export interface SmartStrategiesResponse {
  origin: string;
  destination: string;
  max_jumps: number;
  config: SmartRoutingConfig;
  status: SmartStrategiesStatus;
  summary: {
    total_strategies: number;
    cheaper_count: number;
    optimized_destinations_count: number;
    optimized_destinations: string[];
    best_savings_amount: number;
    best_savings_pct: number;
    best_path: string | null;
    best_month: string | null;
    months_covered: number;
    months_with_jump?: number;
  };
  full_18m_grid?: Full18mGridCell[];
  monthly_comparison: MonthlyJumpComparison[];
  strategies: SmartStrategyItem[];
}

export interface AdvancedSearchRequest {
  mode: AdvancedSearchMode;
  origins: string[];
  destinations: string[];
  open_jaw_return_origins: string[];
  trip_type: "round-trip" | "one-way";
  dep_start: string;
  dep_end: string;
  exact_return_date: string | null;
  min_stay_days: number;
  max_stay_days: number;
  weekdays_only: number[] | null;
  adults: number;
  children: number;
  infants_on_lap: number;
  carry_on_bags: number;
  checked_bags: number;
  seat_type: string;
  max_stops: number | null;
  max_price: number | null;
  quote_currency: "BRL" | "USD" | "EUR";
  providers: string[];
  fetch_live: boolean;
  max_live_combinations: number;
  max_jumps?: number;
  transfer_buffer_days?: number;
  preferred_hubs?: string[];
  scan_18_months?: boolean;
  include_positioning?: boolean;
}

export interface MatrixCell {
  departure_date: string;
  destination: string;
  origin: string;
  return_date?: string | null;
  min_price: number;
  min_price_brl?: number;
  currency?: string;
  airline: string;
  provider: string;
  smart_score?: number;
  google_link?: string;
  kiwi_link?: string;
  skyscanner_link?: string;
  kayak_link?: string;
  provider_link?: string;
}

export interface HubComboItem {
  id?: string;
  origin: string;
  hub: string;
  hubs?: string[];
  path_nodes?: string[];
  path_label?: string;
  jumps?: number;
  tickets_count?: number;
  strategy_type?: string;
  strategy_label?: string;
  year_month?: string;
  month_name?: string;
  destination: string;
  departure_date: string;
  return_date?: string | null;
  transfer_buffer_days?: number;
  currency: string;
  combo_total_price: number;
  baseline_price: number | null;
  baseline_flight?: FlightRecord | null;
  net_savings: number;
  savings_pct: number;
  is_cheaper_than_direct: boolean;
  smart_score?: number;
  legs?: SmartStrategyLeg[];
  leg1: SmartStrategyLeg;
  leg2: SmartStrategyLeg;
  ground_tips?: GroundTip[];
  google_multicity_link?: string;
  kayak_multicity_link?: string;
}

export interface OpenJawComboItem {
  origin: string;
  city_in: string;
  city_out: string;
  departure_date: string;
  return_date: string;
  currency: string;
  total_price: number;
  roundtrip_reference_price: number | null;
  savings_vs_roundtrip: number;
  outbound: FlightRecord;
  inbound: FlightRecord;
  google_multicity_link: string;
  kayak_multicity_link: string;
  links_validated: boolean;
}

export interface AdvancedSearchResponse {
  is_running: boolean;
  mode: AdvancedSearchMode;
  quote_currency: "BRL" | "USD" | "EUR";
  fx_rates: Record<string, number>;
  progress: number;
  completed: number;
  total: number;
  status_text: string;
  error: string | null;
  results: FlightRecord[];
  matrix: MatrixCell[];
  hub_combos: HubComboItem[];
  open_jaw_combos: OpenJawComboItem[];
  summary?: {
    total_results: number;
    min_price: number | null;
    min_price_currency: string;
    min_route: string | null;
    best_score: number | null;
    best_score_route: string | null;
    error_fares_count: number;
    hub_combos_count: number;
    open_jaw_count: number;
    best_combo_savings: number;
  } | null;
  validation?: {
    is_valid: boolean;
    checked_count: number;
    valid_count: number;
    valid_links_pct: number;
    passengers_synced: boolean;
    duplicates_found: number;
    warnings: string[];
    checked_at: string;
  } | null;
  last_run: string | null;
}

export interface IntelligenceConfig {
  miles_cpm: Record<string, number>;
  transfer_bonus_pct: number;
  fx_spread_iof_pct: number;
  include_baggage_all_in: boolean;
}

export interface BaggageAllInInfo {
  base_price_brl: number;
  estimated_checked_bag_fee_brl: number;
  all_in_price_brl: number;
  bag_fee_reason: string;
  is_ultra_low_cost: boolean;
  has_low_cost_bag_trap: boolean;
}

export interface MilesOptionItem {
  program_id: string;
  program_name: string;
  badge: string;
  model_type: "tabela_fixa" | "estimativa_mercado" | string;
  note: string;
  corridor: string;
  season_label: string;
  points_per_pax: number;
  total_points: number;
  cpm_brl: number;
  cpm_with_bonus_brl: number;
  bonus_pct_applied: number;
  taxes_brl: number;
  extra_bag_fee_brl: number;
  bags_included_per_pax: number;
  total_brl: number;
  total_brl_with_bonus: number;
  savings_vs_cash_brl: number;
  savings_vs_cash_pct: number;
  savings_with_bonus_brl: number;
  savings_with_bonus_pct: number;
  is_cheaper_than_cash: boolean;
  is_cheaper_with_bonus: boolean;
  program_link: string;
  seats_aero_link: string;
}

export interface StopoverOpportunity {
  airline: string;
  hub: string;
  hubs: string[];
  max_days: number;
  title: string;
  benefit: string;
  url: string;
}

export interface ClientRouteIntelligence {
  code: string;
  name: string;
  origin: string;
  best_month_name?: string | null;
  best_year_month?: string | null;
  departure_date?: string | null;
  return_date?: string | null;
  months_covered: number;
  decision?: RouteDecision | null;
  direct: {
    base_price_brl: number | null;
    baggage?: BaggageAllInInfo | null;
    all_in_price_brl: number | null;
    airline?: string | null;
    provider?: string | null;
    stops?: number | null;
    duration_minutes?: number | null;
    google_link?: string | null;
    kiwi_link?: string | null;
    skyscanner_link?: string | null;
    kayak_link?: string | null;
    provider_link?: string | null;
  };
  jump?: {
    path_label: string;
    jumps: number;
    year_month?: string | null;
    month_name?: string | null;
    base_price_brl: number;
    estimated_checked_bag_fee_brl: number;
    all_in_price_brl: number;
    savings_all_in_brl: number;
    savings_all_in_pct: number;
    beats_direct_all_in: boolean;
    has_low_cost_bag_trap: boolean;
    google_multicity_link?: string | null;
    kayak_multicity_link?: string | null;
    legs?: FlightRecord[];
  } | null;
  miles: {
    corridor: string;
    season_label: string;
    best_option?: MilesOptionItem | null;
    options: MilesOptionItem[];
    links: Record<string, string>;
  };
  stopovers: StopoverOpportunity[];
  winner: {
    strategy: "direct" | "jump" | "miles";
    label: string;
    all_in_price_brl: number | null;
    savings_vs_direct_brl: number;
    savings_vs_direct_pct: number;
  };
  proposal_whatsapp_text: string;
}

export interface ClientConsolidatedResponse {
  origin: string;
  generated_at: string;
  intelligence_config: IntelligenceConfig;
  search_profile: {
    adults: number;
    children: number;
    infants_on_lap: number;
    carry_on_bags: number;
    checked_bags: number;
    seat_type: string;
    currency: string;
  };
  summary: {
    total_routes: number;
    wins_direct: number;
    wins_jump: number;
    wins_miles: number;
    max_savings_brl: number;
    best_opportunity?: {
      code: string;
      name: string;
      strategy: "direct" | "jump" | "miles";
      label: string;
      all_in_price_brl: number | null;
      savings_vs_direct_brl: number;
      savings_vs_direct_pct: number;
    } | null;
  };
  routes: ClientRouteIntelligence[];
}

export interface CurrencyArbitrageQuote {
  market_id: string;
  label: string;
  gl: string;
  currency: string;
  native_price: number;
  fx_rate_used: number;
  spread_iof_pct: number;
  net_brl: number;
  airlines: string;
  stops: number;
  url: string;
}

export interface CurrencyArbitrageResponse {
  origin: string;
  destination: string;
  departure_date: string;
  return_date?: string | null;
  fx_spread_iof_pct: number;
  best_market?: CurrencyArbitrageQuote | null;
  br_reference_brl?: number | null;
  savings_brl: number;
  savings_pct: number;
  quotes: CurrencyArbitrageQuote[];
  checked_at: string;
}
