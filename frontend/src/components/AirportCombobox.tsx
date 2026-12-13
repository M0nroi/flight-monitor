import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronsUpDown, Plus, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export interface ComboboxOption {
  value: string;
  codeBadge: string;
  label: string;
  subtitle?: string;
  keywords?: string;
  group: "special" | "monitored" | "catalog";
  priceBadge?: string;
  flag?: string;
}

interface AirportComboboxProps {
  label: string;
  value: string;
  options: ComboboxOption[];
  placeholder?: string;
  allowCustomIata?: boolean;
  selectedValues?: string[];
  keepOpenOnSelect?: boolean;
  buttonLabelOverride?: string;
  compact?: boolean;
  onSelect: (value: string, option?: ComboboxOption) => void;
}

interface PopoverCoords {
  top: number;
  left: number;
  width: number;
  maxHeight: number;
  openUpward: boolean;
}

export function AirportCombobox({
  label,
  value,
  options,
  placeholder = "Buscar cidade, país ou IATA...",
  allowCustomIata = true,
  selectedValues,
  keepOpenOnSelect = false,
  buttonLabelOverride,
  compact = false,
  onSelect,
}: AirportComboboxProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [coords, setCoords] = useState<PopoverCoords | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selectedSet = useMemo(() => {
    if (selectedValues && selectedValues.length > 0) {
      return new Set(selectedValues.map((v) => v.toUpperCase()));
    }
    return new Set([value.toUpperCase()]);
  }, [selectedValues, value]);

  const updatePosition = useCallback(() => {
    const btn = triggerRef.current;
    if (!btn) return;
    const rect = btn.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const desiredWidth = Math.max(rect.width, 280);
    const width = Math.min(desiredWidth, vw - 16);
    const left = Math.max(8, Math.min(rect.left, vw - width - 8));

    const spaceBelow = vh - rect.bottom - 12;
    const spaceAbove = rect.top - 12;
    const openUpward = spaceBelow < 240 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(180, Math.min(340, openUpward ? spaceAbove - 8 : spaceBelow - 8));
    const top = openUpward ? Math.max(8, rect.top - 6) : rect.bottom + 6;

    setCoords({ top, left, width, maxHeight, openUpward });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;
    const onDocMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDocMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onDocMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery("");
    }
  }, [open]);

  const currentOption = useMemo(
    () => options.find((o) => o.value.toUpperCase() === value.toUpperCase()),
    [options, value]
  );

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return options;
    return options.filter((o) => {
      const hay = `${o.value} ${o.codeBadge} ${o.label} ${o.subtitle || ""} ${o.keywords || ""}`.toLowerCase();
      return hay.includes(q);
    });
  }, [options, query]);

  const grouped = useMemo(
    () => ({
      special: filtered.filter((o) => o.group === "special"),
      monitored: filtered.filter((o) => o.group === "monitored"),
      catalog: filtered.filter((o) => o.group === "catalog"),
    }),
    [filtered]
  );

  const customIata = useMemo(() => {
    const clean = query.trim().toUpperCase();
    if (!allowCustomIata || !/^[A-Z]{3}$/.test(clean)) return null;
    if (options.some((o) => o.value.toUpperCase() === clean)) return null;
    return clean;
  }, [query, allowCustomIata, options]);

  const pickOption = (val: string, opt?: ComboboxOption) => {
    onSelect(val, opt);
    if (!keepOpenOnSelect) {
      setOpen(false);
    } else {
      setQuery("");
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  };

  const renderGroup = (title: string, list: ComboboxOption[]) => {
    if (list.length === 0) return null;
    return (
      <div className="py-1">
        <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          {title}
        </div>
        {list.map((opt) => {
          const isActive = selectedSet.has(opt.value.toUpperCase());
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => pickOption(opt.value, opt)}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition-colors",
                isActive ? "bg-primary/20 text-foreground" : "text-foreground/90 hover:bg-secondary/80"
              )}
            >
              <div className="flex min-w-0 items-center gap-2">
                {opt.flag && <span className="shrink-0 text-sm">{opt.flag}</span>}
                <Badge
                  variant={isActive ? "default" : "secondary"}
                  className="shrink-0 font-mono text-[10px]"
                >
                  {opt.codeBadge}
                </Badge>
                <div className="min-w-0 truncate">
                  <div className="truncate font-semibold">{opt.label}</div>
                  {opt.subtitle && (
                    <div className="truncate text-[10px] text-muted-foreground">{opt.subtitle}</div>
                  )}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {opt.priceBadge && (
                  <span className="font-mono text-[11px] font-bold text-emerald-400">
                    {opt.priceBadge}
                  </span>
                )}
                {isActive && <Check className="h-3.5 w-3.5 text-emerald-400" />}
              </div>
            </button>
          );
        })}
      </div>
    );
  };

  const popoverNode =
    open && coords
      ? createPortal(
          <div
            ref={popoverRef}
            style={{
              position: "fixed",
              left: coords.left,
              width: coords.width,
              top: coords.openUpward ? undefined : coords.top,
              bottom: coords.openUpward ? window.innerHeight - coords.top : undefined,
              zIndex: 2147483000,
              backgroundColor: "#0b1220",
              pointerEvents: "auto",
              isolation: "isolate",
            }}
            className="rounded-xl border border-slate-700/90 bg-[#0b1220] p-1.5 text-popover-foreground shadow-[0_24px_64px_rgba(0,0,0,0.85)] ring-1 ring-white/10"
          >
            <div className="relative mb-1 border-b border-border/70 pb-1.5">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-muted-foreground" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    if (customIata) {
                      pickOption(customIata);
                    } else if (filtered.length > 0) {
                      pickOption(filtered[0].value, filtered[0]);
                    }
                  }
                }}
                placeholder={placeholder}
                className="h-8 w-full rounded-lg bg-secondary/80 pl-8 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-primary"
              />
            </div>

            <div
              style={{ maxHeight: Math.max(140, coords.maxHeight - 48) }}
              className="overflow-y-auto px-0.5"
            >
              {customIata && (
                <button
                  type="button"
                  onClick={() => pickOption(customIata)}
                  className="mb-1 flex w-full items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-2 text-left text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Usar código IATA "{customIata}"
                </button>
              )}

              {renderGroup("Visões Rápidas", grouped.special)}
              {renderGroup("Monitorados Atualmente", grouped.monitored)}
              {renderGroup("Catálogo Global de Aeroportos", grouped.catalog)}

              {filtered.length === 0 && !customIata && (
                <div className="py-6 text-center text-xs text-muted-foreground">
                  Nenhum aeroporto encontrado. Digite um código IATA de 3 letras (ex: LAX) para adicionar.
                </div>
              )}
            </div>
          </div>,
          document.body
        )
      : null;

  return (
    <div className="relative min-w-0 flex-1">
      {label && (
        <span className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
          {label}
        </span>
      )}
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn(
          "flex w-full items-center justify-between gap-2 rounded-xl border border-input bg-secondary/50 text-left text-xs transition-all hover:border-primary/50 hover:bg-secondary/75 focus:outline-none focus:ring-2 focus:ring-ring",
          compact ? "h-8 px-2.5" : "h-10 px-3",
          open && "border-primary ring-2 ring-primary/30"
        )}
      >
        <div className="flex min-w-0 items-center gap-2">
          {!buttonLabelOverride && currentOption?.flag && (
            <span className="shrink-0 text-base">{currentOption.flag}</span>
          )}
          {!buttonLabelOverride && (
            <Badge variant="default" className="shrink-0 font-mono text-[11px]">
              {currentOption?.codeBadge || value}
            </Badge>
          )}
          <span className="truncate font-semibold text-foreground">
            {buttonLabelOverride || currentOption?.label || value}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {!buttonLabelOverride && currentOption?.priceBadge && (
            <span className="hidden font-mono text-[11px] font-bold text-emerald-400 sm:inline">
              {currentOption.priceBadge}
            </span>
          )}
          <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground" />
        </div>
      </button>

      {popoverNode}
    </div>
  );
}
