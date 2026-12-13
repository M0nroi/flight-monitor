import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Layers, MapPinned } from "lucide-react";
import { AdvancedSearchView } from "@/components/AdvancedSearchView";
import { ClientHubView } from "@/components/ClientHubView";
import { ConfigDialog } from "@/components/ConfigDialog";
import { CountryRankingView } from "@/components/CountryRankingView";
import { DataValidationDialog } from "@/components/DataValidationDialog";
import { DealsRadarView } from "@/components/DealsRadarView";
import { DestinationDetailView } from "@/components/DestinationDetailView";
import {
  MonitoredRoutesManager,
  type BatchAnalyzePayload,
  type BulkDestinationPayload,
} from "@/components/MonitoredRoutesManager";
import { RouteSelectorBar } from "@/components/RouteSelectorBar";
import { SidebarNav } from "@/components/SidebarNav";
import { StrategiesView, type StrategyScanPayload } from "@/components/StrategiesView";
import { TopContextBar } from "@/components/TopContextBar";
import { getAirportMeta } from "@/lib/airports";
import type {
  AdvancedSearchRequest,
  AdvancedSearchResponse,
  AppConfig,
  ClientConsolidatedResponse,
  CountryRankingsResponse,
  DestinationDetailResponse,
  DynamicFiltersState,
  FlightRecord,
  IntelligenceConfig,
  MonitorStatus,
  OriginFilter,
  OverviewMap,
  ScanStatus,
  SmartStrategiesResponse,
  SmartStrategiesStatus,
  ValidationReport,
  WorkspaceId,
} from "@/lib/types";
import { cn } from "@/lib/utils";
import { extractFlightsFromCountries, validateClientPayload } from "@/lib/validator";

interface ToastMsg {
  id: number;
  message: string;
  tone: "info" | "success" | "warning" | "error";
}

const DEFAULT_FILTERS: DynamicFiltersState = {
  sortBy: "smart_score",
  stops: "all",
  provider: "all",
  searchQuery: "",
  perPerson: false,
  selectedMonth: null,
};

function isValidWorkspace(val: string | null): val is WorkspaceId {
  return (
    val === "client" ||
    val === "search" ||
    val === "strategies" ||
    val === "deals" ||
    val === "countries" ||
    val === "destinations"
  );
}

