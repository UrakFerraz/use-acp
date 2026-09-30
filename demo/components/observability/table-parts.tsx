import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The observability tables' shared header and cell styles, so each table states its columns and
 * not the same class strings a dozen times. `dense` is the sheet's tighter variant.
 */

export function DataTable({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className={cn("w-full text-left text-xs", className)}>{children}</table>
    </div>
  );
}

export function HeadRow({ children }: { children: ReactNode }) {
  return <tr className="border-b bg-muted/30 text-muted-foreground">{children}</tr>;
}

export function Th({
  children,
  numeric,
  dense,
  className,
}: {
  children?: ReactNode;
  numeric?: boolean;
  dense?: boolean;
  className?: string;
}) {
  return (
    <th
      scope="col"
      className={cn(
        "font-medium whitespace-nowrap",
        dense ? "px-2 py-1.5" : "px-3 py-2.5",
        numeric && "text-right",
        className,
      )}
    >
      {children}
    </th>
  );
}

export function Td({
  children,
  numeric,
  dense,
  strong,
  muted,
  className,
  colSpan,
}: {
  children?: ReactNode;
  numeric?: boolean;
  dense?: boolean;
  strong?: boolean;
  muted?: boolean;
  className?: string;
  colSpan?: number;
}) {
  return (
    <td
      colSpan={colSpan}
      className={cn(
        dense ? "px-2 py-1.5" : "px-3 py-2.5",
        numeric && "text-right tabular-nums",
        strong && "font-semibold",
        muted && "text-muted-foreground",
        className,
      )}
    >
      {children}
    </td>
  );
}

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-8 text-center text-muted-foreground">
        {children}
      </td>
    </tr>
  );
}

/** A small colored dot beside a label: the mark carries identity, the text stays in ink. */
export function Swatch({ color, className }: { color: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block size-2 shrink-0 rounded-full", className)}
      style={{ backgroundColor: color }}
    />
  );
}
