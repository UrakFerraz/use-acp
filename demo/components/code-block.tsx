import type React from "react";
import { cn } from "@/lib/utils";

const tones = {
  default: "border-border/60 bg-muted/50 text-foreground",
  removed: "border-destructive/20 bg-destructive/5 text-destructive",
  added: "border-success/20 bg-success/5 text-success",
};

const titleTones = {
  default: "text-muted-foreground",
  removed: "text-destructive",
  added: "text-success",
};

export function CodeBlock({
  children,
  tone = "default",
  title,
  className,
}: {
  children: React.ReactNode;
  tone?: keyof typeof tones;
  title?: string;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      {title && <div className={cn("mb-1 text-xs font-medium", titleTones[tone])}>{title}</div>}
      <pre
        className={cn(
          "max-h-80 overflow-auto rounded-md border p-2 font-mono text-xs whitespace-pre-wrap break-words",
          tones[tone],
        )}
      >
        {children}
      </pre>
    </div>
  );
}
