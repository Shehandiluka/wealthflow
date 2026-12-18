import { CalendarDays } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * A date box that looks the same everywhere. On iPhone the native date input
 * has its own width and centred text and stuck out of forms, so the native
 * picker sits invisibly on top of a normal-looking box instead.
 */
export function DateField({ value, onChange, className, max }: { value: string; onChange: (v: string) => void; className?: string; max?: string }) {
  const label = value
    ? new Date(value + "T00:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" })
    : "Pick a date";
  return (
    <div className={cn("relative h-10 w-full rounded-md border border-input bg-secondary px-3 flex items-center gap-2 text-sm", className)}>
      <CalendarDays className="h-4 w-4 text-muted-foreground shrink-0" />
      <span className="truncate">{label}</span>
      <input
        type="date"
        value={value}
        max={max}
        onChange={(e) => e.target.value && onChange(e.target.value)}
        aria-label="Date"
        className="absolute inset-0 h-full w-full opacity-0 cursor-pointer"
      />
    </div>
  );
}
