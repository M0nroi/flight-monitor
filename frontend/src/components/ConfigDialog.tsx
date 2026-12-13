import { useEffect, useState } from "react";
import { GitBranch, Plus, Sliders, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { GLOBAL_AIRPORTS } from "@/lib/airports";
import type { AppConfig, DestinationConfig, SmartRoutingConfig } from "@/lib/types";

const DEFAULT_SR: SmartRoutingConfig = {
  enabled: true,
  max_jumps: 1,
  include_in_18m_scan: true,
  min_savings_amount: 150,
  min_savings_pct: 5,
  transfer_buffer_days: 1,
  max_hubs_per_hop: 4,
  max_months_live: 12,
  preferred_hubs: [],
  include_ground_tips: true,
  include_positioning: true,
};

interface ConfigDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  config: AppConfig | null;
  onSave: (nextConfig: AppConfig) => Promise<void>;
}

export function ConfigDialog({ open, onOpenChange, config, onSave }: ConfigDialogProps) {
  const [draft, setDraft] = useState<AppConfig | null>(null);
  const [newCode, setNewCode] = useState("");
  const [newName, setNewName] = useState("");
  const [newAlert, setNewAlert] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (config && open) {
      setDraft(JSON.parse(JSON.stringify(config)));
    }
  }, [config, open]);

  if (!draft) return null;
  const s = draft.search;
  const sr: SmartRoutingConfig = { ...DEFAULT_SR, ...(s.smart_routing || {}) };

  const updateSearch = <K extends keyof AppConfig["search"]>(key: K, value: AppConfig["search"][K]) => {
    setDraft({ ...draft, search: { ...draft.search, [key]: value } });
  };

  const updateSmartRouting = <K extends keyof SmartRoutingConfig>(key: K, value: SmartRoutingConfig[K]) => {
    updateSearch("smart_routing", { ...sr, [key]: value });
  };

  const handleAddDest = () => {
    const code = newCode.trim().toUpperCase();
    if (code.length !== 3) {
      alert("Código IATA deve ter exatamente 3 letras (ex: MAD).");
      return;
    }
    const nextDest: DestinationConfig = {
      code,
      name: newName.trim() || code,
      alert_price_threshold: parseFloat(newAlert) || 4500,
      trip_type: s.default_trip_type || "round-trip",
      min_stay_days: s.default_min_stay_days || 7,
      max_stay_days: s.default_max_stay_days || 12,
    };
    updateSearch("destinations", [...s.destinations, nextDest]);
    setNewCode("");
    setNewName("");
    setNewAlert("");
  };

  const handleRemoveDest = (idx: number) => {
    updateSearch(
      "destinations",
      s.destinations.filter((_, i) => i !== idx)
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSave(draft);
      onOpenChange(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[92dvh] w-[calc(100vw-1rem)] max-w-3xl flex-col gap-0 overflow-hidden p-0 sm:w-[calc(100%-2rem)]">
        {/* Cabeçalho fixo */}
        <DialogHeader className="shrink-0 border-b border-border/70 bg-card/95 px-4 py-3.5 pr-11 sm:px-6 sm:py-4">
          <DialogTitle className="flex items-center gap-2 text-base sm:text-lg">
            <Sliders className="h-4.5 w-4.5 shrink-0 text-primary sm:h-5 sm:w-5" />
            <span className="truncate">Configuração de Busca e Promoções</span>
          </DialogTitle>
          <DialogDescription className="text-[11px] sm:text-xs">
            Os links diretos (Google Flights, Kiwi, Skyscanner e Kayak) refletem 100% esses parâmetros e bagagens.
          </DialogDescription>
        </DialogHeader>

        {/* Formulário com corpo rolável e rodapé fixo */}
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col text-xs">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6">
            {/* Origem e tipo */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label className="mb-1 block font-semibold text-muted-foreground">Aeroporto Principal</label>
                <select
                  value={s.origin}
                  onChange={(e) => {
                    const nextOrig = e.target.value.toUpperCase();
                    const curOrigins = s.origins && s.origins.length > 0 ? [...s.origins] : [nextOrig];
                    if (!curOrigins.includes(nextOrig)) curOrigins.unshift(nextOrig);
                    setDraft({
                      ...draft,
                      search: { ...draft.search, origin: nextOrig, origins: curOrigins },
                    });
                  }}
                  className="h-9 w-full rounded-lg border border-input bg-secondary/50 px-3 text-xs font-bold text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  {(() => {
                    const brAirports = GLOBAL_AIRPORTS.filter((a) => a.region === "Brasil");
                    const availCodes = new Set(brAirports.map((a) => a.code));
                    const extra = (s.available_origins || []).filter((a) => !availCodes.has(a.code.toUpperCase()));
                    return (
                      <>
                        {brAirports.map((a) => (
                          <option key={a.code} value={a.code}>
                            {a.code} - {a.city} ({a.name})
                          </option>
                        ))}
                        {extra.map((a) => (
                          <option key={a.code} value={a.code}>
                            {a.code} - {a.name}
                          </option>
                        ))}
                      </>
                    );
                  })()}
                </select>
              </div>
              <div className="min-w-0">
                <label className="mb-1 block font-semibold text-muted-foreground">Tipo Padrão</label>
                <select
                  value={s.default_trip_type || "round-trip"}
                  onChange={(e) => updateSearch("default_trip_type", e.target.value)}
                  className="h-9 w-full rounded-lg border border-input bg-secondary/50 px-3 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  <option value="round-trip">Ida e Volta</option>
                  <option value="one-way">Só Ida</option>
                </select>
              </div>
            </div>

            {/* Multi-Destinos */}
            <div className="space-y-2.5 rounded-xl border border-border/80 bg-secondary/25 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="font-semibold text-foreground">
                  Destinos Monitorados ({s.destinations.length})
                </label>
                <span className="text-[10px] text-muted-foreground">
                  Edição avançada em lote na aba Rotas Monitoradas
                </span>
              </div>
              <div className="max-h-44 space-y-1.5 overflow-y-auto pr-1">
                {s.destinations.map((d, idx) => (
                  <div
                    key={`${d.code}-${idx}`}
                    className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-background/60 px-2.5 py-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Badge variant="default" className="shrink-0 font-mono text-[11px]">
                        {d.code}
                      </Badge>
                      <span className="truncate font-medium text-foreground">{d.name}</span>
                      {d.alt_airports && d.alt_airports.length > 0 && (
                        <Badge variant="outline" className="shrink-0 text-[10px]">
                          +{d.alt_airports.join(",")}
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center justify-between gap-2 sm:justify-end">
                      <span className="text-[11px] text-muted-foreground">
                        Teto: R$ {d.alert_price_threshold || "--"}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveDest(idx)}
                        className="rounded p-1 text-rose-400 hover:bg-rose-500/15 hover:text-rose-300"
                        title={`Remover ${d.code}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-12">
                <Input
                  value={newCode}
                  onChange={(e) => setNewCode(e.target.value.toUpperCase())}
                  maxLength={3}
                  placeholder="IATA (LHR)"
                  className="h-9 font-mono uppercase sm:col-span-3"
                />
                <Input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Nome (ex: Londres, Reino Unido)"
                  className="h-9 sm:col-span-5"
                />
                <Input
                  type="number"
                  value={newAlert}
                  onChange={(e) => setNewAlert(e.target.value)}
                  placeholder="Teto R$"
                  className="h-9 sm:col-span-2"
                />
                <Button type="button" variant="emerald" size="sm" onClick={handleAddDest} className="h-9 w-full sm:col-span-2">
                  <Plus className="h-3.5 w-3.5" />
                  Add
                </Button>
              </div>
            </div>

            {/* Datas e Estadia */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-4">
              <div className="min-w-0">
                <label className="mb-1 block text-muted-foreground">Ida Início</label>
                <Input
                  type="date"
                  value={s.departure_start_date}
                  onChange={(e) => updateSearch("departure_start_date", e.target.value)}
                  className="h-9 w-full text-xs"
                />
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-muted-foreground">Ida Fim</label>
                <Input
                  type="date"
                  value={s.departure_end_date}
                  onChange={(e) => updateSearch("departure_end_date", e.target.value)}
                  className="h-9 w-full text-xs"
                />
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-muted-foreground">Estadia Mín (dias)</label>
                <Input
                  type="number"
                  min={1}
                  value={s.default_min_stay_days}
                  onChange={(e) => updateSearch("default_min_stay_days", Number(e.target.value) || 7)}
                  className="h-9 w-full text-xs"
                />
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-muted-foreground">Estadia Máx (dias)</label>
                <Input
                  type="number"
                  min={1}
                  value={s.default_max_stay_days}
                  onChange={(e) => updateSearch("default_max_stay_days", Number(e.target.value) || 12)}
                  className="h-9 w-full text-xs"
                />
              </div>
            </div>

            {/* Passageiros e Bagagens */}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="min-w-0">
                <label className="mb-1 block text-muted-foreground">Adultos</label>
                <Input
                  type="number"
                  min={1}
                  max={9}
                  value={s.adults}
                  onChange={(e) => updateSearch("adults", Math.max(1, Number(e.target.value) || 1))}
                  className="h-9 w-full text-xs"
                />
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-muted-foreground">Crianças</label>
                <Input
                  type="number"
                  min={0}
                  max={9}
                  value={s.children}
                  onChange={(e) => updateSearch("children", Math.max(0, Number(e.target.value) || 0))}
                  className="h-9 w-full text-xs"
                />
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-muted-foreground">Malas de Mão</label>
                <Input
                  type="number"
                  min={0}
                  max={9}
                  value={s.carry_on_bags}
                  onChange={(e) => updateSearch("carry_on_bags", Math.max(0, Number(e.target.value) || 0))}
                  className="h-9 w-full text-xs"
                />
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-muted-foreground">Despachadas</label>
                <Input
                  type="number"
                  min={0}
                  max={9}
                  value={s.checked_bags}
                  onChange={(e) => updateSearch("checked_bags", Math.max(0, Number(e.target.value) || 0))}
                  className="h-9 w-full text-xs"
                />
              </div>
            </div>

            {/* Classe e Paradas */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="min-w-0">
                <label className="mb-1 block text-muted-foreground">Classe da Cabine</label>
                <select
                  value={s.seat_type}
                  onChange={(e) => updateSearch("seat_type", e.target.value)}
                  className="h-9 w-full rounded-lg border border-input bg-secondary/50 px-3 text-xs text-foreground"
                >
                  <option value="economy">Econômica</option>
                  <option value="premium-economy">Econômica Premium</option>
                  <option value="business">Executiva</option>
                  <option value="first">Primeira Classe</option>
                </select>
              </div>
              <div className="min-w-0">
                <label className="mb-1 block text-muted-foreground">Máximo de Paradas</label>
                <select
                  value={s.max_stops === null || s.max_stops === undefined ? "" : String(s.max_stops)}
                  onChange={(e) => updateSearch("max_stops", e.target.value === "" ? null : Number(e.target.value))}
                  className="h-9 w-full rounded-lg border border-input bg-secondary/50 px-3 text-xs text-foreground"
                >
                  <option value="">Qualquer quantidade</option>
                  <option value="0">Apenas Voo Direto</option>
                  <option value="1">Até 1 parada</option>
                  <option value="2">Até 2 paradas</option>
                </select>
              </div>
            </div>

            {/* Estratégias Inteligentes & Jumps (Multi-Salto 18M) */}
            <div className="space-y-3 rounded-xl border border-emerald-500/35 bg-emerald-950/15 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-emerald-300">
                  <GitBranch className="h-4 w-4 shrink-0" />
                  Estratégias Inteligentes & Jumps (18 Meses)
                </span>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-muted-foreground">Ativo</span>
                  <Switch
                    checked={sr.enabled}
                    onCheckedChange={(checked) => updateSmartRouting("enabled", checked)}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="min-w-0">
                  <label className="mb-1 block text-muted-foreground">Máximo de Saltos (Padrão: 1)</label>
                  <select
                    value={String(sr.max_jumps)}
                    onChange={(e) => updateSmartRouting("max_jumps", Math.max(1, Math.min(3, Number(e.target.value) || 1)))}
                    className="h-9 w-full rounded-lg border border-input bg-secondary/50 px-2.5 text-xs font-bold text-foreground"
                  >
                    <option value="1">1 Salto (Padrão • 2 bilhetes)</option>
                    <option value="2">Até 2 Saltos (3 bilhetes)</option>
                    <option value="3">Até 3 Saltos (4 bilhetes)</option>
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="mb-1 block text-muted-foreground">Margem Self-Transfer (dias)</label>
                  <select
                    value={String(sr.transfer_buffer_days)}
                    onChange={(e) => updateSmartRouting("transfer_buffer_days", Math.max(0, Math.min(4, Number(e.target.value))))}
                    className="h-9 w-full rounded-lg border border-input bg-secondary/50 px-2.5 text-xs text-foreground"
                  >
                    <option value="0">0 dia (Mesmo dia)</option>
                    <option value="1">1 dia (24h seguro • Padrão)</option>
                    <option value="2">2 dias (Stopover curto)</option>
                  </select>
                </div>
                <div className="min-w-0">
                  <label className="mb-1 block text-muted-foreground">Economia Mínima (R$)</label>
                  <Input
                    type="number"
                    min={0}
                    value={sr.min_savings_amount}
                    onChange={(e) => updateSmartRouting("min_savings_amount", Math.max(0, Number(e.target.value) || 0))}
                    className="h-9 w-full text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="min-w-0">
                  <label className="mb-1 block text-muted-foreground">Hubs Prioritários (opcional, vírgula)</label>
                  <Input
                    value={(sr.preferred_hubs || []).join(", ")}
                    onChange={(e) =>
                      updateSmartRouting(
                        "preferred_hubs",
                        e.target.value
                          .split(/[,;\s]+/)
                          .map((x) => x.trim().toUpperCase())
                          .filter((x) => /^[A-Z]{3}$/.test(x))
                      )
                    }
                    placeholder="Vazio = Auto (ex: MAD, LIS, BCN, MIA)"
                    className="h-9 w-full font-mono text-xs uppercase"
                  />
                </div>
                <div className="flex flex-col justify-center gap-2.5 pt-1">
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px]">
                    <span className="text-foreground">Rodar junto na Pesquisa de 18 Meses</span>
                    <Switch
                      checked={sr.include_in_18m_scan}
                      onCheckedChange={(checked) => updateSmartRouting("include_in_18m_scan", checked)}
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-[11px]">
                    <span className="text-muted-foreground">Exibir dicas de meio terrestre (trem/ônibus)</span>
                    <Switch
                      checked={sr.include_ground_tips}
                      onCheckedChange={(checked) => updateSmartRouting("include_ground_tips", checked)}
                    />
                  </label>
                </div>
              </div>
            </div>

            {/* Alertas */}
            <div className="grid grid-cols-1 gap-3 rounded-xl border border-border/70 bg-secondary/20 p-3 sm:grid-cols-2">
              <div className="min-w-0 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-sky-300">Alertas Telegram</span>
                  <Switch
                    checked={Boolean(draft.notifications?.telegram?.enabled)}
                    onCheckedChange={(checked) =>
                      setDraft({
                        ...draft,
                        notifications: {
                          ...draft.notifications,
                          telegram: {
                            bot_token: draft.notifications?.telegram?.bot_token || "",
                            chat_id: draft.notifications?.telegram?.chat_id || "",
                            enabled: checked,
                          },
                        },
                      })
                    }
                  />
                </div>
                <Input
                  value={draft.notifications?.telegram?.bot_token || ""}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      notifications: {
                        ...draft.notifications,
                        telegram: {
                          enabled: Boolean(draft.notifications?.telegram?.enabled),
                          chat_id: draft.notifications?.telegram?.chat_id || "",
                          bot_token: e.target.value,
                        },
                      },
                    })
                  }
                  placeholder="Bot Token"
                  className="h-9 w-full text-xs"
                />
                <Input
                  value={draft.notifications?.telegram?.chat_id || ""}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      notifications: {
                        ...draft.notifications,
                        telegram: {
                          enabled: Boolean(draft.notifications?.telegram?.enabled),
                          bot_token: draft.notifications?.telegram?.bot_token || "",
                          chat_id: e.target.value,
                        },
                      },
                    })
                  }
                  placeholder="Chat ID"
                  className="h-9 w-full text-xs"
                />
              </div>

              <div className="min-w-0 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-emerald-300">Alertas WhatsApp</span>
                  <Switch
                    checked={Boolean(draft.notifications?.whatsapp?.enabled)}
                    onCheckedChange={(checked) =>
                      setDraft({
                        ...draft,
                        notifications: {
                          ...draft.notifications,
                          whatsapp: {
                            webhook_url: draft.notifications?.whatsapp?.webhook_url || "",
                            phone_number: draft.notifications?.whatsapp?.phone_number || "",
                            enabled: checked,
                          },
                        },
                      })
                    }
                  />
                </div>
                <Input
                  value={draft.notifications?.whatsapp?.webhook_url || ""}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      notifications: {
                        ...draft.notifications,
                        whatsapp: {
                          enabled: Boolean(draft.notifications?.whatsapp?.enabled),
                          phone_number: draft.notifications?.whatsapp?.phone_number || "",
                          webhook_url: e.target.value,
                        },
                      },
                    })
                  }
                  placeholder="URL Webhook"
                  className="h-9 w-full text-xs"
                />
                <Input
                  value={draft.notifications?.whatsapp?.phone_number || ""}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      notifications: {
                        ...draft.notifications,
                        whatsapp: {
                          enabled: Boolean(draft.notifications?.whatsapp?.enabled),
                          webhook_url: draft.notifications?.whatsapp?.webhook_url || "",
                          phone_number: e.target.value,
                        },
                      },
                    })
                  }
                  placeholder="Telefone (+55...)"
                  className="h-9 w-full text-xs"
                />
              </div>
            </div>
          </div>

          {/* Rodapé fixo sempre visível */}
          <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-border/70 bg-card/95 px-4 py-3 sm:flex-row sm:justify-end sm:px-6">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} className="w-full sm:w-auto">
              Cancelar
            </Button>
            <Button type="submit" disabled={saving} className="w-full sm:w-auto">
              {saving ? "Salvando..." : "Salvar Parâmetros"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
