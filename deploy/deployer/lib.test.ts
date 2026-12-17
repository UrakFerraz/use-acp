import { describe, expect, it } from "vitest";
import {
  appendHistory,
  backupsToPrune,
  envValue,
  isImageTag,
  logLines,
  msUntilNext,
  rollbackTarget,
  smokeFailures,
  SMOKE_CHECKS,
  stamp,
  tagOf,
  withEnvValue,
} from "./lib.mjs";

const SHA_A = "8e706e5ff01fc03fcbcd2348c6d8fccd8f91dd92";
const SHA_B = "1111111111111111111111111111111111111111";
const SHA_C = "2222222222222222222222222222222222222222";

describe("isImageTag", () => {
  it("takes only a full lowercase commit sha", () => {
    expect(isImageTag(SHA_A)).toBe(true);
    expect(isImageTag("production")).toBe(false);
    expect(isImageTag("8e706e5")).toBe(false);
    expect(isImageTag(SHA_A.toUpperCase())).toBe(false);
    expect(isImageTag(`${SHA_A};rm -rf /`)).toBe(false);
    expect(isImageTag(undefined)).toBe(false);
  });
});

describe("logLines", () => {
  it("defaults to 200 and caps at 2000", () => {
    expect(logLines(undefined)).toBe(200);
    expect(logLines("abc")).toBe(200);
    expect(logLines("0")).toBe(200);
    expect(logLines("50")).toBe(50);
    expect(logLines("99999")).toBe(2000);
  });
});

describe(".env values", () => {
  const env = `LP_TAG=${SHA_A}\nLP_DB_PASSWORD=secret\nAPP_KEYS=a,b\n`;

  it("reads a key", () => {
    expect(envValue(env, "LP_TAG")).toBe(SHA_A);
    expect(envValue(env, "MISSING")).toBeUndefined();
  });

  it("replaces a key in place and leaves the other lines", () => {
    const next = withEnvValue(env, "LP_TAG", SHA_B);
    expect(next).toBe(`LP_TAG=${SHA_B}\nLP_DB_PASSWORD=secret\nAPP_KEYS=a,b\n`);
  });

  it("adds a missing key at the end", () => {
    expect(withEnvValue("A=1", "LP_TAG", SHA_B)).toBe(`A=1\nLP_TAG=${SHA_B}\n`);
    expect(withEnvValue("A=1\n", "LP_TAG", SHA_B)).toBe(`A=1\nLP_TAG=${SHA_B}\n`);
  });
});

describe("tagOf", () => {
  it("reads the tag of an image reference", () => {
    expect(tagOf(`ghcr.io/urakferraz/launchpad-next:${SHA_A}`)).toBe(SHA_A);
    expect(tagOf("localhost:5000/launchpad-next")).toBeUndefined();
    expect(tagOf(undefined)).toBeUndefined();
  });
});

describe("backupsToPrune", () => {
  const names = [
    "nightly-20261210T063000Z-db.dump",
    "nightly-20261210T063000Z-uploads.tgz",
    "nightly-20261211T063000Z-db.dump",
    "nightly-20261211T063000Z-uploads.tgz",
    "nightly-20261212T063000Z-db.dump",
    "nightly-20261212T063000Z-uploads.tgz",
    "deploy-20261209T120000Z-db.dump",
    "20261217T000415Z-db.dump",
  ];

  it("keeps the newest of one kind and never touches the others", () => {
    expect(backupsToPrune(names, "nightly", 2)).toEqual([
      "nightly-20261210T063000Z-db.dump",
      "nightly-20261210T063000Z-uploads.tgz",
    ]);
  });

  it("deletes nothing when there are no more than `keep`", () => {
    expect(backupsToPrune(names, "nightly", 7)).toEqual([]);
    expect(backupsToPrune(names, "deploy", 1)).toEqual([]);
  });
});

describe("stamp", () => {
  it("is a UTC stamp safe for file names", () => {
    expect(stamp(new Date("2026-12-17T03:15:42.123Z"))).toBe("20261217T031542Z");
  });
});

describe("msUntilNext", () => {
  it("waits until today's time, or tomorrow's when it has passed", () => {
    const now = new Date(2026, 11, 17, 1, 0, 0);
    expect(msUntilNext(now, 3, 30)).toBe(2.5 * 3600_000);
    const later = new Date(2026, 11, 17, 4, 0, 0);
    expect(msUntilNext(later, 3, 30)).toBe(23.5 * 3600_000);
  });

  it("never fires again within the same minute", () => {
    const now = new Date(2026, 11, 17, 3, 30, 0);
    expect(msUntilNext(now, 3, 30)).toBe(24 * 3600_000);
  });
});

describe("smokeFailures", () => {
  const allOk = SMOKE_CHECKS.map((c) => ({ service: c.service, path: c.path, status: c.ok[0] }));

  it("passes when every check got an expected status", () => {
    expect(smokeFailures(allOk)).toEqual([]);
  });

  it("names the checks that did not", () => {
    const results = allOk.map((r) => (r.path === "/fr" ? { ...r, status: 500 } : r));
    expect(smokeFailures(results)).toEqual([{ service: "next", path: "/fr", status: 500 }]);
  });

  it("fails a check that could not connect", () => {
    const results = allOk.map((r) => (r.path === "/_health" ? { ...r, status: 0 } : r));
    expect(smokeFailures(results)).toHaveLength(1);
  });
});

describe("rollbackTarget", () => {
  it("returns to the newest healthy tag that is not running", () => {
    const history = [
      { action: "baseline", tag: SHA_A, result: "ok" },
      { action: "deploy", tag: SHA_B, result: "ok" },
      { action: "deploy", tag: SHA_C, result: "ok" },
    ];
    expect(rollbackTarget(history, SHA_C)).toBe(SHA_B);
  });

  it("skips failed deploys and lets the first deploy return to the baseline", () => {
    const history = [
      { action: "baseline", tag: SHA_A, result: "ok" },
      { action: "deploy", tag: SHA_C, result: "rolled-back" },
      { action: "deploy", tag: SHA_B, result: "ok" },
    ];
    expect(rollbackTarget(history, SHA_B)).toBe(SHA_A);
  });

  it("has no target without another healthy tag", () => {
    expect(rollbackTarget([], SHA_A)).toBeUndefined();
    expect(rollbackTarget([{ action: "baseline", tag: SHA_A, result: "ok" }], SHA_A)).toBeUndefined();
  });
});

describe("appendHistory", () => {
  it("keeps the newest entries", () => {
    const h = [1, 2, 3].map((n) => ({ n }));
    expect(appendHistory(h, { n: 4 }, 3)).toEqual([{ n: 2 }, { n: 3 }, { n: 4 }]);
  });
});
