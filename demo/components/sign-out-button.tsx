import { LogOut } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { type AuthSession, fetchAuthSession, signOut } from "@/lib/auth";

/** Who is signed in, and the way out. Nothing at all where the server has no login (dev) */
export function SignOutButton() {
  const [session, setSession] = useState<AuthSession | null>(null);

  useEffect(() => {
    let alive = true;
    void fetchAuthSession().then((s) => {
      if (alive) setSession(s);
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!session?.enabled) return null;
  return (
    <div className="flex items-center justify-between gap-2 px-2 py-1">
      <span className="truncate text-xs text-muted-foreground">
        Signed in as <span className="font-medium text-foreground">{session.user}</span>
      </span>
      <Button variant="ghost" size="sm" onClick={() => void signOut()}>
        <LogOut />
        Sign out
      </Button>
    </div>
  );
}
