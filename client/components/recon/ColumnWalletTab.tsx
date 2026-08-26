import { useState, useCallback, useRef, useEffect } from "react";
import { useApiData } from "@/hooks/useApiData";
import { cn } from "@/lib/utils";
import { Icon } from "@/components/ui/icon";
import { Badge } from "@/components/ui/badge";

// ─── Types ────────────────────────────────────────────────────────────
type SummaryRow = {
  SNAPSHOT_DATE: string;
  ACCOUNTS: number;
  MATCHED_EXACTLY: number;
  COLUMN_ONLY_NO_CUSTOMER: number;
  NOT_IN_SNAPSHOT: number;
  TOTAL_COLUMN: number;
  TOTAL_LEDGER: number;
  NET_VARIANCE: number;
  STRUCTURAL_FLOAT_VARIANCE: number;
  ACTIONABLE_VARIANCE: number;
  ACCOUNTS_IN_OVERDRAFT_ASOF: number;
  TOTAL_OVERDRAFT_ASOF: number;
  ACCOUNTS_IN_OVERDRAFT_LIVE: number;
  TOTAL_OVERDRAFT_LIVE: number;
};

type DetailRow = {
  SNAPSHOT_DATE: string | null;
  BANK_ACCOUNT_ID: string | null;
  CUSTOMER_PUBLIC_ID: string | null;
  CUSTOMER_ID: string | null;
  CURRENTLY_ONBOARDED: boolean;
  BANK_ACCOUNT_STATUS: string | null;
  COLUMN_AVAILABLE: number | null;
  COLUMN_LOCKED: number | null;
  LEDGER_SNAPSHOT: number | null;
  LEDGER_LIVE: number | null;
  VARIANCE: number | null;
  IN_OVERDRAFT_ASOF: boolean;
  OVERDRAFT_AMOUNT_ASOF: number | null;
  IN_OVERDRAFT_LIVE: boolean;
  OVERDRAFT_AMOUNT_LIVE: number | null;
  RECON_STATUS: string;
  VARIANCE_AGE_DAYS: number | null;
};

type CustomerRow = {
  CUSTOMER_PUBLIC_ID: string | null;
  ACCOUNT_COUNT: number;
  COLUMN_AVAILABLE: number | null;
  LEDGER_SNAPSHOT: number | null;
  LEDGER_LIVE: number | null;
  VARIANCE: number | null;
  WORST_STATUS: string;
  IN_OVERDRAFT: boolean;
  OVERDRAFT_AMOUNT: number | null;
  CURRENTLY_ONBOARDED: boolean;
  VARIANCE_AGE_DAYS: number | null;
};

// ─── Constants ────────────────────────────────────────────────────────
const ALL_EXCEPTION_STATUSES = [
  "VARIANCE",
  "LEDGER_ONLY_BALANCE",
  "COLUMN_ONLY_NO_CUSTOMER",
  "COLUMN_OVERDRAWN_LEDGER_ZERO",
  "NOT_IN_SNAPSHOT",
  "COLUMN_FLOAT_LEDGER_ZERO",
] as const;

type ReconStatus = (typeof ALL_EXCEPTION_STATUSES)[number] | "MATCHED" | "DUST_UNDER_1";

const SEVERITY_MAP: Record<string, { color: string; stripe: string; label: string }> = {
  VARIANCE: { color: "bg-red-100 text-red-800", stripe: "bg-red-500", label: "review" },
  LEDGER_ONLY_BALANCE: { color: "bg-red-100 text-red-800", stripe: "bg-red-500", label: "review" },
  COLUMN_ONLY_NO_CUSTOMER: { color: "bg-red-100 text-red-800", stripe: "bg-red-500", label: "review" },
  COLUMN_OVERDRAWN_LEDGER_ZERO: { color: "bg-amber-100 text-amber-800", stripe: "bg-amber-500", label: "overdraft" },
  NOT_IN_SNAPSHOT: { color: "bg-amber-100 text-amber-800", stripe: "bg-amber-500", label: "monitor" },
  COLUMN_FLOAT_LEDGER_ZERO: { color: "bg-slate-100 text-slate-700", stripe: "bg-slate-400", label: "structural" },
  MATCHED: { color: "bg-green-100 text-green-700", stripe: "bg-green-500", label: "matched" },
  DUST_UNDER_1: { color: "bg-green-100 text-green-700", stripe: "bg-green-400", label: "dust" },
};

