import { cn } from "@/lib/utils";

type StatusCardProps = {
  title: string;
  subtitle?: string;
  count: number;
  amount: number;
  isException: boolean;
};

export default function StatusCard({
  title,
  subtitle,
  count,
  amount,
  isException,
}: StatusCardProps) {
  const hasExceptions = isException && count > 0;

  return (
    <div
      className={cn(
        "flex flex-col gap-1 rounded-lg border p-4 shadow-sm",
        hasExceptions
          ? "border-red-200 bg-red-50"
          : "border-green-200 bg-green-50"
      )}
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-muted-foreground uppercase tracking-wide">
          {title}
        </span>
        <span
          className={cn(
            "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold",
            hasExceptions
              ? "bg-red-100 text-red-700"
              : "bg-green-100 text-green-700"
          )}
        >
          {count.toLocaleString()}
        </span>
      </div>
      {subtitle && (
        <span className="text-[10px] text-muted-foreground">{subtitle}</span>
      )}
      <span className="text-lg font-bold text-foreground">
        ${amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
      </span>
    </div>
  );
}
