import { cn } from "@/lib/utils";

type PercentCardProps = {
  percent: number;
};

export default function PercentCard({ percent }: PercentCardProps) {
  const isFullyReconciled = percent >= 100;

  return (
    <div
      className={cn(
        "flex flex-col gap-1 rounded-lg border p-4 shadow-sm",
        isFullyReconciled
          ? "border-green-200 bg-green-50"
          : "border-amber-200 bg-amber-50"
      )}
    >
      <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
        % Reconciled
      </span>
      <span
        className={cn(
          "text-2xl font-bold",
          isFullyReconciled ? "text-green-700" : "text-amber-700"
        )}
      >
        {percent.toFixed(2)}%
      </span>
    </div>
  );
}