const PAGE_SIZE_OPTIONS = [50, 100, 500] as const;
const DEFAULT_PAGE_SIZE = 50;
const MATERIALITY_STOPS = [0, 100, 1000];
const MIN_AGE_STOPS = [0, 7, 14, 30, 60];
const DEBOUNCE_MS = 500;

// Sort column keys matching SORT_WHITELIST on the backend
type SortKey = "variance" | "variance_age" | "column_available" | "ledger_available" | "overdraft_amount";
type SortDir = "asc" | "desc";

// ─── Helpers ──────────────────────────────────────────────────────────
function fmtUsd(val: number | null | undefined, decimals = 0): string {
  if (val === null || val === undefined) return "—";
  return "$" + val.toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals });
}

function fmtCount(val: number | null | undefined): string {
  if (val === null || val === undefined) return "—";
  return val.toLocaleString("en-US");
}

function truncate(s: string | null, len = 14): string {
  if (!s) return "—";
  return s.length > len ? s.slice(0, len) + "…" : s;
}

function fmtAge(days: number | null | undefined): string {
  if (days === null || days === undefined) return "—";
  if (days >= 60) return "60+";
  return `${days}d`;
}

// ─── SortableHeader sub-component ─────────────────────────────────────
function SortableHeader({
  label,
  sortKey,
  currentSort,
  currentDir,
  onSort,
  align = "left",
}: {
  label: string;
  sortKey: SortKey;
  currentSort: SortKey;
  currentDir: SortDir;
  onSort: (key: SortKey) => void;
  align?: "left" | "right" | "center";
}) {
  const active = currentSort === sortKey;
  return (
    <th
      className={cn(
        "px-3 py-2 font-medium cursor-pointer select-none hover:bg-muted/40 transition-colors",
        align === "right" ? "text-right" : align === "center" ? "text-center" : "text-left"
      )}
      onClick={() => onSort(sortKey)}
    >
      <span className="inline-flex items-center gap-1">
        {label}
        {active ? (
          <Icon icon={currentDir === "asc" ? "arrow-up" : "arrow-down"} className="h-3 w-3 text-primary" />
        ) : (
          <Icon icon="arrow-up-down" className="h-3 w-3 text-muted-foreground/50" />
        )}
      </span>
    </th>
  );
}

