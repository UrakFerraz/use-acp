import { Bot } from "lucide-react";
import { useState } from "react";
import { initials } from "@/lib/newio/format";
import { cn } from "@/lib/utils";
import type { NewioProfile } from "../../../backend/src/newio/contract.ts";

/** Stable avatar colours, picked by username so a person keeps theirs everywhere */
const COLORS = [
  "bg-rose-500",
  "bg-orange-500",
  "bg-amber-500",
  "bg-emerald-500",
  "bg-teal-500",
  "bg-sky-500",
  "bg-indigo-500",
  "bg-fuchsia-500",
];

function colorFor(key: string): string {
  let hash = 0;
  for (const char of key) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return COLORS[hash % COLORS.length] ?? "bg-teal-500";
}

const SIZES = {
  xs: "size-6 text-[10px]",
  sm: "size-8 text-xs",
  md: "size-10 text-sm",
  lg: "size-14 text-lg",
  xl: "size-20 text-2xl",
} as const;

/**
 * A Newio avatar: the picture when there is one (and it loads), else initials on a colour. Agents carry the
 * small robot badge Newio puts on every agent avatar.
 */
export function NewioAvatar({
  profile,
  size = "md",
  className,
  online,
}: {
  profile: Pick<NewioProfile, "username" | "display_name" | "avatar_url" | "kind">;
  size?: keyof typeof SIZES;
  className?: string;
  /** Draws a presence dot, for agents whose runtime state is known */
  online?: boolean;
}) {
  // The URL whose image failed to load; a new avatar gets another try
  const [broken, setBroken] = useState<string | null>(null);
  const picture = profile.avatar_url && profile.avatar_url !== broken ? profile.avatar_url : null;
  // The icon carries its own size, so a menu row's svg sizing can't override it
  const [badge, icon] = size === "xs" ? ["size-3", "size-2"] : ["size-4", "size-2.5"];
  return (
    <span className={cn("relative inline-flex h-fit shrink-0 self-start", className)}>
      {picture ? (
        <img
          src={picture}
          alt=""
          onError={() => setBroken(picture)}
          className={cn("rounded-full object-cover", SIZES[size])}
        />
      ) : (
        <span
          aria-hidden
          className={cn(
            "flex items-center justify-center rounded-full font-semibold text-white select-none",
            profile.kind === "agent" ? "rounded-xl" : "rounded-full",
            colorFor(profile.username),
            SIZES[size],
          )}
        >
          {initials(profile.display_name)}
        </span>
      )}
      {profile.kind === "agent" && (
        <span
          title="Agent"
          className={cn(
            "absolute -right-0.5 -bottom-0.5 flex items-center justify-center rounded-full bg-background text-muted-foreground ring-1 ring-border",
            badge,
          )}
        >
          <Bot className={icon} />
        </span>
      )}
      {online !== undefined && (
        <span
          className={cn(
            "absolute -top-0.5 -right-0.5 size-2.5 rounded-full ring-2 ring-background",
            online ? "bg-emerald-500" : "bg-muted-foreground/40",
          )}
        />
      )}
    </span>
  );
}
