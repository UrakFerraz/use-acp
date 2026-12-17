// The deployer's pure helpers (deploy/deployer/server.mjs): no I/O here, so lib.test.ts covers
// them without Docker.

/** A launchpad image tag the deployer accepts: a full commit sha, as GitHub Actions tags them. */
export function isImageTag(tag) {
  return typeof tag === "string" && /^[0-9a-f]{40}$/.test(tag);
}

/** The services whose logs can be read, and their containers. */
export const SERVICES = { next: "lp-next", strapi: "lp-strapi", db: "lp-db" };

/** `lines` for the logs endpoint: an integer from 1 to 2000, 200 when absent or invalid. */
export function logLines(raw) {
  const n = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(n) || n < 1) return 200;
  return Math.min(n, 2000);
}

/** The value of KEY in a .env text, or undefined. */
export function envValue(text, key) {
  for (const line of text.split("\n")) {
    if (line.startsWith(`${key}=`)) return line.slice(key.length + 1).trim();
  }
  return undefined;
}

/**
 * The .env text with KEY set to VALUE: the line replaced where it is, or added at the end. Every
 * other line stays as it was.
 */
export function withEnvValue(text, key, value) {
  const lines = text.split("\n");
  const i = lines.findIndex((line) => line.startsWith(`${key}=`));
  if (i >= 0) {
    lines[i] = `${key}=${value}`;
    return lines.join("\n");
  }
  const body = text.endsWith("\n") || text === "" ? text : `${text}\n`;
  return `${body}${key}=${value}\n`;
}

/** The tag of an image reference such as ghcr.io/owner/launchpad-next:<tag>. */
export function tagOf(image) {
  if (typeof image !== "string") return undefined;
  const at = image.lastIndexOf(":");
  const slash = image.lastIndexOf("/");
  return at > slash ? image.slice(at + 1) : undefined;
}

/**
 * Backups are pairs of files, `<kind>-<stamp>-db.dump` and `<kind>-<stamp>-uploads.tgz`. Given
 * the file names in the backups folder, the names to delete so that only the newest `keep` of
 * KIND remain. Other kinds (and the import.sh backups, which have no kind) are never touched.
 */
export function backupsToPrune(names, kind, keep) {
  const re = new RegExp(`^${kind}-(\\d{8}T\\d{6}Z)-(db\\.dump|uploads\\.tgz)$`);
  const stamps = [...new Set(names.map((n) => re.exec(n)?.[1]).filter(Boolean))].sort();
  const old = new Set(stamps.slice(0, Math.max(0, stamps.length - keep)));
  return names.filter((n) => {
    const m = re.exec(n);
    return m !== null && old.has(m[1]);
  });
}

/** A UTC stamp for file names: 20261217T031500Z. */
export function stamp(date = new Date()) {
  return date.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}

/**
 * Milliseconds from NOW until the next HOUR:MINUTE in the container's local time (TZ), at least
 * one minute away, for the nightly backup.
 */
export function msUntilNext(now, hour, minute) {
  const next = new Date(now);
  next.setHours(hour, minute, 0, 0);
  if (next.getTime() - now.getTime() < 60_000) next.setDate(next.getDate() + 1);
  return next.getTime() - now.getTime();
}

/** What a smoke test checks: each path, on which service, and the statuses that count as up. */
export const SMOKE_CHECKS = [
  { service: "strapi", path: "/_health", ok: [204] },
  { service: "strapi", path: "/admin", ok: [200] },
  { service: "next", path: "/en", ok: [200] },
  { service: "next", path: "/fr", ok: [200] },
  { service: "next", path: "/en/blog", ok: [200] },
  { service: "next", path: "/en/products", ok: [200] },
  { service: "next", path: "/design-system", ok: [200] },
];

/** The checks that failed, from [{service, path, status}] results; [] means the smoke passed. */
export function smokeFailures(results) {
  return results.filter((r) => {
    const check = SMOKE_CHECKS.find((c) => c.service === r.service && c.path === r.path);
    return !check || !check.ok.includes(r.status);
  });
}

/** Entries whose tag was running and healthy afterwards. A baseline is the tag found running
 * when the deployer first started, so that the first deploy can be undone too. */
const RUNNING_ACTIONS = new Set(["deploy", "rollback", "baseline"]);

/**
 * The tag a rollback returns to: the newest entry in HISTORY (newest last) that left a tag running
 * and healthy, and whose tag is not CURRENT. Undefined when there is none.
 */
export function rollbackTarget(history, current) {
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (h.result === "ok" && RUNNING_ACTIONS.has(h.action) && h.tag !== current) {
      return h.tag;
    }
  }
  return undefined;
}

/** The history with ENTRY appended, keeping the newest `max`. */
export function appendHistory(history, entry, max = 100) {
  return [...history, entry].slice(-max);
}