// ─── Component ────────────────────────────────────────────────────────
export default function ColumnWalletTab() {
  // Summary API — cached with long stale time (once a day snapshot)
  const { data: summaryData, loading: summaryLoading, fetching: summaryFetching } = useApiData(
    "ColumnWalletSummary",
    {},
    { staleTime: 86_400_000 } // 24 hours
  );

  // Variance Age distribution — 24h cache
  const { data: ageData } = useApiData(
    "ColumnWalletVarianceAge",
    {},
    { staleTime: 86_400_000 }
  );

  // Detail filters
  const [viewMode, setViewMode] = useState<"customer" | "account">("customer");
  const [customerSearch, setCustomerSearch] = useState("");
  const [debouncedCustomer, setDebouncedCustomer] = useState("");
  const [overdraftOnly, setOverdraftOnly] = useState(false);
  const [materialityIdx, setMaterialityIdx] = useState(0);
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>([...ALL_EXCEPTION_STATUSES]);
  const [page, setPage] = useState(0);
  const [pageSize, setPageSize] = useState<number>(DEFAULT_PAGE_SIZE);
  const [showColumnLocked, setShowColumnLocked] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Sort state
  const [sortBy, setSortBy] = useState<SortKey>("variance");
  const [sortDir, setSortDir] = useState<SortDir>("desc");

  // Min-age filter
  const [minAgeDays, setMinAgeDays] = useState<number>(0);

  const debounceRef = useRef<ReturnType<typeof setTimeout>>();

  // Debounce customer search and materiality slider
  const handleCustomerChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setCustomerSearch(e.target.value);
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setDebouncedCustomer(e.target.value.trim());
      setPage(0);
    }, DEBOUNCE_MS);
  }, []);

  const [debouncedMateriality, setDebouncedMateriality] = useState(MATERIALITY_STOPS[0]);
  const materialityTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const handleMaterialityChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const idx = parseInt(e.target.value, 10);
    setMaterialityIdx(idx);
    clearTimeout(materialityTimerRef.current);
    materialityTimerRef.current = setTimeout(() => {
      setDebouncedMateriality(MATERIALITY_STOPS[idx]);
      setPage(0);
    }, DEBOUNCE_MS);
  }, []);

  useEffect(() => {
    return () => {
      clearTimeout(debounceRef.current);
      clearTimeout(materialityTimerRef.current);
    };
  }, []);

  // Reset page when filters change
  useEffect(() => { setPage(0); }, [overdraftOnly, selectedStatuses, viewMode, minAgeDays, pageSize]);

  // Sort handler — toggle direction if same column, else default desc
  const handleSort = useCallback((key: SortKey) => {
    setSortBy((prev) => {
      if (prev === key) {
        setSortDir((d) => (d === "desc" ? "asc" : "desc"));
        return prev;
      }
      setSortDir("desc");
      return key;
    });
    setPage(0);
  }, []);

  // Detail API — server-side pagination + sort + age filter
  const { data: detailData, loading: detailLoading, fetching: detailFetching, isError: detailIsError, error: detailError } = useApiData(
    "ColumnWalletDetail",
    {
      customerPublicId: debouncedCustomer || null,
      overdraftOnly,
      materialityMin: debouncedMateriality,
      statuses: debouncedCustomer ? [] : selectedStatuses,
      groupByCustomer: viewMode === "customer",
      offset: page * pageSize,
      pageSize,
      sortBy,
      sortDir,
      minAgeDays: minAgeDays > 0 ? minAgeDays : null,
    },
    { staleTime: 60_000 }
  );

  // Count API — same filters, no pagination
  const { data: countData, isError: countIsError, error: countError } = useApiData(
    "ColumnWalletDetailCount",
    {
      customerPublicId: debouncedCustomer || null,
      overdraftOnly,
      materialityMin: debouncedMateriality,
      statuses: debouncedCustomer ? [] : selectedStatuses,
      groupByCustomer: viewMode === "customer",
      minAgeDays: minAgeDays > 0 ? minAgeDays : null,
    },
    { staleTime: 60_000 }
  );

  // Derived data
  const summary: SummaryRow | null = summaryData?.rows?.[0] ?? null;
  const rows = detailData?.rows ?? [];
  const totalCount = countData?.count ?? null;
  const totalPages = totalCount !== null ? Math.max(1, Math.ceil(totalCount / pageSize)) : null;
  const hasMore = rows.length === pageSize;

  // Rows typed per view mode
  const accountRows: DetailRow[] = viewMode === "account" ? (rows as DetailRow[]) : [];
  const customerRows: CustomerRow[] = viewMode === "customer" ? (rows as CustomerRow[]) : [];

  // Copy bank account ID to clipboard
  const handleCopy = useCallback((id: string) => {
    navigator.clipboard.writeText(id);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  }, []);

  // Status toggle
  const toggleStatus = useCallback((status: string) => {
    setSelectedStatuses((prev) =>
      prev.includes(status) ? prev.filter((s) => s !== status) : [...prev, status]
    );
  }, []);

  // ─── Render ──────────────────────────────────────────────────────────
  if (summaryLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <Icon icon="loader-2" className="h-6 w-6 animate-spin text-muted-foreground" />
        <span className="ml-2 text-sm text-muted-foreground">Loading summary…</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header + Date Chip */}
      <div className="flex items-center gap-3">
        <h2 className="text-lg font-semibold">Column Wallet vs. Ledger</h2>
        {summary && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700">
            <Icon icon="calendar" className="h-3.5 w-3.5" />
            {summary.SNAPSHOT_DATE}
            <span className="text-slate-500">· Both sides as-of snapshot midnight (CDC)</span>
          </span>
        )}
        {summaryFetching && !summaryLoading && (
          <span className="text-xs text-muted-foreground">Updating…</span>
        )}
      </div>

      {/* Summary Cards — 2 rows of 4 */}
      {summary && (
        <div className="flex flex-col gap-3">
          <div className="grid grid-cols-4 gap-3">
            <StatTile label="Snapshot Date" value={summary.SNAPSHOT_DATE} type="text" />
            <StatTile
              label="Accounts"
              value={fmtCount(summary.ACCOUNTS)}
              subtitle={`${fmtCount(summary.MATCHED_EXACTLY)} tie exactly`}
              type="text"
            />
            <StatTile label="Total Column" value={fmtUsd(summary.TOTAL_COLUMN)} type="text" />
            <StatTile label="Total Ledger (snapshot)" value={fmtUsd(summary.TOTAL_LEDGER)} type="text" />
          </div>
          <div className="grid grid-cols-4 gap-3">
            <StatTile label="Net Variance" value={fmtUsd(summary.NET_VARIANCE)} type="neutral" />
            <StatTile label="Structural Float" value={fmtUsd(summary.STRUCTURAL_FLOAT_VARIANCE)} type="neutral" />
            <StatTile
              label="Actionable Variance"
              value={fmtUsd(summary.ACTIONABLE_VARIANCE)}
              type={summary.ACTIONABLE_VARIANCE !== 0 ? "danger" : "neutral"}
            />
            <StatTile
              label="Overdraft (as-of)"
              value={`${fmtCount(summary.ACCOUNTS_IN_OVERDRAFT_ASOF)} accts`}
              subtitle={fmtUsd(summary.TOTAL_OVERDRAFT_ASOF)}
              type="text"
            />
          </div>

          {/* Variance Age Distribution (if loaded) */}
          {ageData?.distribution && (
            <div className="grid grid-cols-4 gap-3">
              {ageData.distribution.map((b: { BUCKET: string; COUNT: number }) => (
                <StatTile
                  key={b.BUCKET}
                  label={`Age: ${b.BUCKET}`}
                  value={fmtCount(b.COUNT)}
                  type="text"
                />
              ))}
            </div>
          )}

          {/* Overdraft caption */}
          <p className="text-xs text-muted-foreground leading-relaxed max-w-3xl">
            As of the {summary.SNAPSHOT_DATE} snapshot. The Column Bank Overdraft Report shows a live figure
            (currently {fmtCount(summary.ACCOUNTS_IN_OVERDRAFT_LIVE)} / {fmtUsd(summary.TOTAL_OVERDRAFT_LIVE)});
            the two differ by post-snapshot churn.
          </p>
        </div>
      )}

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-4 border-t pt-4">
        {/* View toggle */}
        <div className="inline-flex rounded-md border divide-x text-xs">
          <button
            onClick={() => setViewMode("customer")}
            className={cn(
              "px-3 py-1.5 rounded-l-md transition-colors",
              viewMode === "customer" ? "bg-primary text-primary-foreground font-medium" : "bg-background hover:bg-muted"
            )}
          >
            Customer
          </button>
          <button
            onClick={() => setViewMode("account")}
            className={cn(
              "px-3 py-1.5 rounded-r-md transition-colors",
              viewMode === "account" ? "bg-primary text-primary-foreground font-medium" : "bg-background hover:bg-muted"
            )}
          >
            Account
          </button>
        </div>

        {/* Overdraft toggle */}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={overdraftOnly}
            onChange={(e) => setOverdraftOnly(e.target.checked)}
            className="h-4 w-4 rounded border-gray-300"
          />
          Overdraft only
        </label>

        {/* Materiality slider */}
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Materiality ≥</span>
          <input
            type="range"
            min={0}
            max={MATERIALITY_STOPS.length - 1}
            step={1}
            value={materialityIdx}
            onChange={handleMaterialityChange}
            className="w-24 h-2 accent-primary"
          />
          <span className="text-xs font-medium w-12">
            {MATERIALITY_STOPS[materialityIdx] === 0 ? "$0" : fmtUsd(MATERIALITY_STOPS[materialityIdx])}
          </span>
        </div>

        {/* Min-age filter */}
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Age ≥</span>
          <select
            value={minAgeDays}
            onChange={(e) => setMinAgeDays(Number(e.target.value))}
            className="rounded-md border border-input bg-background px-2 py-1 text-xs"
          >
            {MIN_AGE_STOPS.map((d) => (
              <option key={d} value={d}>{d === 0 ? "All" : d === 60 ? "60+" : `${d}d`}</option>
            ))}
          </select>
        </div>

        {/* Page size selector */}
        <div className="flex items-center gap-2">
          <span className="text-xs text-muted-foreground">Per page:</span>
          <select
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
            className="rounded-md border border-input bg-background px-2 py-1 text-xs"
          >
            {PAGE_SIZE_OPTIONS.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
        </div>

        {/* Status multi-select */}
        <div className="flex items-center gap-1 flex-wrap">
          <span className="text-xs text-muted-foreground mr-1">Status:</span>
          {ALL_EXCEPTION_STATUSES.map((s) => (
            <button
              key={s}
              onClick={() => toggleStatus(s)}
              className={cn(
                "text-[10px] px-1.5 py-0.5 rounded border transition-colors",
                selectedStatuses.includes(s)
                  ? "bg-primary/10 border-primary/30 text-primary font-medium"
                  : "bg-muted/50 border-transparent text-muted-foreground"
              )}
            >
              {s.replace(/_/g, " ").toLowerCase()}
            </button>
          ))}
        </div>

        {/* Customer search */}
        <div className="flex items-center gap-2 ml-auto">
          <Icon icon="search" className="h-4 w-4 text-muted-foreground" />
          <input
            type="text"
            placeholder="Customer ID…"
            value={customerSearch}
            onChange={handleCustomerChange}
            className="w-48 rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          />
        </div>
      </div>

      {/* Grid */}
      <div className={cn("relative", detailFetching && !detailLoading && "opacity-70")}>
        {detailFetching && !detailLoading && (
          <div className="text-xs text-muted-foreground mb-1">Updating…</div>
        )}
        {detailLoading ? (
          <div className="flex items-center justify-center h-48">
            <Icon icon="loader-2" className="h-5 w-5 animate-spin text-muted-foreground" />
            <span className="ml-2 text-sm text-muted-foreground">Loading detail…</span>
          </div>
        ) : detailIsError || countIsError ? (
          <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3">
            <div className="flex items-start gap-2">
              <Icon icon="alert-triangle" className="h-4 w-4 text-red-600 mt-0.5 shrink-0" />
              <div className="flex flex-col gap-1 min-w-0">
                <span className="text-sm font-medium text-red-800">Query failed — this is NOT a clean result</span>
                <pre className="text-xs text-red-700 whitespace-pre-wrap break-words max-h-32 overflow-y-auto">
                  {detailIsError ? String((detailError as any)?.message ?? detailError) : String((countError as any)?.message ?? countError)}
                </pre>
              </div>
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs text-muted-foreground">
                {totalCount !== null ? `${totalCount.toLocaleString()} exceptions` : `${rows.length} rows`} · page {page + 1}{totalPages !== null ? ` of ${totalPages}` : hasMore ? "+" : ""}
              </span>
              <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <input
                  type="checkbox"
                  checked={showColumnLocked}
                  onChange={(e) => setShowColumnLocked(e.target.checked)}
                  className="h-3 w-3 rounded border-gray-300"
                />
                Show column_locked
              </label>
            </div>

            <div className="overflow-x-auto border rounded-lg">
              {viewMode === "customer" ? (
                /* ─── Customer View ─── */
                <table className="min-w-full text-xs">
                  <thead className="bg-muted/30 border-b">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Status</th>
                      <th className="px-3 py-2 text-left font-medium">Customer ID</th>
                      <th className="px-3 py-2 text-center font-medium">Accounts</th>
                      <SortableHeader label="Column Avail" sortKey="column_available" currentSort={sortBy} currentDir={sortDir} onSort={handleSort} align="right" />
                      <SortableHeader label="Ledger (snapshot)" sortKey="ledger_available" currentSort={sortBy} currentDir={sortDir} onSort={handleSort} align="right" />
                      <SortableHeader label="Variance" sortKey="variance" currentSort={sortBy} currentDir={sortDir} onSort={handleSort} align="right" />
                      <SortableHeader label="Age" sortKey="variance_age" currentSort={sortBy} currentDir={sortDir} onSort={handleSort} align="center" />
                      <SortableHeader label="Overdraft" sortKey="overdraft_amount" currentSort={sortBy} currentDir={sortDir} onSort={handleSort} align="center" />
                      <th className="px-3 py-2 text-center font-medium">Onboarded</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {customerRows.map((row, i) => {
                      const sev = SEVERITY_MAP[row.WORST_STATUS] ?? SEVERITY_MAP.VARIANCE;
                      const variance = row.VARIANCE ?? 0;
                      return (
                        <tr key={`${row.CUSTOMER_PUBLIC_ID ?? "none"}-${i}`} className="hover:bg-muted/20">
                          <td className="px-3 py-2">
                            <span className={cn("inline-flex items-center rounded-full text-[10px] font-semibold overflow-hidden", sev.color)}>
                              <span className={cn("w-1.5 self-stretch", sev.stripe)} />
                              <span className="px-2 py-0.5">{row.WORST_STATUS.replace(/_/g, " ")}</span>
                            </span>
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px]">
                            {row.CUSTOMER_PUBLIC_ID ? (
                              <button className="text-primary hover:underline" title={row.CUSTOMER_PUBLIC_ID}>
                                {row.CUSTOMER_PUBLIC_ID}
                              </button>
                            ) : (
                              <span className="text-muted-foreground italic">No customer</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-center tabular-nums">{row.ACCOUNT_COUNT}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtUsd(row.COLUMN_AVAILABLE, 2)}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtUsd(row.LEDGER_SNAPSHOT, 2)}</td>
                          <td className={cn(
                            "px-3 py-2 text-right font-mono tabular-nums font-medium",
                            variance < 0 ? "text-red-600" : variance > 0 ? "text-green-600" : ""
                          )}>
                            {variance < 0 ? "-" : ""}${Math.abs(variance).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="px-3 py-2 text-center tabular-nums">
                            <span className={cn(
                              "text-xs font-medium",
                              (row.VARIANCE_AGE_DAYS ?? 0) >= 60 ? "text-red-600" :
                              (row.VARIANCE_AGE_DAYS ?? 0) >= 30 ? "text-amber-600" :
                              (row.VARIANCE_AGE_DAYS ?? 0) >= 7 ? "text-orange-500" : "text-muted-foreground"
                            )}>
                              {fmtAge(row.VARIANCE_AGE_DAYS)}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-center">
                            {row.IN_OVERDRAFT ? (
                              <span className="inline-flex items-center gap-1 text-amber-600">
                                <Icon icon="alert-triangle" className="h-3 w-3" />
                                <span className="text-[10px]">{fmtUsd(row.OVERDRAFT_AMOUNT, 2)}</span>
                              </span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 text-center">
                            {row.CURRENTLY_ONBOARDED ? (
                              <Icon icon="check" className="h-4 w-4 text-green-600 mx-auto" />
                            ) : (
                              <Badge variant="secondary" className="text-[10px]">offboarded</Badge>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    {customerRows.length === 0 && (
                      <tr>
                        <td colSpan={9} className="px-3 py-8 text-center text-muted-foreground">
                          No rows match the current filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              ) : (
                /* ─── Account View ─── */
                <table className="min-w-full text-xs">
                  <thead className="bg-muted/30 border-b">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Status</th>
                      <th className="px-3 py-2 text-left font-medium">Customer ID</th>
                      <th className="px-3 py-2 text-left font-medium">Bank Account ID</th>
                      <SortableHeader label="Column Avail" sortKey="column_available" currentSort={sortBy} currentDir={sortDir} onSort={handleSort} align="right" />
                      <SortableHeader label="Ledger (snapshot)" sortKey="ledger_available" currentSort={sortBy} currentDir={sortDir} onSort={handleSort} align="right" />
                      <th className="px-3 py-2 text-right font-medium">Ledger (live)</th>
                      <SortableHeader label="Variance" sortKey="variance" currentSort={sortBy} currentDir={sortDir} onSort={handleSort} align="right" />
                      <SortableHeader label="Age" sortKey="variance_age" currentSort={sortBy} currentDir={sortDir} onSort={handleSort} align="center" />
                      <SortableHeader label="Overdraft" sortKey="overdraft_amount" currentSort={sortBy} currentDir={sortDir} onSort={handleSort} align="center" />
                      <th className="px-3 py-2 text-center font-medium">Onboarded</th>
                      <th className="px-3 py-2 text-left font-medium">Account Status</th>
                      {showColumnLocked && <th className="px-3 py-2 text-right font-medium">Column Locked</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {accountRows.map((row, i) => {
                      const sev = SEVERITY_MAP[row.RECON_STATUS] ?? SEVERITY_MAP.VARIANCE;
                      const variance = row.VARIANCE ?? 0;
                      return (
                        <tr key={`${row.BANK_ACCOUNT_ID ?? i}-${i}`} className="hover:bg-muted/20">
                          <td className="px-3 py-2">
                            <span className={cn("inline-flex items-center rounded-full text-[10px] font-semibold overflow-hidden", sev.color)}>
                              <span className={cn("w-1.5 self-stretch", sev.stripe)} />
                              <span className="px-2 py-0.5">{row.RECON_STATUS.replace(/_/g, " ")}</span>
                            </span>
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px]">
                            {row.CUSTOMER_PUBLIC_ID ? (
                              <button className="text-primary hover:underline" title={row.CUSTOMER_PUBLIC_ID}>
                                {row.CUSTOMER_PUBLIC_ID}
                              </button>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2 font-mono text-[11px]">
                            {row.BANK_ACCOUNT_ID ? (
                              <button
                                className="flex items-center gap-1 hover:text-primary"
                                onClick={() => handleCopy(row.BANK_ACCOUNT_ID!)}
                                title={row.BANK_ACCOUNT_ID}
                              >
                                {truncate(row.BANK_ACCOUNT_ID)}
                                <Icon
                                  icon={copiedId === row.BANK_ACCOUNT_ID ? "check" : "copy"}
                                  className="h-3 w-3"
                                />
                              </button>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtUsd(row.COLUMN_AVAILABLE, 2)}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtUsd(row.LEDGER_SNAPSHOT, 2)}</td>
                          <td className="px-3 py-2 text-right font-mono tabular-nums text-muted-foreground">{fmtUsd(row.LEDGER_LIVE, 2)}</td>
                          <td className={cn(
                            "px-3 py-2 text-right font-mono tabular-nums font-medium",
                            variance < 0 ? "text-red-600" : variance > 0 ? "text-green-600" : ""
                          )}>
                            {variance < 0 ? "-" : ""}${Math.abs(variance).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </td>
                          <td className="px-3 py-2 text-center tabular-nums">
                            <span className={cn(
                              "text-xs font-medium",
                              (row.VARIANCE_AGE_DAYS ?? 0) >= 60 ? "text-red-600" :
                              (row.VARIANCE_AGE_DAYS ?? 0) >= 30 ? "text-amber-600" :
                              (row.VARIANCE_AGE_DAYS ?? 0) >= 7 ? "text-orange-500" : "text-muted-foreground"
                            )}>
                              {fmtAge(row.VARIANCE_AGE_DAYS)}
                            </span>
                          </td>
                          <td className="px-3 py-2 text-center">
                            {row.IN_OVERDRAFT_ASOF ? (
                              <span className="inline-flex items-center gap-1 text-amber-600">
                                <Icon icon="alert-triangle" className="h-3 w-3" />
                                <span className="text-[10px]">{fmtUsd(row.OVERDRAFT_AMOUNT_ASOF, 2)}</span>
                              </span>
                            ) : null}
                          </td>
                          <td className="px-3 py-2 text-center">
                            {row.CURRENTLY_ONBOARDED ? (
                              <Icon icon="check" className="h-4 w-4 text-green-600 mx-auto" />
                            ) : (
                              <Badge variant="secondary" className="text-[10px]">offboarded</Badge>
                            )}
                          </td>
                          <td className="px-3 py-2 text-xs">{row.BANK_ACCOUNT_STATUS ?? "—"}</td>
                          {showColumnLocked && (
                            <td className="px-3 py-2 text-right font-mono tabular-nums">{fmtUsd(row.COLUMN_LOCKED, 2)}</td>
                          )}
                        </tr>
                      );
                    })}
                    {accountRows.length === 0 && (
                      <tr>
                        <td colSpan={showColumnLocked ? 12 : 11} className="px-3 py-8 text-center text-muted-foreground">
                          No rows match the current filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              )}
            </div>

            {/* Pagination */}
            {(page > 0 || hasMore) && (
              <div className="flex items-center justify-center gap-2 mt-3">
                <button
                  disabled={page === 0}
                  onClick={() => setPage((p) => p - 1)}
                  className="px-2 py-1 text-xs rounded border disabled:opacity-40"
                >
                  ← Prev
                </button>
                <span className="text-xs text-muted-foreground">
                  Page {page + 1}
                </span>
                <button
                  disabled={!hasMore}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-2 py-1 text-xs rounded border disabled:opacity-40"
                >
                  Next →
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

// ─── StatTile sub-component ───────────────────────────────────────────
function StatTile({
  label,
  value,
  subtitle,
  type,
}: {
  label: string;
  value: string;
  subtitle?: string;
  type: "text" | "neutral" | "danger";
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-0.5 rounded-lg border p-3",
        type === "danger" ? "border-red-200 bg-red-50" : "border-slate-200 bg-slate-50"
      )}
    >
      <span className="text-[10px] font-medium text-muted-foreground uppercase tracking-wide">
        {label}
      </span>
      <span
        className={cn(
          "text-base font-bold tabular-nums",
          type === "danger" ? "text-red-700" : "text-foreground"
        )}
      >
        {value}
      </span>
      {subtitle && (
        <span className="text-[10px] text-muted-foreground">{subtitle}</span>
      )}
    </div>
  );
}
