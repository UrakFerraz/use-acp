import { describe, expect, it } from "vitest";
import { kanbanHash, parseKanbanHash } from "./route.js";

describe("kanban routes", () => {
  it("parses the board and a card", () => {
    expect(parseKanbanHash("#/kanban")).toEqual({ page: "board", cardId: null });
    expect(parseKanbanHash("#/kanban/")).toEqual({ page: "board", cardId: null });
    expect(parseKanbanHash("#/kanban/abc-1")).toEqual({ page: "board", cardId: "abc-1" });
  });

  it("is null for anything that isn't a kanban hash", () => {
    for (const hash of ["", "#/factory", "#/kanbanx", "#/newio"]) {
      expect(parseKanbanHash(hash)).toBeNull();
    }
  });

  it("round-trips", () => {
    for (const hash of ["#/kanban", "#/kanban/abc-1"]) {
      const route = parseKanbanHash(hash);
      expect(route && kanbanHash(route)).toBe(hash);
    }
  });
});
