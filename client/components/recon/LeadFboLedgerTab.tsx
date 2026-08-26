import { useState, useMemo, useCallback } from "react";
import { useApiData } from "@/hooks/useApiData.js";
import { Icon } from "@/components/ui/icon";

// ---------- Constants ----------
const STALE_TIME = 30 * 60 * 1000; // 30 minutes
const PAGE_SIZES = [50, 100, 500] as const;
const DEBOUNCE_MS = 300;

// ---------- Types ----------
interface SummaryRow {
  REPORT_CUT: string;
  TOTAL_WALLETS: number;
  MISSING_CDC: number;
  REPORTED_TOTAL_USD: number;
  LIVE_TOTAL_USD: number;
  NET_MOVEMENT_USD: number;
  UNCHANGED: number;
  MOVED_UNDER_1: number;
  MOVED_1_PLUS: number;
}

interface MoverRow {
  CUSTOMER_PUBLIC_ID: string;
  REPORTED_USD: number;
  LIVE_USD: number;
  MOVEMENT_USD: number;
}

interface StaleCdcRow {
  CUSTOMER_PUBLIC_ID: string;
  LIVE_USD: number;
  DT_CREATED: string;
}

// ---------- Helpers ----------
function fmtUsd(val: number | null | undefined): string {
  if (val == null) return "—";
  return val.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtNum(val: number | null | undefined): string {
  if (val == null) return "—";
  return val.toLocaleString("en-US");
}

function fmtSignedUsd(val: number | null | undefined): string {
  if (val == null) return "—";
  const prefix = val >= 0 ? "+" : "";
  return prefix + fmtUsd(val);
}

// ---------- Sub-components ----------
function ErrorBanner({ title, error }: { title: string; error: unknown }) {
  let message: string;
  try {
    message =
      error && typeof error === "object" && "message" in error
        ? String((error as { message: unknown }).message)
        : JSON.stringify(error, null, 2);
  } catch {
    message = String(error);
  }
  return (
    <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3">
      <div className="flex items-start gap-2">
        <Icon icon="alert-triangle" className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
        <div className="flex flex-col gap-1 min-w-0">
          <span className="text-sm font-medium text-red-800">{title}</span>
          <pre className="text-xs text-red-700 whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
            {message}
          </pre>
        </div>
      </div>
    </div>
  );
}

function Skeleton({ className = "" }: { className?: string }) {
  return <div className={`animate-pulse bg-muted rounded ${className}`} />;
}

function SummaryTile({
  label,
  value,
  subtitle,
  variant = "neutral",
}: {
  label: string;
  value: string;
  subtitle?: string;
  variant?: "neutral" | "green" | "red";
}) {
  const bg =
    variant === "green"
      ? "bg-emerald-50 border-emerald-300"
      : variant === "red"
      ? "bg-red-50 border-red-300"
      : "bg-white border-border";

  return (
    <div className={`rounded-lg border px-4 py-3 ${bg}`}>
      <p className="text-xs text-muted-foreground font-medium mb-1 uppercase tracking-wide">
        {label}
      </p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      {subtitle && (
        <p className="text-[11px] text-muted-foreground mt-1">{subtitle}</p>
      )}
    </div>
  );
}

// ---------- Main Component ----------
export default function LeadFboLedgerTab() {
  // ---- State ----
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  // Debounce search
  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setSearch(val);
    // Simple debounce via setTimeout
    const id = setTimeout(() => {
      setDebouncedSearch(val);
      setPage(0);
    }, DEBOUNCE_MS);
    return () => clearTimeout(id);
  }, []);

  // ---- API calls (independent loading) ----
  const {
    data: summaryData,
    loading: summaryLoading,
    fetching: summaryFetching,
    isError: summaryIsError,
    error: summaryError,
  } = useApiData("LeadReportedSummary", {}, { staleTime: STALE_TIME });

  const {
    data: moversData,
    loading: moversLoading,
    fetching: moversFetching,
    isError: moversIsError,
    error: moversError,
  } = useApiData("LeadMovers", {}, { staleTime: STALE_TIME });

  const {
    data: staleCdcData,
    loading: staleCdcLoading,
    fetching: staleCdcFetching,
    isError: staleCdcIsError,
    error: staleCdcError,
  } = useApiData("LeadStaleCdc", {}, { staleTime: STALE_TIME });

  // ---- Derived: summary row ----
  const summary: SummaryRow | null = summaryData?.rows?.[0] ?? null;

  // ---- Derived: stale CDC count (for tile) ----
  const staleCdcCount = staleCdcData?.rows?.length ?? null;

  // ---- Derived: movers with client-side search + pagination ----
  const filteredMovers = useMemo(() => {
    const rows: MoverRow[] = moversData?.rows ?? [];
    if (!debouncedSearch) return rows;
    const term = debouncedSearch.toLowerCase();
    return rows.filter((r) => r.CUSTOMER_PUBLIC_ID.toLowerCase().includes(term));
  }, [moversData, debouncedSearch]);

  const totalMovers = moversData?.rows?.length ?? 0;
  const isCapped = totalMovers === 20000;
  const filteredCount = filteredMovers.length;
  const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));
  const pageRows = filteredMovers.slice(page * pageSize, (page + 1) * pageSize);

  // ---- Render ----
  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-lg font-semibold">Lead FBO to Ledger</h2>
        <p className="text-sm text-muted-foreground mt-1">
          What we reported to Lead at the last midnight-ET cut vs the live ledger.
          Differences are intraday movement — expected. The only alarm here is a stale CDC gap.
        </p>
      </div>

      {/* ======== SECTION 1: Tiles ======== */}
      {summaryIsError ? (
        <ErrorBanner title="Summary query failed — tiles unavailable" error={summaryError} />
      ) : summaryLoading ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-24" />
          ))}
        </div>
      ) : (
        <div className={summaryFetching ? "opacity-70" : ""}>
          {summaryFetching && (
            <p className="text-xs text-muted-foreground mb-1">Updating…</p>
          )}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
            <SummaryTile
              label="Reported at Cut"
              value={fmtUsd(summary?.REPORTED_TOTAL_USD)}
              subtitle={summary ? `cut: ${summary.REPORT_CUT.replace(" 00:00:00.000", "")} 00:00 ET` : undefined}
            />
            <SummaryTile
              label="Live Now"
              value={fmtUsd(summary?.LIVE_TOTAL_USD)}
              subtitle="live — drifts intraday"
            />
            <SummaryTile
              label="Net Movement Since Cut"
              value={fmtSignedUsd(summary?.NET_MOVEMENT_USD)}
              subtitle="normal intraday drift"
            />
            <SummaryTile
              label="Wallets Moved"
              value={summary ? `${fmtNum((summary.MOVED_UNDER_1 + summary.MOVED_1_PLUS))} of ${fmtNum(summary.TOTAL_WALLETS)}` : "—"}
              subtitle={summary ? `≥$1: ${fmtNum(summary.MOVED_1_PLUS)} · <$1: ${fmtNum(summary.MOVED_UNDER_1)}` : undefined}
            />
            <SummaryTile
              label="New Wallets Since Cut"
              value={fmtNum(summary?.MISSING_CDC)}
              subtitle="created after the cut — no reported balance yet (counted as $0 reported)"
            />
            {/* Stale CDC tile — independent data source */}
            {staleCdcIsError ? (
              <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3">
                <p className="text-xs font-medium text-red-800 uppercase tracking-wide mb-1">
                  Stale CDC Gaps
                </p>
                <p className="text-lg font-semibold text-red-700">Error</p>
                <p className="text-[11px] text-red-600 mt-1">query failed</p>
              </div>
            ) : staleCdcLoading ? (
              <Skeleton className="h-24" />
            ) : (
              <SummaryTile
                label="Stale CDC Gaps"
                value={staleCdcCount === 0 ? "0 — healthy" : String(staleCdcCount)}
                variant={staleCdcCount === 0 ? "green" : "red"}
                subtitle={staleCdcCount === 0 ? "no gaps detected" : "⚠ data gaps found — see monitor below"}
              />
            )}
          </div>
        </div>
      )}

      {/* ======== SECTION 2: Movers Table ======== */}
      {moversIsError ? (
        <ErrorBanner title="Movers query failed — table unavailable" error={moversError} />
      ) : moversLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-8 w-64" />
          <Skeleton className="h-64" />
        </div>
      ) : (
        <div className={moversFetching ? "opacity-70" : ""}>
          {moversFetching && (
            <p className="text-xs text-muted-foreground mb-1">Updating…</p>
          )}
          {/* Table header */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium text-foreground">
                {debouncedSearch
                  ? `${fmtNum(filteredCount)} matching`
                  : isCapped
                  ? "20,000+ (capped)"
                  : `${fmtNum(filteredCount)} movers`}{" "}
                · Page {page + 1} of {fmtNum(totalPages)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                placeholder="Search customer ID…"
                value={search}
                onChange={handleSearchChange}
                className="h-8 w-56 rounded-md border border-input bg-background px-3 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-ring"
              />
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(0);
                }}
                className="h-8 rounded-md border border-input bg-background px-2 text-sm"
              >
                {PAGE_SIZES.map((ps) => (
                  <option key={ps} value={ps}>
                    {ps} / page
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Table */}
          <div className="rounded-lg border overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr>
                  <th className="px-4 py-2 text-left font-medium text-muted-foreground">Customer ID</th>
                  <th className="px-4 py-2 text-right font-medium text-muted-foreground">Reported USD</th>
                  <th className="px-4 py-2 text-right font-medium text-muted-foreground">Live USD</th>
                  <th className="px-4 py-2 text-right font-medium text-muted-foreground">Movement USD</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {pageRows.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-4 py-6 text-center text-muted-foreground">
                      {debouncedSearch ? "No matching customers" : "No movers (all wallets unchanged)"}
                    </td>
                  </tr>
                ) : (
                  pageRows.map((row) => (
                    <tr key={row.CUSTOMER_PUBLIC_ID} className="hover:bg-muted/30">
                      <td className="px-4 py-2 font-mono text-xs">{row.CUSTOMER_PUBLIC_ID}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{fmtUsd(row.REPORTED_USD)}</td>
                      <td className="px-4 py-2 text-right tabular-nums">{fmtUsd(row.LIVE_USD)}</td>
                      <td className={`px-4 py-2 text-right tabular-nums ${row.MOVEMENT_USD < 0 ? "text-red-600" : ""}`}>
                        {fmtSignedUsd(row.MOVEMENT_USD)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination controls */}
          {totalPages > 1 && (
            <div className="flex items-center justify-end gap-2 mt-2">
              <button
                disabled={page === 0}
                onClick={() => setPage((p) => p - 1)}
                className="h-7 px-2 text-xs rounded border border-input bg-background disabled:opacity-40"
              >
                ← Prev
              </button>
              <button
                disabled={page >= totalPages - 1}
                onClick={() => setPage((p) => p + 1)}
                className="h-7 px-2 text-xs rounded border border-input bg-background disabled:opacity-40"
              >
                Next →
              </button>
            </div>
          )}
        </div>
      )}

      {/* ======== SECTION 3: Stale CDC Monitor ======== */}
      {staleCdcIsError ? (
        <ErrorBanner title="Stale CDC monitor query failed" error={staleCdcError} />
      ) : staleCdcLoading ? (
        <div className="space-y-2">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-16" />
        </div>
      ) : (
        <div className={staleCdcFetching ? "opacity-70" : ""}>
          {staleCdcFetching && (
            <p className="text-xs text-muted-foreground mb-1">Updating…</p>
          )}
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-foreground">Stale CDC Monitor</h3>
            {staleCdcData!.rows.length === 0 ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3">
                <div className="flex items-center gap-2">
                  <Icon icon="check-circle" className="h-4 w-4 text-emerald-600" />
                  <span className="text-sm font-medium text-emerald-800">
                    0 stale gaps — CDC coverage healthy
                  </span>
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-amber-300 bg-amber-50 overflow-hidden">
                <div className="px-4 py-2 border-b border-amber-200 bg-amber-100/50">
                  <span className="text-sm font-medium text-amber-800">
                    ⚠ {staleCdcData!.rows.length} wallet{staleCdcData!.rows.length > 1 ? "s" : ""} older than 48h missing CDC row — escalate
                  </span>
                </div>
                <table className="w-full text-sm">
                  <thead className="bg-amber-100/30">
                    <tr>
                      <th className="px-4 py-2 text-left font-medium text-amber-800">Customer ID</th>
                      <th className="px-4 py-2 text-right font-medium text-amber-800">Live USD</th>
                      <th className="px-4 py-2 text-right font-medium text-amber-800">Created</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-amber-200">
                    {staleCdcData!.rows.map((row: StaleCdcRow) => (
                      <tr key={row.CUSTOMER_PUBLIC_ID}>
                        <td className="px-4 py-2 font-mono text-xs">{row.CUSTOMER_PUBLIC_ID}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{fmtUsd(row.LIVE_USD)}</td>
                        <td className="px-4 py-2 text-right text-xs">{row.DT_CREATED}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
