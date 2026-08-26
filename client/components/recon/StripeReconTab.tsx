import { useState, useMemo, useCallback, useEffect } from "react";
import { useApiData } from "@/hooks/useApiData";
import StatusCard from "@/components/recon/StatusCard";
import PercentCard from "@/components/recon/PercentCard";
import ReconGrid from "@/components/recon/ReconGrid";
import { Icon } from "@/components/ui/icon";

const STRIPE_COLUMNS = [
  { key: "RECON_STATUS", label: "Status", format: "status" as const },
  { key: "PAYMENT_INTENT_ID", label: "Payment Intent ID", format: "text" as const },
  { key: "USER_PAYMENT_PUBLIC_ID", label: "User Payment ID", format: "text" as const },
  { key: "BILL_TRANSACTION_ID", label: "Bill Txn ID", format: "text" as const },
  { key: "CUSTOMER_ID", label: "Customer ID", format: "text" as const },
  { key: "BANK_PARTNER", label: "Bank Partner", format: "text" as const },
  { key: "INTERNAL_AMOUNT", label: "Internal Amt", format: "money" as const },
  { key: "STRIPE_GROSS", label: "Stripe Gross", format: "money" as const },
  { key: "STRIPE_FEE", label: "Stripe Fee", format: "money" as const },
  { key: "STRIPE_NET", label: "Stripe Net", format: "money" as const },
  { key: "PAYOUT_DATE", label: "Payout Date", format: "text" as const },
  { key: "AUTOMATIC_PAYOUT_ID", label: "Payout ID", format: "text" as const },
];

type CardData = {
  title: string;
  subtitle?: string;
  count: number;
  amount: number;
  isException: boolean;
};

function getDefaultDate(latestDate: string | null): string {
  const today = new Date();
  const d3 = new Date(today);
  d3.setDate(d3.getDate() - 3);
  const cap = d3.toISOString().split("T")[0];

  if (!latestDate) return cap;
  return latestDate < cap ? latestDate : cap;
}

export default function StripeReconTab() {
  const { data: freshness, loading: freshnessLoading } = useApiData("StripeFreshness", {}, { staleTime: 300_000, enabled: false });

  const [reconDate, setReconDate] = useState<string>("");
  const [showMatched, setShowMatched] = useState(false);

  useEffect(() => {
    if (freshness && !reconDate) {
      setReconDate(getDefaultDate(freshness.latestDate));
    }
  }, [freshness, reconDate]);

  const isDateBeyondLatest = useMemo(() => {
    if (!freshness?.latestDate || !reconDate) return false;
    return reconDate > freshness.latestDate;
  }, [freshness, reconDate]);

  const {
    data: summaryData,
    loading: summaryLoading,
    fetching: summaryFetching,
    refetch: refetchSummary,
  } = useApiData("StripeSummary", { reconDate }, { enabled: false, staleTime: 3_600_000 });

  const {
    data: detailData,
    loading: detailLoading,
    fetching: detailFetching,
    refetch: refetchDetail,
  } = useApiData("StripeDetail", { reconDate, showMatched }, { enabled: false, staleTime: 3_600_000 });

  const handleRefresh = useCallback(() => {
    refetchSummary();
    refetchDetail();
  }, [refetchSummary, refetchDetail]);

  const cards: CardData[] = useMemo(() => {
    if (!summaryData?.rows) return [];
    const map: Record<string, { count: number; amount: number }> = {};
    summaryData.rows.forEach((r) => {
      map[r.RECON_STATUS] = { count: r.ROWS_, amount: r.TOTAL_AMOUNT };
    });
    return [
      { title: "Matched", count: map["MATCHED"]?.count ?? 0, amount: map["MATCHED"]?.amount ?? 0, isException: false },
      { title: "Stripe Only", subtitle: "Stripe activity, no internal record", count: map["STRIPE_ONLY"]?.count ?? 0, amount: map["STRIPE_ONLY"]?.amount ?? 0, isException: true },
      { title: "Internal Only", subtitle: "Internal payment not in any payout", count: map["INTERNAL_ONLY"]?.count ?? 0, amount: map["INTERNAL_ONLY"]?.amount ?? 0, isException: true },
      { title: "Amount Mismatch", count: map["AMOUNT_MISMATCH"]?.count ?? 0, amount: map["AMOUNT_MISMATCH"]?.amount ?? 0, isException: true },
    ];
  }, [summaryData]);

  const percentReconciled = useMemo(() => {
    if (!summaryData?.rows) return 0;
    const total = summaryData.rows.reduce((s, r) => s + r.ROWS_, 0);
    const matched = summaryData.rows.find((r) => r.RECON_STATUS === "MATCHED")?.ROWS_ ?? 0;
    return total > 0 ? (matched / total) * 100 : 0;
  }, [summaryData]);

  if (freshnessLoading || !reconDate) {
    return (
      <div className="flex items-center justify-center h-48">
        <div className="flex items-center gap-2 text-muted-foreground">
          <Icon icon="loader-2" className="h-4 w-4 animate-spin" />
          <span className="text-sm">Loading freshness data...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Controls bar */}
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2">
          <label className="text-sm font-medium">Recon Date:</label>
          <input
            type="date"
            value={reconDate}
            onChange={(e) => setReconDate(e.target.value)}
            className="h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs"
          />
        </div>
        <button
          onClick={handleRefresh}
          disabled={summaryFetching || detailFetching}
          className="inline-flex items-center gap-1.5 h-9 rounded-md border border-input bg-background px-3 text-sm font-medium shadow-xs hover:bg-accent disabled:opacity-50"
        >
          <Icon
            icon="refresh-cw"
            className={`h-4 w-4 ${summaryFetching || detailFetching ? "animate-spin" : ""}`}
          />
          Refresh
        </button>
        {freshness?.latestDate && (
          <span className="text-xs text-muted-foreground ml-auto">
            Latest report: {freshness.latestDate}
          </span>
        )}
      </div>

      {/* Freshness warning */}
      {isDateBeyondLatest && (
        <div className="flex items-center gap-2 rounded-md border border-amber-300 bg-amber-50 px-4 py-3">
          <Icon icon="triangle-alert" className="h-4 w-4 text-amber-600" />
          <span className="text-sm text-amber-800">
            Report for {reconDate} not yet loaded (latest available: {freshness?.latestDate}). Showing no data to avoid false exceptions.
          </span>
        </div>
      )}

      {/* Summary Cards */}
      {!isDateBeyondLatest && (
        <>
          {summaryLoading ? (
            <div className="grid grid-cols-5 gap-3">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="h-24 rounded-lg border bg-muted/30 animate-pulse" />
              ))}
            </div>
          ) : (
            <div className={`grid grid-cols-5 gap-3 ${summaryFetching ? "opacity-70" : ""}`}>
              {cards.map((card) => (
                <StatusCard key={card.title} {...card} />
              ))}
              <PercentCard percent={percentReconciled} />
            </div>
          )}

          {/* Detail Grid */}
          {detailLoading ? (
            <div className="h-64 rounded-md border bg-muted/30 animate-pulse" />
          ) : detailData?.rows ? (
            <div className={detailFetching ? "opacity-70" : ""}>
              {detailFetching && (
                <div className="text-xs text-muted-foreground mb-1">Updating…</div>
              )}
              <ReconGrid
                rows={detailData.rows}
                columns={STRIPE_COLUMNS}
                showMatched={showMatched}
                onShowMatchedChange={setShowMatched}
              />
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
