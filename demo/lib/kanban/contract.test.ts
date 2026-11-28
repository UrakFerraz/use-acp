import { describe, expect, it } from "vitest";
import { KANBAN_ADW_IDS } from "../../../backend/src/kanban/contract.ts";
import { ADWS } from "../../software-factory-acp/adw-catalog.ts";

describe("kanban contract", () => {
  it("lists exactly the factory's ADWs", () => {
    expect([...KANBAN_ADW_IDS].sort()).toEqual(ADWS.map((adw) => adw.id).sort());
  });
});
