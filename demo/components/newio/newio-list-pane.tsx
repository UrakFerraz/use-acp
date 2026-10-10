import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The list beside the rail: the conversations, or the agents you own. A column of its own on a
 * wide screen. A narrow one has no room for a column, so there the list lies over the main pane
 * while it is open, narrower, and a tap on what still shows of the main pane closes it.
 */
export function NewioListPane({
  open,
  onClose,
  className,
  children,
}: {
  /** Only a narrow screen closes the list: a wide one shows it whatever this says */
  open: boolean;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <>
      <aside
        className={cn(
          "w-80 shrink-0 border-r bg-newio-pane",
          "max-md:absolute max-md:inset-y-0 max-md:left-0 max-md:z-20 max-md:w-64 max-md:max-w-[calc(100%-2.5rem)] max-md:shadow-xl",
          !open && "max-md:hidden",
          className,
        )}
      >
        {children}
      </aside>
      {open && (
        <button
          type="button"
          aria-label="Dismiss the list"
          onClick={onClose}
          className="absolute inset-0 z-10 bg-black/40 md:hidden"
        />
      )}
    </>
  );
}
