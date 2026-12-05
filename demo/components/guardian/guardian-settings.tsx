import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { bytesToGb, gbToBytes } from "@/lib/guardian/view-model";
import type { GuardianSettings as Settings } from "../../../backend/src/guardian/contract.ts";

interface Form {
  enabled: boolean;
  memoryGb: string;
  minAgeMin: string;
  autoKill: boolean;
}

const toForm = (settings: Settings): Form => ({
  enabled: settings.enabled,
  memoryGb: String(bytesToGb(settings.memoryLimitBytes)),
  minAgeMin: String(Math.round((settings.minAgeMs / 60_000) * 10) / 10),
  autoKill: settings.autoKill,
});

/** The form's change from `settings`, or a message saying what's wrong with it */
function patchOf(form: Form, settings: Settings): Partial<Settings> | string {
  const gb = Number(form.memoryGb);
  const minutes = Number(form.minAgeMin);
  if (form.memoryGb.trim() === "" || !Number.isFinite(gb) || gb < 0) {
    return "The memory limit is a number of GB, 0 or more";
  }
  if (form.minAgeMin.trim() === "" || !Number.isFinite(minutes) || minutes < 0) {
    return "The minimum age is a number of minutes, 0 or more";
  }
  const next: Settings = {
    enabled: form.enabled,
    memoryLimitBytes: gbToBytes(gb),
    minAgeMs: Math.round(minutes * 60_000),
    autoKill: form.autoKill,
  };
  const patch: Partial<Settings> = {};
  for (const key of Object.keys(next) as Array<keyof Settings>) {
    // A limit shown rounded to a tenth of a GB is unchanged unless the user changed the number
    if (key === "memoryLimitBytes" && bytesToGb(settings.memoryLimitBytes) === gb) continue;
    if (next[key] !== settings[key]) Object.assign(patch, { [key]: next[key] });
  }
  return patch;
}

export function GuardianSettingsCard({
  settings,
  saved,
  onSave,
}: {
  settings: Settings;
  /** False while the hubs still run what they started with */
  saved: boolean;
  onSave: (patch: Partial<Settings>) => Promise<void>;
}) {
  const [form, setForm] = useState(() => toForm(settings));
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  // Follow what the hubs report, unless the user is in the middle of a change
  useEffect(() => {
    if (!dirty) setForm(toForm(settings));
  }, [settings, dirty]);

  const change = (next: Partial<Form>) => {
    setForm((current) => ({ ...current, ...next }));
    setDirty(true);
  };
  const patch = patchOf(form, settings);
  const invalid = typeof patch === "string" ? patch : null;
  const empty = typeof patch !== "string" && Object.keys(patch).length === 0;

  const save = async () => {
    if (typeof patch === "string" || empty) return;
    setSaving(true);
    try {
      await onSave(patch);
      setDirty(false);
      toast.success("Guardian settings saved and sent to every hub");
    } catch (error) {
      toast.error(`Could not save the settings: ${(error as Error).message}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="gap-4">
      <CardHeader>
        <CardTitle className="text-sm">Settings</CardTitle>
        <CardDescription className="text-xs">
          {saved
            ? "The same for every hub. A hub that restarts gets them back on the next look."
            : "Not saved yet: each hub runs with what it started with (GUARDIAN_* in its environment)."}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-0.5">
            <Label htmlFor="guardian-enabled">Watch processes</Label>
            <p className="text-xs text-muted-foreground">
              Off: no scans at all, and nothing is reported.
            </p>
          </div>
          <Switch
            id="guardian-enabled"
            checked={form.enabled}
            onCheckedChange={(enabled) => change({ enabled })}
          />
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="guardian-memory">Memory limit (GB)</Label>
            <Input
              id="guardian-memory"
              type="number"
              inputMode="decimal"
              min={0}
              step={0.5}
              value={form.memoryGb}
              onChange={(event) => change({ memoryGb: event.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="guardian-age">Measure after (min)</Label>
            <Input
              id="guardian-age"
              type="number"
              inputMode="decimal"
              min={0}
              step={1}
              value={form.minAgeMin}
              onChange={(event) => change({ minAgeMin: event.target.value })}
            />
          </div>
        </div>
        <p className="-mt-2 text-xs text-muted-foreground">
          Idle and over the limit is stuck; over twice the limit is flagged even when busy. Younger
          processes aren't measured, so builds and test runs get to finish.
        </p>

        <div className="flex items-start justify-between gap-4">
          <div className="space-y-0.5">
            <Label htmlFor="guardian-autokill">End stuck processes automatically</Label>
            <p className="text-xs text-muted-foreground">
              Only idle processes that are stuck or orphaned. Never one still using CPU, and never
              one flagged only because the group is large.
            </p>
          </div>
          <Switch
            id="guardian-autokill"
            checked={form.autoKill}
            onCheckedChange={(autoKill) => change({ autoKill })}
          />
        </div>

        <div className="flex items-center justify-end gap-2">
          {invalid && <span className="mr-auto text-xs text-destructive">{invalid}</span>}
          {dirty && (
            <Button
              variant="ghost"
              size="sm"
              disabled={saving}
              onClick={() => {
                setForm(toForm(settings));
                setDirty(false);
              }}
            >
              Reset
            </Button>
          )}
          <Button size="sm" disabled={saving || invalid !== null || empty} onClick={save}>
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