export default function App() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [overview, setOverview] = useState<OverviewMap>({});
  const [clientOverview, setClientOverview] = useState<ClientConsolidatedResponse | null>(null);
  const [deals, setDeals] = useState<FlightRecord[]>([]);
  const [countryRankings, setCountryRankings] = useState<CountryRankingsResponse | null>(null);
  const [destDetail, setDestDetail] = useState<DestinationDetailResponse | null>(null);
  const [strategiesData, setStrategiesData] = useState<SmartStrategiesResponse | null>(null);

  const [scanStatus, setScanStatus] = useState<ScanStatus | null>(null);
  const [recStatus, setRecStatus] = useState<ScanStatus | null>(null);
  const [advState, setAdvState] = useState<AdvancedSearchResponse | null>(null);
  const [strategiesStatus, setStrategiesStatus] = useState<SmartStrategiesStatus | null>(null);
  const [monitorStatus, setMonitorStatus] = useState<MonitorStatus | null>(null);
  const [validationReport, setValidationReport] = useState<ValidationReport | null>(null);

  const [workspace, setWorkspace] = useState<WorkspaceId>(() => {
    try {
      const saved = localStorage.getItem("flydeal_workspace");
      if (isValidWorkspace(saved)) return saved;
    } catch {
      // ignore
    }
    return "client";
  });

  const [activeDestCode, setActiveDestCode] = useState<string>(() => {
    try {
      const saved = (localStorage.getItem("flydeal_active_tab") || "").trim().toUpperCase();
      if (/^[A-Z]{3}$/.test(saved)) return saved;
    } catch {
      // ignore
    }
    return "LIS";
  });

  const [originFilter, setOriginFilter] = useState<OriginFilter>(() => {
    try {
      const saved = (localStorage.getItem("flydeal_origin") || "").trim().toUpperCase();
      if (saved === "ALL" || /^[A-Z]{3}$/.test(saved)) return saved;
    } catch {
      // ignore
    }
    return "ALL";
  });

  const [filters, setFilters] = useState<DynamicFiltersState>(DEFAULT_FILTERS);
  const [destViewMode, setDestViewMode] = useState<"manager" | "detail">("manager");
  const strategyDestFilterRef = useRef<string>("ALL");
  const [loadingTab, setLoadingTab] = useState(false);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [validationOpen, setValidationOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastMsg[]>([]);

  const prevScanRunningRef = useRef(false);
  const prevRecRunningRef = useRef(false);
  const prevAdvRunningRef = useRef(false);
  const prevStratRunningRef = useRef(false);

  const pushToast = useCallback((message: string, tone: ToastMsg["tone"] = "info") => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const refreshValidation = useCallback(async () => {
    setLoadingAudit(true);
    try {
      const res = await fetch("/api/health/validation");
      if (res.ok) {
        const data: ValidationReport = await res.json();
        setValidationReport(data);
      }
    } catch (err) {
      console.error("Erro na validação:", err);
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  const fetchOverviewAndConfig = useCallback(async (orig: OriginFilter) => {
    try {
      const [cfgRes, ovRes, dealsRes] = await Promise.all([
        fetch("/api/config"),
        fetch(`/api/overview?origin=${orig}`),
        fetch(`/api/deals?origin=${orig}`),
      ]);
      if (cfgRes.ok) {
        const cfg: AppConfig = await cfgRes.json();
        setConfig(cfg);
      }
      if (ovRes.ok) {
        const ov: OverviewMap = await ovRes.json();
        setOverview(ov);
      }
      if (dealsRes.ok) {
        const dl: FlightRecord[] = await dealsRes.json();
        setDeals(dl);
      }
    } catch (err) {
      console.error("Erro ao carregar config/overview:", err);
    }
  }, []);

  const fetchWorkspaceData = useCallback(
    async (ws: WorkspaceId, destCode: string, orig: OriginFilter, stratDestOverride?: string) => {
      if (ws === "search") return;
      setLoadingTab(true);
      try {
        if (ws === "client") {
          const res = await fetch(`/api/client-overview?origin=${orig}`);
          if (res.ok) setClientOverview(await res.json());
        } else if (ws === "strategies") {
          const effStratDest = (stratDestOverride ?? strategyDestFilterRef.current ?? "ALL").toUpperCase();
          const destQuery = effStratDest && effStratDest !== "ALL" ? `&destination=${encodeURIComponent(effStratDest)}` : "";
          const res = await fetch(`/api/strategies?origin=${orig}${destQuery}&months_ahead=18`);
          if (res.ok) {
            const payload: SmartStrategiesResponse = await res.json();
            setStrategiesData(payload);
            if (payload.status) {
              prevStratRunningRef.current = Boolean(payload.status.is_running);
              setStrategiesStatus(payload.status);
            }
          }
        } else if (ws === "deals") {
          const res = await fetch(`/api/deals?origin=${orig}`);
          if (res.ok) setDeals(await res.json());
        } else if (ws === "countries") {
          const res = await fetch(`/api/country-rankings?origin=${orig}`);
          if (res.ok) setCountryRankings(await res.json());
        } else if (ws === "destinations") {
          const res = await fetch(`/api/flights/${destCode}?origin=${orig}`);
          if (res.ok) setDestDetail(await res.json());
        }
      } catch (err) {
        console.error("Erro ao carregar workspace:", err);
      } finally {
        setLoadingTab(false);
      }
    },
    []
  );

  const reloadAllData = useCallback(async () => {
    await Promise.all([
      fetchOverviewAndConfig(originFilter),
      fetchWorkspaceData(workspace, activeDestCode, originFilter),
      refreshValidation(),
    ]);
  }, [workspace, activeDestCode, originFilter, fetchOverviewAndConfig, fetchWorkspaceData, refreshValidation]);

  // Carrega dados do workspace ativo quando trocar aba, destino ou origem (sem re-disparar auditoria inteira!)
  useEffect(() => {
    fetchWorkspaceData(workspace, activeDestCode, originFilter);
  }, [fetchWorkspaceData, workspace, activeDestCode, originFilter]);

  // Recarrega overview + config apenas quando a origem mudar
  useEffect(() => {
    fetchOverviewAndConfig(originFilter);
  }, [fetchOverviewAndConfig, originFilter]);

  // Boot inicial único (pós-load / F5): status de background jobs + auditoria inicial
  useEffect(() => {
    refreshValidation();

    fetch("/api/monitor/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setMonitorStatus(d))
      .catch(() => {});

    fetch("/api/scan/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          prevScanRunningRef.current = Boolean(d.is_running);
          setScanStatus(d);
        }
      })
      .catch(() => {});

    fetch("/api/recommendation-scan/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d) {
          prevRecRunningRef.current = Boolean(d.is_running);
          setRecStatus(d);
        }
      })
      .catch(() => {});

    fetch("/api/search/advanced/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: AdvancedSearchResponse | null) => {
        if (d) {
          prevAdvRunningRef.current = Boolean(d.is_running);
          setAdvState(d);
        }
      })
      .catch(() => {});

    fetch("/api/strategies/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: SmartStrategiesStatus | null) => {
        if (d) {
          prevStratRunningRef.current = Boolean(d.is_running);
          setStrategiesStatus(d);
        }
      })
      .catch(() => {});
  }, [refreshValidation]);

  // Polling contínuo persistente enquanto qualquer varredura ou busca estiver ativa
  useEffect(() => {
    if (!scanStatus?.is_running) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/scan/status");
        if (!res.ok) return;
        const st: ScanStatus = await res.json();
        setScanStatus(st);
        if (prevScanRunningRef.current && !st.is_running) {
          prevScanRunningRef.current = false;
          pushToast(`Varredura finalizada! (${st.last_run || ""})`, "success");
          reloadAllData();
        }
      } catch {
        // ignore transient error
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [scanStatus?.is_running, reloadAllData, pushToast]);

  useEffect(() => {
    if (!recStatus?.is_running) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/recommendation-scan/status");
        if (!res.ok) return;
        const st: ScanStatus = await res.json();
        setRecStatus(st);
        if (prevRecRunningRef.current && !st.is_running) {
          prevRecRunningRef.current = false;
          pushToast(`Análise de 18 meses finalizada! (${st.last_run || ""})`, "success");
          reloadAllData();
        }
      } catch {
        // ignore transient error
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [recStatus?.is_running, reloadAllData, pushToast]);

  useEffect(() => {
    if (!advState?.is_running) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/search/advanced/status");
        if (!res.ok) return;
        const st: AdvancedSearchResponse = await res.json();
        setAdvState(st);
        if (prevAdvRunningRef.current && !st.is_running) {
          prevAdvRunningRef.current = false;
          pushToast(
            st.error ? `Busca avançada falhou: ${st.error}` : st.status_text || "Busca avançada concluída!",
            st.error ? "error" : "success"
          );
          refreshValidation();
        }
      } catch {
        // ignore transient error
      }
    }, 1200);
    return () => clearInterval(timer);
  }, [advState?.is_running, pushToast, refreshValidation]);

  useEffect(() => {
    if (!strategiesStatus?.is_running) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/strategies/status");
        if (!res.ok) return;
        const st: SmartStrategiesStatus = await res.json();
        setStrategiesStatus(st);
        if (prevStratRunningRef.current && !st.is_running) {
          prevStratRunningRef.current = false;
          pushToast(
            st.error
              ? `Estratégias 18M falhou: ${st.error}`
              : st.current_task || "Análise de Estratégias & Jumps concluída!",
            st.error ? "error" : "success"
          );
          const effStratDest = strategyDestFilterRef.current || "ALL";
          const destQuery = effStratDest !== "ALL" ? `&destination=${encodeURIComponent(effStratDest)}` : "";
          fetch(`/api/strategies?origin=${originFilter}${destQuery}&months_ahead=18`)
            .then((r) => (r.ok ? r.json() : null))
            .then((d: SmartStrategiesResponse | null) => d && setStrategiesData(d))
            .catch(() => {});
          fetchOverviewAndConfig(originFilter);
          if (workspace === "client") {
            fetchWorkspaceData("client", activeDestCode, originFilter);
          } else if (workspace === "destinations") {
            fetchWorkspaceData("destinations", activeDestCode, originFilter);
          }
        }
      } catch {
        // ignore transient error
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [strategiesStatus?.is_running, originFilter, workspace, activeDestCode, fetchWorkspaceData, fetchOverviewAndConfig, pushToast]);

  const handleStrategyDestFilterChange = useCallback(
    (destCode: string) => {
      const normalized = (destCode || "ALL").trim().toUpperCase();
      strategyDestFilterRef.current = normalized;
      fetchWorkspaceData("strategies", activeDestCode, originFilter, normalized);
    },
    [activeDestCode, originFilter, fetchWorkspaceData]
  );

  const handleSelectWorkspace = (ws: WorkspaceId) => {
    setWorkspace(ws);
    if (ws === "destinations") {
      setDestViewMode("manager");
    }
    setFilters((prev) => ({ ...prev, selectedMonth: null }));
    try {
      localStorage.setItem("flydeal_workspace", ws);
    } catch {
      // ignore
    }
  };

  const handleSelectDestinationCode = (code: string) => {
    const normalized = code.trim().toUpperCase();
    setActiveDestCode(normalized);
    setWorkspace("destinations");
    setDestViewMode("detail");
    setFilters((prev) => ({ ...prev, selectedMonth: null }));
    try {
      localStorage.setItem("flydeal_active_tab", normalized);
      localStorage.setItem("flydeal_workspace", "destinations");
    } catch {
      // ignore
    }
  };

  // Resolve códigos alternativos (ex: ORY -> CDG, EWR -> JFK) para abrir o destino correto
  const resolveTabForAirport = (airportCode: string) => {
    const target = airportCode.toUpperCase();
    const dests = config?.search?.destinations || [];
    const match = dests.find(
      (d) =>
        d.code.toUpperCase() === target ||
        (d.alt_airports || []).some((alt) => alt.toUpperCase() === target)
    );
    handleSelectDestinationCode(match ? match.code.toUpperCase() : target);
  };

  const handleOriginChange = (orig: OriginFilter) => {
    const normalized = (orig || "ALL").trim().toUpperCase();
    setOriginFilter(normalized);
    try {
      localStorage.setItem("flydeal_origin", normalized);
    } catch {
      // ignore
    }
  };

  const handleRouteSelectorDestination = async (destValue: string, label?: string) => {
    if (destValue === "deals") {
      handleSelectWorkspace("deals");
      return;
    }
    if (destValue === "countries") {
      handleSelectWorkspace("countries");
      return;
    }
    const targetCode = destValue.trim().toUpperCase();
    const dests = config?.search?.destinations || [];
    const existing = dests.find(
      (d) =>
        d.code.toUpperCase() === targetCode ||
        (d.alt_airports || []).some((alt) => alt.toUpperCase() === targetCode)
    );
    if (existing) {
      handleSelectDestinationCode(existing.code.toUpperCase());
      return;
    }

    const meta = getAirportMeta(targetCode);
    const destName = label || (meta.country !== "Internacional" ? `${meta.city}, ${meta.country}` : targetCode);
    try {
      const res = await fetch(
        `/api/destinations/quick-add?code=${encodeURIComponent(targetCode)}&name=${encodeURIComponent(destName)}&alert_price=${meta.suggestedAlertPrice}`,
        { method: "POST" }
      );
      if (res.ok) {
        const data = await res.json();
        const finalCode = (data.code || targetCode).toUpperCase();
        pushToast(`Destino ${finalCode} (${destName}) adicionado! Clique em "Garimpar" para buscar voos.`, "success");
        await fetchOverviewAndConfig(originFilter);
        handleSelectDestinationCode(finalCode);
      } else {
        pushToast("Código IATA inválido para destino.", "error");
      }
    } catch {
      pushToast("Erro ao adicionar novo destino.", "error");
    }
  };

  const handleManageOrigin = async (code: string, name: string, action: "add" | "remove" | "set_primary") => {
    try {
      const res = await fetch(
        `/api/origins/manage?code=${encodeURIComponent(code)}&name=${encodeURIComponent(name)}&action=${action}`,
        { method: "POST" }
      );
      const data = await res.json();
      if (!res.ok) {
        pushToast(data.detail || "Não foi possível atualizar origens.", "warning");
        return;
      }
      if (action === "remove" && originFilter === code) {
        handleOriginChange("ALL");
      }
      pushToast(
        action === "add"
          ? `Origem ${code} fixada no monitoramento global!`
          : action === "remove"
          ? `Origem ${code} removida das buscas fixas.`
          : `Origem principal definida para ${code}.`,
        "success"
      );
      await reloadAllData();
    } catch {
      pushToast("Erro ao gerenciar origens.", "error");
    }
  };

  const handleScanSingleRoute = async (
    orig: string,
    destCode: string,
    destName: string,
    mode: "dates" | "18months"
  ) => {
    try {
      const url = `/api/scan/route?origin=${encodeURIComponent(orig)}&destination=${encodeURIComponent(destCode)}&dest_name=${encodeURIComponent(destName)}&mode=${mode}&auto_pin=true&force=true`;
      const res = await fetch(url, { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        pushToast(data.detail || "Erro ao iniciar garimpo da rota.", "error");
        return;
      }
      pushToast(data.message || `Garimpo ${orig} ➔ ${destCode} iniciado!`, "success");
      if (mode === "18months") {
        prevRecRunningRef.current = true;
        const stRes = await fetch("/api/recommendation-scan/status");
        if (stRes.ok) setRecStatus(await stRes.json());
      } else {
        prevScanRunningRef.current = true;
        const stRes = await fetch("/api/scan/status");
        if (stRes.ok) setScanStatus(await stRes.json());
      }
      await fetchOverviewAndConfig(originFilter);
    } catch {
      pushToast("Erro de conexão ao disparar garimpo da rota.", "error");
    }
  };

  const handleSwapRoute = async (newOrigin: string, newDest: string) => {
    const origMeta = getAirportMeta(newOrigin);
    handleOriginChange(newOrigin);
    await handleRouteSelectorDestination(newDest);
    pushToast(`Rota invertida: ${origMeta.city} (${newOrigin}) ➔ ${newDest}`, "info");
  };

  const handleTriggerScan = async (force = true) => {
    try {
      const res = await fetch(`/api/scan?force=${force}`, { method: "POST" });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        pushToast(`Erro ao iniciar varredura (HTTP ${res.status})${errText ? `: ${errText.slice(0, 80)}` : ""}`, "error");
        return;
      }
      const data = await res.json();
      if (data.status === "busy") {
        pushToast(data.message, "warning");
        return;
      }
      pushToast(data.message || "Varredura iniciada!", "info");
      prevScanRunningRef.current = true;
      const stRes = await fetch("/api/scan/status");
      if (stRes.ok) setScanStatus(await stRes.json());
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      pushToast(`Erro ao iniciar varredura${msg ? ` (${msg})` : "."}`, "error");
    }
  };

  const handleStopScan = async () => {
    try {
      const res = await fetch("/api/scan/stop", { method: "POST" });
      const data = await res.json();
      pushToast(data.message || "Parando varredura...", "warning");
    } catch {
      pushToast("Erro ao interromper varredura.", "error");
    }
  };

  const handleTriggerRecScan = async (force = true) => {
    try {
      const res = await fetch(`/api/recommendation-scan?force=${force}`, { method: "POST" });
      if (!res.ok) {
        const errText = await res.text().catch(() => "");
        pushToast(`Erro ao iniciar análise 18M (HTTP ${res.status})${errText ? `: ${errText.slice(0, 80)}` : ""}`, "error");
        return;
      }
      const data = await res.json();
      if (data.status === "busy") {
        pushToast(data.message, "warning");
        return;
      }
      pushToast(data.message || "Análise de 18 meses iniciada!", "success");
      prevRecRunningRef.current = true;
      const stRes = await fetch("/api/recommendation-scan/status");
      if (stRes.ok) setRecStatus(await stRes.json());
    } catch (err) {
      const msg = err instanceof Error ? err.message : "";
      pushToast(`Erro ao iniciar análise de 18 meses${msg ? ` (${msg})` : "."}`, "error");
    }
  };

  const handleStopRecScan = async () => {
    try {
      const res = await fetch("/api/recommendation-scan/stop", { method: "POST" });
      const data = await res.json();
      pushToast(data.message || "Parando análise dos 18 meses...", "warning");
    } catch {
      pushToast("Erro ao interromper análise.", "error");
    }
  };

  const handleStartAdvSearch = async (req: AdvancedSearchRequest) => {
    try {
      const res = await fetch("/api/search/advanced/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(req),
      });
      if (!res.ok) {
        const errData = await res.json().catch(() => ({}));
        pushToast(errData.detail || "Erro ao iniciar busca avançada.", "error");
        return;
      }
      const data: AdvancedSearchResponse = await res.json();
      prevAdvRunningRef.current = Boolean(data.is_running);
      setAdvState(data);
      if (data.is_running) {
        pushToast(data.status_text || "Busca avançada em andamento...", "info");
      } else {
        pushToast(`Busca instantânea concluída: ${data.results.length} opções encontradas.`, "success");
        refreshValidation();
      }
    } catch {
      pushToast("Erro de conexão ao iniciar busca avançada.", "error");
    }
  };

  const handleStopAdvSearch = async () => {
    try {
      const res = await fetch("/api/search/advanced/stop", { method: "POST" });
      const data = await res.json();
      pushToast(data.message || "Interrompendo busca avançada...", "warning");
    } catch {
      pushToast("Erro ao interromper busca avançada.", "error");
    }
  };

  const handleScanStrategies = async (opts: StrategyScanPayload) => {
    try {
      const res = await fetch("/api/strategies/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(opts),
      });
      const data = await res.json();
      if (!res.ok) {
        pushToast(data.detail || "Erro ao executar análise de estratégias.", "error");
        return;
      }
      pushToast(data.message || "Análise de Estratégias & Jumps iniciada!", opts.fetch_live ? "info" : "success");
      if (opts.save_preferences) {
        fetchOverviewAndConfig(originFilter);
      }
      if (data.is_running) {
        prevStratRunningRef.current = true;
        const stRes = await fetch("/api/strategies/status");
        if (stRes.ok) setStrategiesStatus(await stRes.json());
      } else {
        const effDest = strategyDestFilterRef.current || "ALL";
        const destQuery = effDest !== "ALL" ? `&destination=${encodeURIComponent(effDest)}` : "";
        const horizon = opts.months_ahead || 18;
        const stratRes = await fetch(`/api/strategies?origin=${originFilter}${destQuery}&max_jumps=${opts.max_jumps}&months_ahead=${horizon}`);
        if (stratRes.ok) {
          const payload: SmartStrategiesResponse = await stratRes.json();
          setStrategiesData(payload);
          if (payload.status) setStrategiesStatus(payload.status);
        }
        fetchOverviewAndConfig(originFilter);
        if (workspace === "destinations") {
          fetchWorkspaceData("destinations", activeDestCode, originFilter);
        }
      }
    } catch {
      pushToast("Erro de conexão ao analisar estratégias.", "error");
    }
  };

  const handleBulkManageDestinations = async (payload: BulkDestinationPayload) => {
    try {
      const res = await fetch("/api/destinations/bulk-manage", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        pushToast(data.detail || "Erro ao atualizar rotas monitoradas.", "error");
        return;
      }
      pushToast(data.message || "Rotas atualizadas com sucesso!", data.status === "noop" ? "warning" : "success");
      await fetchOverviewAndConfig(originFilter);

      if (payload.action === "remove" && payload.codes?.some((c) => c.toUpperCase() === activeDestCode)) {
        const nextRemaining = (config?.search?.destinations || []).find(
          (d) => !payload.codes?.some((c) => c.toUpperCase() === d.code.toUpperCase())
        );
        if (nextRemaining) {
          setActiveDestCode(nextRemaining.code.toUpperCase());
        }
      } else if (workspace === "destinations" && destViewMode === "detail") {
        fetchWorkspaceData("destinations", activeDestCode, originFilter);
      }

      if (data.analysis_started) {
        if (payload.action === "add_many") {
          prevRecRunningRef.current = true;
          const stRes = await fetch("/api/recommendation-scan/status");
          if (stRes.ok) setRecStatus(await stRes.json());
        } else {
          prevStratRunningRef.current = true;
          setTimeout(async () => {
            const stRes = await fetch("/api/strategies/status");
            if (stRes.ok) setStrategiesStatus(await stRes.json());
          }, 350);
        }
      }
    } catch {
      pushToast("Erro de conexão ao gerenciar rotas monitoradas.", "error");
    }
  };

  const handleAnalyzeRoutesBatch = async (payload: BatchAnalyzePayload) => {
    try {
      const res = await fetch("/api/routes/analyze-batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        pushToast(data.detail || "Erro ao iniciar análise em lote.", "error");
        return;
      }
      pushToast(data.message || "Análise automática em lote iniciada!", "success");
      if (payload.include_direct_18m) {
        prevRecRunningRef.current = true;
        setTimeout(async () => {
          const stRes = await fetch("/api/recommendation-scan/status");
          if (stRes.ok) setRecStatus(await stRes.json());
        }, 300);
      } else if (payload.include_jumps) {
        prevStratRunningRef.current = true;
        setTimeout(async () => {
          const stRes = await fetch("/api/strategies/status");
          if (stRes.ok) setStrategiesStatus(await stRes.json());
        }, 300);
      }
    } catch {
      pushToast("Erro de conexão ao iniciar análise de rotas.", "error");
    }
  };

  const handleStopStrategies = async () => {
    try {
      const res = await fetch("/api/strategies/stop", { method: "POST" });
      const data = await res.json();
      pushToast(data.message || "Interrompendo garimpo de estratégias...", "warning");
    } catch {
      pushToast("Erro ao interromper garimpo de estratégias.", "error");
    }
  };

  const handleToggleMonitor = async () => {
    try {
      const res = await fetch("/api/monitor/toggle", { method: "POST" });
      if (res.ok) {
        const st: MonitorStatus = await res.json();
        setMonitorStatus(st);
        pushToast(
          st.enabled
            ? `Auto-Pilot ativado (a cada ${st.interval_minutes} min).`
            : "Auto-Pilot pausado.",
          st.enabled ? "success" : "info"
        );
      }
    } catch {
      pushToast("Erro ao alternar Auto-Pilot.", "error");
    }
  };

  const handleSaveIntelligenceConfig = async (nextIntel: Partial<IntelligenceConfig>) => {
    try {
      const res = await fetch("/api/intelligence/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(nextIntel),
      });
      if (res.ok) {
        pushToast("Milheiro, bônus e modo All-In atualizados! Recalculando rotas...", "success");
        await fetchWorkspaceData("client", activeDestCode, originFilter);
      } else {
        pushToast("Erro ao salvar parâmetros de inteligência.", "error");
      }
    } catch {
      pushToast("Erro de conexão ao salvar parâmetros de milhas/bagagem.", "error");
    }
  };

  const handleSaveConfig = async (nextConfig: AppConfig) => {
    const res = await fetch("/api/config", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(nextConfig),
    });
    if (res.ok) {
      setConfig(nextConfig);
      pushToast("Parâmetros salvos! Atualizando dados e links...", "success");
      await reloadAllData();
    } else {
      pushToast("Erro ao salvar configurações.", "error");
    }
  };

  // Auditoria contínua client-side dos voos exibidos no workspace ativo
  const clientAudit = useMemo(() => {
    let items: FlightRecord[] = [];
    if (workspace === "search") {
      items = advState?.results || [];
    } else if (workspace === "strategies" && strategiesData) {
      items = strategiesData.strategies.flatMap((s) => s.legs || []).slice(0, 60);
    } else if (workspace === "deals") {
      items = deals;
    } else if (workspace === "countries" && countryRankings) {
      items = extractFlightsFromCountries(countryRankings.rankings);
    } else if (workspace === "destinations" && destDetail) {
      items = destDetail.flights || [];
    }

    const auditCfg =
      workspace === "search" && config && items.length > 0
        ? { ...config, search: { ...config.search, adults: items[0].adults } }
        : config;

    return validateClientPayload(items, auditCfg);
  }, [workspace, advState?.results, strategiesData, deals, countryRankings, destDetail, config]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <SidebarNav
        workspace={workspace}
        activeDestCode={activeDestCode}
        config={config}
        overview={overview}
        dealsCount={deals.length}
        strategiesCheaperCount={strategiesData?.summary?.cheaper_count || strategiesStatus?.cheaper_count || 0}
        originFilter={originFilter}
        monitorStatus={monitorStatus}
        clientAudit={clientAudit}
        serverHealthy={validationReport ? validationReport.is_valid : null}
        onSelectWorkspace={handleSelectWorkspace}
        onSelectDestination={handleSelectDestinationCode}
        onOriginChange={handleOriginChange}
        onToggleMonitor={handleToggleMonitor}
        onOpenValidation={() => {
          setValidationOpen(true);
          refreshValidation();
        }}
        onOpenConfig={() => setConfigOpen(true)}
      />

      <div className="lg:pl-64">
        <TopContextBar
          workspace={workspace}
          activeDestCode={activeDestCode}
          config={config}
          scanStatus={scanStatus}
          recStatus={recStatus}
          advState={advState}
          strategiesStatus={strategiesStatus}
          onTriggerScan={handleTriggerScan}
          onStopScan={handleStopScan}
          onTriggerRecScan={handleTriggerRecScan}
          onStopRecScan={handleStopRecScan}
          onStopAdvSearch={handleStopAdvSearch}
          onStopStrategies={handleStopStrategies}
        />

        <main className="mx-auto max-w-6xl px-4 pb-16 pt-5 sm:px-6">
          {workspace === "client" && (
            <ClientHubView
              data={clientOverview}
              loading={loadingTab}
              strategiesBusy={Boolean(strategiesStatus?.is_running)}
              onRefresh={() => fetchWorkspaceData("client", activeDestCode, originFilter)}
              onSaveIntelligenceConfig={handleSaveIntelligenceConfig}
              onOpenDestinationDetail={(code) => handleSelectDestinationCode(code)}
              onScanDestJump={(destCode, targetYearMonth) =>
                handleScanStrategies({
                  origin: originFilter,
                  destinations: [destCode],
                  max_jumps: config?.search?.smart_routing?.max_jumps ?? 1,
                  transfer_buffer_days: config?.search?.smart_routing?.transfer_buffer_days ?? 1,
                  preferred_hubs: config?.search?.smart_routing?.preferred_hubs ?? [],
                  months_ahead: 18,
                  target_year_month: targetYearMonth,
                  fetch_live: true,
                  save_preferences: false,
                })
              }
            />
          )}

          {workspace === "search" && (
            <AdvancedSearchView
              config={config}
              overview={overview}
              advState={advState}
              filters={filters}
              onFiltersChange={setFilters}
              onStartSearch={handleStartAdvSearch}
              onStopSearch={handleStopAdvSearch}
            />
          )}

          {workspace === "strategies" && (
            <StrategiesView
              config={config}
              overview={overview}
              data={strategiesData}
              status={strategiesStatus}
              loading={loadingTab}
              originFilter={originFilter}
              onScanStrategies={handleScanStrategies}
              onStopStrategies={handleStopStrategies}
              onSelectCity={resolveTabForAirport}
              onFilterDestinationChange={handleStrategyDestFilterChange}
            />
          )}

          {workspace === "deals" && (
            <DealsRadarView
              deals={deals}
              loading={loadingTab}
              originFilter={originFilter}
              filters={filters}
              onFiltersChange={setFilters}
              onOpenCountries={() => handleSelectWorkspace("countries")}
              onOpenCity={resolveTabForAirport}
              onTriggerScan={handleTriggerScan}
            />
          )}

          {workspace === "countries" && (
            <CountryRankingView
              data={countryRankings}
              loading={loadingTab}
              originFilter={originFilter}
              onSelectCity={resolveTabForAirport}
              onTriggerScan={handleTriggerScan}
            />
          )}

          {workspace === "destinations" && (
            <div className="space-y-4">
              {/* Sub-navegação limpa entre Gestor de Múltiplas Rotas e Detalhe 18M da Rota */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/80 bg-card/80 p-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDestViewMode("manager")}
                    className={cn(
                      "flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-all",
                      destViewMode === "manager"
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground"
                    )}
                  >
                    <Layers className="h-3.5 w-3.5" />
                    Gerenciar Múltiplas Rotas ({config?.search?.destinations?.length || 0})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDestViewMode("detail")}
                    className={cn(
                      "flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-bold transition-all",
                      destViewMode === "detail"
                        ? "bg-primary text-primary-foreground shadow-sm"
                        : "text-muted-foreground hover:bg-secondary/70 hover:text-foreground"
                    )}
                  >
                    <MapPinned className="h-3.5 w-3.5" />
                    Detalhe 18M: {activeDestCode}
                  </button>
                </div>
                <span className="hidden px-2 text-[11px] text-muted-foreground sm:inline">
                  Adicione várias rotas com análise automática de melhor Jump ou edite cada destino individualmente.
                </span>
              </div>

              {destViewMode === "manager" ? (
                <MonitoredRoutesManager
                  config={config}
                  overview={overview}
                  isBusy={Boolean(scanStatus?.is_running || recStatus?.is_running || strategiesStatus?.is_running)}
                  onBulkManage={handleBulkManageDestinations}
                  onAnalyzeBatch={handleAnalyzeRoutesBatch}
                  onOpenDetail={(code) => handleSelectDestinationCode(code)}
                />
              ) : (
                <>
                  <RouteSelectorBar
                    config={config}
                    overview={overview}
                    originFilter={originFilter}
                    activeTab={activeDestCode}
                    isBusy={Boolean(scanStatus?.is_running || recStatus?.is_running)}
                    onOriginChange={handleOriginChange}
                    onSelectDestination={handleRouteSelectorDestination}
                    onSwapRoute={handleSwapRoute}
                    onManageOrigin={handleManageOrigin}
                    onScanSingleRoute={handleScanSingleRoute}
                  />
                  <DestinationDetailView
                    data={destDetail}
                    loading={loadingTab}
                    filters={filters}
                    onFiltersChange={setFilters}
                    onTriggerRecScan={handleTriggerRecScan}
                    strategiesBusy={Boolean(strategiesStatus?.is_running)}
                    onOpenStrategies={() => handleSelectWorkspace("strategies")}
                    onUpdateRouteConfig={(updated, reanalyze) =>
                      handleBulkManageDestinations({
                        action: "update",
                        destinations: [updated],
                        auto_analyze: Boolean(reanalyze),
                        months_ahead: 18,
                      })
                    }
                    onScanDestStrategies={(destCode, maxJumpsOverride, targetYearMonth) =>
                      handleScanStrategies({
                        origin: originFilter,
                        destinations: [destCode],
                        max_jumps: maxJumpsOverride ?? config?.search?.smart_routing?.max_jumps ?? 1,
                        transfer_buffer_days: config?.search?.smart_routing?.transfer_buffer_days ?? 1,
                        preferred_hubs: config?.search?.smart_routing?.preferred_hubs ?? [],
                        months_ahead: 18,
                        target_year_month: targetYearMonth,
                        fetch_live: true,
                        save_preferences: false,
                      })
                    }
                  />
                </>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Modais */}
      <DataValidationDialog
        open={validationOpen}
        onOpenChange={setValidationOpen}
        report={validationReport}
        clientAudit={clientAudit}
        loading={loadingAudit}
        onRevalidate={refreshValidation}
        onTriggerScan={() => {
          setValidationOpen(false);
          handleTriggerScan(true);
        }}
      />

      <ConfigDialog
        open={configOpen}
        onOpenChange={setConfigOpen}
        config={config}
        onSave={handleSaveConfig}
      />

      {/* Toasts Flutuantes */}
      {toasts.length > 0 && (
        <div className="fixed bottom-5 right-5 z-50 flex max-w-sm flex-col gap-2">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={cn(
                "rounded-xl border px-4 py-3 text-xs font-semibold shadow-2xl backdrop-blur-md",
                t.tone === "success" && "border-emerald-500/40 bg-emerald-950/90 text-emerald-200",
                t.tone === "warning" && "border-amber-500/40 bg-amber-950/90 text-amber-200",
                t.tone === "error" && "border-rose-500/40 bg-rose-950/90 text-rose-200",
                t.tone === "info" && "border-indigo-500/40 bg-slate-900/95 text-indigo-200"
              )}
            >
              {t.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
