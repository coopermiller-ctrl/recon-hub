import { useMemo } from "react";
import { useApiData } from "@/hooks/useApiData.js";
import { Icon } from "@/components/ui/icon";

// ---------- Types ----------
interface FundsRow {
  SOURCE: string;
  PARTNER_BUCKET: string;
  ACCOUNT: string;
  CURRENCY: string;
  BALANCE: number | null;
  AS_OF_DATE: string | null;
}

interface AnomalyRow {
  SECTION: string;
  CUSTOMER_PUBLIC_ID: string;
  BALANCE: number;
}

// ---------- Helpers ----------
function fmtUsd(val: number | null | undefined): string {
  if (val == null) return "—";
  return val.toLocaleString("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function ErrorBanner({ title, error }: { title: string; error: unknown }) {
  let message: string;
  try {
    message = error && typeof error === "object" && "message" in error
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

// ---------- Sub-components ----------
function SummaryTile({
  label,
  value,
  subtitle,
  variant = "neutral",
}: {
  label: string;
  value: string;
  subtitle?: string;
  variant?: "neutral" | "amber" | "slate" | "secondary";
}) {
  const bg =
    variant === "amber"
      ? "bg-amber-50 border-amber-200"
      : variant === "slate"
      ? "bg-slate-100 border-slate-300"
      : variant === "secondary"
      ? "bg-gray-50 border-gray-200"
      : "bg-white border-border";

  return (
    <div className={`rounded-lg border px-4 py-3 ${bg}`}>
      <p className="text-xs text-muted-foreground font-medium mb-1 uppercase tracking-wide">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      {subtitle && <p className="text-[11px] text-muted-foreground mt-1">{subtitle}</p>}
    </div>
  );
}

function BucketPill({ bucket }: { bucket: string }) {
  const cls =
    bucket === "LEAD"
      ? "bg-teal-100 text-teal-800"
      : bucket === "UNMAPPED"
      ? "bg-slate-200 text-slate-800"
      : "bg-gray-100 text-gray-600";
  return (
    <span className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${cls}`}>
      {bucket}
    </span>
  );
}

function BreakdownTable({ rows }: { rows: FundsRow[] }) {
  const sorted = useMemo(() => [...rows].sort((a, b) => Math.abs(b.BALANCE ?? 0) - Math.abs(a.BALANCE ?? 0)), [rows]);
  return (
    <div className="overflow-x-auto border rounded-lg">
      <table className="min-w-full text-sm">
        <thead className="bg-muted/40 border-b">
          <tr>
            <th className="text-left px-3 py-2 font-medium">Bucket</th>
            <th className="text-left px-3 py-2 font-medium">Source</th>
            <th className="text-left px-3 py-2 font-medium">Account</th>
            <th className="text-left px-3 py-2 font-medium">CCY</th>
            <th className="text-right px-3 py-2 font-medium">Balance (USD)</th>
            <th className="text-left px-3 py-2 font-medium">As-Of</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((row, i) => (
            <tr key={i} className={`border-b last:border-0 ${(row.BALANCE ?? 0) < 0 ? "bg-red-50/40" : ""}`}>
              <td className="px-3 py-2"><BucketPill bucket={row.PARTNER_BUCKET} /></td>
              <td className="px-3 py-2 text-muted-foreground">{row.SOURCE}</td>
              <td className="px-3 py-2 max-w-[300px] truncate" title={row.ACCOUNT}>{row.ACCOUNT}</td>
              <td className="px-3 py-2 text-muted-foreground">{row.CURRENCY}</td>
              <td className={`px-3 py-2 text-right tabular-nums font-medium ${(row.BALANCE ?? 0) < 0 ? "text-red-700" : ""}`}>
                {fmtUsd(row.BALANCE)}
              </td>
              <td className="px-3 py-2 text-muted-foreground">{row.AS_OF_DATE ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AnomalySection({ title, rows, emptyMsg }: { title: string; rows: AnomalyRow[]; emptyMsg: string }) {
  return (
    <div>
      <h4 className="text-sm font-semibold mb-2">{title}</h4>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground italic">{emptyMsg}</p>
      ) : (
        <div className="overflow-x-auto border rounded-lg">
          <table className="min-w-full text-sm">
            <thead className="bg-muted/40 border-b">
              <tr>
                <th className="text-left px-3 py-2 font-medium">Customer</th>
                <th className="text-right px-3 py-2 font-medium">Balance (USD)</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i} className={`border-b last:border-0 ${row.BALANCE < 0 ? "bg-red-50/40" : ""}`}>
                  <td className="px-3 py-2 font-mono text-xs">{row.CUSTOMER_PUBLIC_ID}</td>
                  <td className={`px-3 py-2 text-right tabular-nums font-medium ${row.BALANCE < 0 ? "text-red-700" : ""}`}>
                    {fmtUsd(row.BALANCE)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------- Main Component ----------
export default function LeadFboFundsTab() {
  // FundsMap (CKO + Stripe) — cached 24h
  const { data: fundsData, loading: fundsLoading, isError: fundsIsError, error: fundsError } = useApiData(
    "LeadFboFundsMap",
    {},
    { staleTime: 24 * 60 * 60 * 1000 }
  );
  // Ledger (slow, independent) — cached 24h
  const { data: ledgerData, loading: ledgerLoading, isError: ledgerIsError, error: ledgerError } = useApiData(
    "LeadFboLedgerLead",
    {},
    { staleTime: 24 * 60 * 60 * 1000 }
  );
  const { data: anomalyData, loading: anomalyLoading, isError: anomalyIsError, error: anomalyError } = useApiData(
    "LeadFboWalletAnomalies",
    {},
    { staleTime: 24 * 60 * 60 * 1000 }
  );

  // Derived tile values from FundsMap rows (CKO + Stripe only)
  const tiles = useMemo(() => {
    if (!fundsData?.rows) return null;
    const rows = fundsData.rows as FundsRow[];

    const ckoLead = rows.filter(r => r.PARTNER_BUCKET === "LEAD" && r.SOURCE === "CKO");
    const ckoColumn = rows.filter(r => r.PARTNER_BUCKET === "COLUMN" && r.SOURCE === "CKO");
    const ckoUnmapped = rows.filter(r => r.PARTNER_BUCKET === "UNMAPPED" && r.SOURCE === "CKO");
    const stripe = rows.filter(r => r.PARTNER_BUCKET === "COMPANY_WIDE" && r.SOURCE === "STRIPE");

    const sumBal = (arr: FundsRow[]) => arr.reduce((s, r) => s + (r.BALANCE ?? 0), 0);
    const ckoLeadTotal = sumBal(ckoLead);
    const stripeTotal = sumBal(stripe);
    const ckoUnmappedTotal = sumBal(ckoUnmapped);
    const ckoColumnTotal = sumBal(ckoColumn);

    return {
      ckoLeadTotal,
      ckoLeadAsOf: ckoLead[0]?.AS_OF_DATE ?? "—",
      ckoLeadCount: ckoLead.length,
      stripeTotal,
      stripeAsOf: stripe[0]?.AS_OF_DATE ?? "—",
      ckoUnmappedTotal,
      ckoUnmappedAsOf: ckoUnmapped[0]?.AS_OF_DATE ?? "—",
      ckoUnmappedCount: ckoUnmapped.length,
      ckoColumnTotal,
      ckoColumnAsOf: ckoColumn[0]?.AS_OF_DATE ?? "—",
      ckoColumnCount: ckoColumn.length,
    };
  }, [fundsData]);

  // Ledger tile data (independent of FundsMap)
  const ledgerTile = useMemo(() => {
    if (!ledgerData?.rows?.length) return null;
    const row = ledgerData.rows[0] as FundsRow;
    return {
      total: row.BALANCE,
      asOf: row.AS_OF_DATE ?? "—",
    };
  }, [ledgerData]);

  // Implied = Ledger/Lead - CKO/Lead (null when ledger unavailable)
  const implied = useMemo(() => {
    if (ledgerTile?.total == null || !tiles) return null;
    return ledgerTile.total - tiles.ckoLeadTotal;
  }, [ledgerTile, tiles]);

  // Anomaly splits
  const anomalySplits = useMemo(() => {
    if (!anomalyData?.rows) return null;
    const rows = anomalyData.rows as AnomalyRow[];
    const negative = rows.filter(r => r.SECTION === "negative");
    const top20 = rows.filter(r => r.SECTION === "top20");
    return { negative, top20 };
  }, [anomalyData]);

  // Negative CKO accounts from FundsMap (balance < 0)
  const negativeCko = useMemo(() => {
    if (!fundsData?.rows) return [];
    return (fundsData.rows as FundsRow[]).filter(r => r.SOURCE === "CKO" && (r.BALANCE ?? 0) < 0);
  }, [fundsData]);

  // Loading skeleton (only for CKO/Stripe + anomalies — ledger loads independently)
  if (fundsLoading || anomalyLoading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-6 bg-muted rounded w-48" />
        <div className="grid grid-cols-3 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-24 bg-muted rounded-lg" />
          ))}
        </div>
        <div className="h-64 bg-muted rounded-lg" />
      </div>
    );
  }

  // Error state for primary data
  if (fundsIsError) {
    return <ErrorBanner title="FundsMap query failed — this is NOT a clean result" error={fundsError} />;
  }
  if (anomalyIsError) {
    return <ErrorBanner title="WalletAnomalies query failed — this is NOT a clean result" error={anomalyError} />;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h2 className="text-lg font-bold">Lead FBO Funds</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          Each source has its own as-of date — shown per row. Ledger is live; Stripe and CKO are daily reports.
        </p>
      </div>

      {/* Tile row */}
      {tiles && (
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
          {/* Ledger tile — independent loading/error */}
          {ledgerLoading ? (
            <div className="rounded-lg border px-4 py-3 bg-white border-border animate-pulse">
              <div className="h-3 bg-muted rounded w-24 mb-2" />
              <div className="h-6 bg-muted rounded w-32" />
            </div>
          ) : ledgerIsError ? (
            <div className="rounded-lg border border-red-300 bg-red-50 px-4 py-3">
              <p className="text-xs text-muted-foreground font-medium mb-1 uppercase tracking-wide">Ledger — Owed to Customers</p>
              <p className="text-xs text-red-700">Ledger query timed out — retry</p>
            </div>
          ) : (
            <SummaryTile
              label="Ledger — Owed to Customers"
              value={fmtUsd(ledgerTile?.total ?? null)}
              subtitle={`as-of ${ledgerTile?.asOf ?? "—"} (live)`}
            />
          )}
          <SummaryTile
            label="CKO — Lead Accounts (in transit)"
            value={fmtUsd(tiles.ckoLeadTotal)}
            subtitle={`as-of ${tiles.ckoLeadAsOf} · ${tiles.ckoLeadCount} accounts`}
          />
          <SummaryTile
            label="Stripe (company-wide)"
            value={fmtUsd(tiles.stripeTotal)}
            subtitle={`as-of ${tiles.stripeAsOf} · not partner-split`}
            variant="secondary"
          />
          {/* Implied tile — shows "—" when ledger unavailable */}
          <SummaryTile
            label="Implied at FBO Bank"
            value={fmtUsd(implied)}
            subtitle={implied != null ? "Ledger/Lead − CKO/Lead" : "requires ledger data"}
            variant="amber"
          />
          <SummaryTile
            label="CKO — Unmapped Accounts"
            value={fmtUsd(tiles.ckoUnmappedTotal)}
            subtitle={`as-of ${tiles.ckoUnmappedAsOf} · ${tiles.ckoUnmappedCount} accounts · partner attribution pending treasury — excluded from all Lead totals`}
            variant="slate"
          />
          <SummaryTile
            label="CKO — Column Accounts"
            value={fmtUsd(tiles.ckoColumnTotal)}
            subtitle={`as-of ${tiles.ckoColumnAsOf} · ${tiles.ckoColumnCount} accounts · not Lead — shown for completeness`}
            variant="secondary"
          />
        </div>
      )}

      {/* Breakdown table */}
      <div>
        <h3 className="text-sm font-semibold mb-2">Breakdown (all accounts)</h3>
        {fundsData?.rows && <BreakdownTable rows={fundsData.rows as FundsRow[]} />}
      </div>

      {/* Anomaly panel */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold">Anomalies</h3>

        {/* Negative CKO accounts */}
        <div>
          <h4 className="text-sm font-semibold mb-2">Negative CKO accounts</h4>
          {negativeCko.length === 0 ? (
            <p className="text-xs text-muted-foreground italic">None</p>
          ) : (
            <div className="overflow-x-auto border rounded-lg">
              <table className="min-w-full text-sm">
                <thead className="bg-muted/40 border-b">
                  <tr>
                    <th className="text-left px-3 py-2 font-medium">Bucket</th>
                    <th className="text-left px-3 py-2 font-medium">Account</th>
                    <th className="text-right px-3 py-2 font-medium">Balance (USD)</th>
                    <th className="text-left px-3 py-2 font-medium">As-Of</th>
                  </tr>
                </thead>
                <tbody>
                  {negativeCko.map((row, i) => (
                    <tr key={i} className="border-b last:border-0 bg-red-50/40">
                      <td className="px-3 py-2"><BucketPill bucket={row.PARTNER_BUCKET} /></td>
                      <td className="px-3 py-2">{row.ACCOUNT}</td>
                      <td className="px-3 py-2 text-right tabular-nums font-medium text-red-700">{fmtUsd(row.BALANCE)}</td>
                      <td className="px-3 py-2 text-muted-foreground">{row.AS_OF_DATE ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Negative wallets + Top 20 from Query B */}
        {anomalySplits && (
          <>
            <AnomalySection
              title="Negative customer wallets"
              rows={anomalySplits.negative}
              emptyMsg="No negative wallets"
            />
            <AnomalySection
              title="Top 20 wallets by balance"
              rows={anomalySplits.top20}
              emptyMsg="No data"
            />
          </>
        )}
      </div>
    </div>
  );
}
