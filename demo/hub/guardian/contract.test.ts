import { describe, expect, expectTypeOf, test } from "vitest";
import * as contract from "../../../backend/src/guardian/contract.ts";
import type { GuardedConnection, InterruptResult } from "../hub-core.ts";
import { DEFAULT_SETTINGS, GUARD_ORIGINS, type GuardianSettings } from "./classify.ts";
import type { GuardianEvent, GuardianReport, KillResult, ProcessView } from "./guardian.ts";

/**
 * The backend can't import the hub, so backend/src/guardian/contract.ts spells out what a hub's
 * /guardian answers. These fail (the type ones under `pnpm typecheck`) when the two drift apart.
 */
describe("the backend's guardian contract", () => {
  test("has the hub's types, exactly", () => {
    expectTypeOf<GuardianReport>().toEqualTypeOf<contract.HubGuardianReport>();
    expectTypeOf<ProcessView>().toEqualTypeOf<contract.GuardianProcess>();
    expectTypeOf<GuardianEvent>().toEqualTypeOf<contract.GuardianEvent>();
    expectTypeOf<GuardedConnection>().toEqualTypeOf<contract.GuardianConnection>();
    expectTypeOf<GuardianSettings>().toEqualTypeOf<contract.GuardianSettings>();
    expectTypeOf<KillResult>().toEqualTypeOf<contract.GuardianKillResult>();
    expectTypeOf<InterruptResult>().toEqualTypeOf<contract.GuardianInterruptResult>();
  });

  test("and the hub's defaults and origins", () => {
    expect(contract.DEFAULT_GUARDIAN_SETTINGS).toEqual(DEFAULT_SETTINGS);
    expect(contract.GUARD_ORIGINS).toEqual(GUARD_ORIGINS);
  });

  test("its settings check accepts what the hub accepts", () => {
    const patch = { enabled: false, memoryLimitBytes: 1024, minAgeMs: 0, autoKill: true };
    expect(contract.settingsPatchSchema.parse(patch)).toEqual(patch);
    expect(() => contract.settingsPatchSchema.parse({ memoryLimit: 1 })).toThrow();
  });
});
