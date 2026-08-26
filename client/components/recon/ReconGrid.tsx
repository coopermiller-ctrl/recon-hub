import React, { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { cn } from "@/lib/utils";
import { Icon } from "@/components/ui/icon";

type Column = {
  key: string;
  label: string;
  format?: "money" | "status" | "text";
};

type ReconGridProps = {
  rows: Record<string, unknown>[];
  columns: Column[];
  statusKey?: string;
  showMatched: boolean;
  onShowMatchedChange: (val: boolean) => void;
};

const PAGE_SIZE = 20;

function formatMoney(val: unknown): string {
  if (val === null || val === undefined) return "—";
  const num = typeof val === "number" ? val : parseFloat(String(val));
  if (isNaN(num)) return "—";
  return "$" + num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function StatusBadge({ status }: { status: string }) {
  const isMatched = status === "MATCHED";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold",
        isMatched ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700"
      )}
    >
      {status}
    </span>
  );
}

export default function ReconGrid({
  rows,
  columns,
  statusKey = "RECON_STATUS",
  showMatched,
  onShowMatchedChange,
}: ReconGridProps) {
  const [statusFilter, setStatusFilter] = useState<string>("ALL");
  const [search, setSearch] = useState("");
  const [localSearch, setLocalSearch] = useState("");
  const [page, setPage] = useState(0);
  const timerRef = useRef<ReturnType<typeof setTimeout>>();

  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setLocalSearch(e.target.value);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setSearch(e.target.value), 300);
  }, []);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const statuses = useMemo(() => {
    const set = new Set<string>();
    rows.forEach((r) => {
      const s = r[statusKey];
      if (typeof s === "string") set.add(s);
    });
    return Array.from(set).sort();
  }, [rows, statusKey]);

  const filteredRows = useMemo(() => {
    let result = rows;

    if (statusFilter !== "ALL") {
      result = result.filter((r) => r[statusKey] === statusFilter);
    }

    if (search.trim()) {
      const q = search.toLowerCase();
      result = result.filter((r) =>
        Object.values(r).some(
          (v) => v !== null && v !== undefined && String(v).toLowerCase().includes(q)
        )
      );
    }

    return result;
  }, [rows, statusFilter, search, statusKey]);

  const totalPages = Math.ceil(filteredRows.length / PAGE_SIZE);
  const pageData = useMemo(
    () => filteredRows.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE),
    [filteredRows, page]
  );

  useEffect(() => {
    setPage(0);
  }, [filteredRows.length]);

  const handleExport = useCallback(() => {
    if (filteredRows.length === 0) return;
    const headers = columns.map((c) => c.label).join(",");
    const csvRows = filteredRows.map((row) =>
      columns
        .map((col) => {
          const val = row[col.key];
          if (val === null || val === undefined) return "";
          const str = String(val);
          return str.includes(",") || str.includes('"')
            ? `"${str.replace(/"/g, '""')}"`
            : str;
        })
        .join(",")
    );
    const csv = [headers, ...csvRows].join("\n");
    const blob = new Blob([csv], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `recon_export_${new Date().toISOString().split("T")[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [filteredRows, columns]);

  return (
    <div className="flex flex-col gap-3">
      {/* Toolbar */}
      <div className="flex items-center gap-3 flex-wrap">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={showMatched}
            onChange={(e) => onShowMatchedChange(e.target.checked)}
            className="rounded border-input"
          />
          Show matched rows
        </label>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="h-9 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs"
        >
          <option value="ALL">All Statuses</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <input
          type="text"
          value={localSearch}
          onChange={handleSearchChange}
          placeholder="Search IDs..."
          className="h-9 w-56 rounded-md border border-input bg-transparent px-3 py-1 text-sm shadow-xs placeholder:text-muted-foreground"
        />

        <button
          onClick={handleExport}
          className="ml-auto inline-flex items-center gap-1.5 h-9 rounded-md border border-input bg-background px-3 text-sm font-medium shadow-xs hover:bg-accent"
        >
          <Icon icon="download" className="h-4 w-4" />
          Export CSV
        </button>
      </div>

      {/* Table */}
      <div className="relative w-full overflow-x-auto rounded-md border">
        <table className="w-full caption-bottom text-sm">
          <thead className="bg-muted/50">
            <tr className="border-b">
              {columns.map((col) => (
                <th
                  key={col.key}
                  className="h-10 px-3 text-left align-middle font-medium text-muted-foreground whitespace-nowrap"
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {pageData.length === 0 ? (
              <tr>
                <td
                  colSpan={columns.length}
                  className="h-24 text-center text-muted-foreground"
                >
                  {!showMatched && rows.length === 0
                    ? "No exceptions — all rows matched!"
                    : "No rows to display"}
                </td>
              </tr>
            ) : (
              pageData.map((row, i) => (
                <tr
                  key={i}
                  className="border-b hover:bg-muted/30 transition-colors"
                >
                  {columns.map((col) => (
                    <td key={col.key} className="px-3 py-2 align-middle whitespace-nowrap">
                      {col.format === "money" ? (
                        <span className="font-mono text-xs">
                          {formatMoney(row[col.key])}
                        </span>
                      ) : col.format === "status" ? (
                        <StatusBadge status={String(row[col.key] ?? "")} />
                      ) : (
                        <span className="text-xs">
                          {row[col.key] !== null && row[col.key] !== undefined
                            ? String(row[col.key])
                            : "—"}
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        <span>
          {filteredRows.length.toLocaleString()} row{filteredRows.length !== 1 ? "s" : ""}{" "}
          {!showMatched && "(exceptions only)"}
        </span>
        {totalPages > 1 && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => setPage((p) => Math.max(0, p - 1))}
              disabled={page === 0}
              className="inline-flex items-center gap-1 h-8 rounded-md border px-2 text-xs disabled:opacity-50"
            >
              Previous
            </button>
            <span className="text-xs">
              Page {page + 1} of {totalPages}
            </span>
            <button
              onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
              disabled={page >= totalPages - 1}
              className="inline-flex items-center gap-1 h-8 rounded-md border px-2 text-xs disabled:opacity-50"
            >
              Next
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
