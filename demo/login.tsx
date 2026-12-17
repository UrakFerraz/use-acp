import { CircleAlert, LogIn } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrandLogo } from "@/components/brand-logo";
import { ModeToggle } from "@/components/mode-toggle";
import { ThemeProvider } from "@/components/theme-provider";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import {
  APP_HOME,
  fetchAuthSession,
  loginIsOff,
  nextAfterLogin,
  signIn,
  signInMessage,
} from "@/lib/auth";
import "./global.css";

function LoginPage() {
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [off, setOff] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const next = nextAfterLogin(window.location.search, window.location.hash);

  // Signed in already (a second tab, the back button), or a server with no login (a developer's
  // machine): straight on to the app
  useEffect(() => {
    void fetchAuthSession().then((session) => {
      if (session.user) window.location.replace(next);
    });
    void loginIsOff().then((isOff) => {
      if (isOff) window.location.replace(next);
    });
  }, [next]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    const result = await signIn(user.trim(), password);
    if (result.ok) {
      window.location.replace(next);
      return;
    }
    setBusy(false);
    setError(signInMessage(result));
    setOff(result.reason === "off");
    setPassword("");
    passwordRef.current?.focus();
  };

  return (
    <main className="relative flex min-h-dvh items-center justify-center bg-muted/40 p-4">
      <div className="absolute top-4 right-4">
        <ModeToggle />
      </div>
      <Card className="w-full max-w-sm">
        <CardHeader className="items-center text-center">
          <div className="mx-auto mb-2 flex size-12 items-center justify-center rounded-lg bg-secondary">
            <BrandLogo className="w-8" />
          </div>
          <CardTitle className="text-xl">Agents OS</CardTitle>
          <CardDescription>Sign in to continue</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="space-y-4" onSubmit={submit} noValidate>
            {error && (
              <Alert variant="destructive" role="alert">
                <CircleAlert />
                <AlertDescription>
                  {error}{" "}
                  {off && (
                    <a className="font-medium underline underline-offset-4" href={APP_HOME}>
                      Open the app
                    </a>
                  )}
                </AlertDescription>
              </Alert>
            )}
            <div className="space-y-2">
              <Label htmlFor="user">User name</Label>
              <Input
                id="user"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                required
                value={user}
                onChange={(e) => setUser(e.target.value)}
                disabled={busy}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Password</Label>
              <Input
                ref={passwordRef}
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                disabled={busy}
              />
            </div>
            <Button type="submit" className="w-full" disabled={busy || !user.trim() || !password}>
              {busy ? <Spinner /> : <LogIn />}
              {busy ? "Signing in…" : "Sign in"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </main>
  );
}

const container = document.getElementById("login");
if (container) {
  createRoot(container).render(
    <ThemeProvider defaultTheme="system" storageKey="use-acp-demo-theme">
      <LoginPage />
    </ThemeProvider>,
  );
}
