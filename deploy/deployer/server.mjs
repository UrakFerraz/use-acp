// The deployer (aos-deployer): the only process that runs Docker commands for the launchpad.
// A closed set of commands over the compose project `launchpad`, on the internal network aos-lp,
// behind a Bearer token. aos-app calls it (deploy/lp.sh) and never gets the Docker socket.
//
//   GET  /health                 no token; for the healthcheck
//   GET  /status                 running tag per container, the .env tag, the job in progress
//   GET  /history                past deploys, rollbacks and backups (newest last)
//   GET  /jobs/:id               a job's state and log
//   GET  /images/:tag            whether both images of a commit are in GHCR yet (nothing pulled)
//   POST /deploy   {tag, drill}  wait for the image, back up, start it, smoke test; roll back if
//                                the smoke fails. drill: true fails the smoke on purpose
//   POST /rollback {tag?}        start an earlier healthy tag (the newest one by default)
//   POST /backup                 Postgres dump + uploads, checked readable
//   GET  /logs?service=&lines=   docker logs of lp-next, lp-strapi or lp-db
//   GET  /export                 a Strapi export of production (tar.gz), for the dev on the VPS
//
// One job at a time. Backups go to the launchpad folder's backups/ (nightly ones at 03:30, 7 kept).
import { spawn } from "node:child_process";
import { randomUUID, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import * as lib from "./lib.mjs";

const TOKEN = process.env.DEPLOYER_TOKEN ?? "";
const LP_DIR = process.env.LP_DIR ?? "/opt/aos/deploy/launchpad";
const STATE_DIR = process.env.STATE_DIR ?? "/state";
const GHCR_USER = process.env.GHCR_USER ?? "urakferraz";
const PORT = 8080;
const ENV_FILE = path.join(LP_DIR, ".env");
const BACKUPS = path.join(LP_DIR, "backups");
const HISTORY_FILE = path.join(STATE_DIR, "history.json");
const IMAGE_WAIT_MS = 25 * 60_000;
const SMOKE_WAIT_MS = 3 * 60_000;
const KEEP = { nightly: 7, deploy: 10, manual: 10 };
const PORTS = { next: 3000, strapi: 1337 };

if (TOKEN.length < 32) {
  console.error("[deployer] DEPLOYER_TOKEN is missing or shorter than 32 characters");
  process.exit(1);
}

const log = (...args) => console.log(new Date().toISOString(), "[deployer]", ...args);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// --- processes -------------------------------------------------------------------------------

/** Runs a command (no shell). stdout goes to `out` (a file path) when given, else is captured. */
function run(cmd, args, { input, out, env, timeoutMs = 10 * 60_000 } = {}) {
  return new Promise((resolve) => {
    const outFd = out ? fs.openSync(out, "w", 0o600) : undefined;
    const child = spawn(cmd, args, {
      env: { ...process.env, ...env },
      stdio: [input ? "pipe" : "ignore", outFd ?? "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const cap = (s, d) => (s.length > 1_000_000 ? s : s + d);
    child.stdout?.on("data", (d) => {
      stdout = cap(stdout, d);
    });
    child.stderr.on("data", (d) => {
      stderr = cap(stderr, d);
    });
    if (input) fs.createReadStream(input).pipe(child.stdin);
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      if (outFd !== undefined) fs.closeSync(outFd);
      resolve({ code: code ?? -1, stdout, stderr });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: String(err) });
    });
  });
}

/** docker compose on the launchpad project, with LP_TAG set to `tag` (it wins over the .env). */
function compose(args, tag) {
  return run(
    "docker",
    ["compose", "--project-directory", LP_DIR, "-f", path.join(LP_DIR, "compose.yml"), "--env-file", ENV_FILE, ...args],
    { env: { LP_TAG: tag } },
  );
}

/** The tag each launchpad container runs: {next, strapi}, undefined where it is absent. */
async function runningTags() {
  const tags = {};
  for (const svc of ["next", "strapi"]) {
    const r = await run("docker", ["inspect", "--format", "{{.Config.Image}}", lib.SERVICES[svc]]);
    tags[svc] = r.code === 0 ? lib.tagOf(r.stdout.trim()) : undefined;
  }
  return tags;
}

async function runningTag() {
  const t = await runningTags();
  return t.next === t.strapi ? t.next : undefined;
}

// --- state -----------------------------------------------------------------------------------

function readHistory() {
  try {
    return JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
  } catch {
    return [];
  }
}

function record(entry) {
  const history = lib.appendHistory(readHistory(), { at: new Date().toISOString(), ...entry });
  fs.writeFileSync(HISTORY_FILE, `${JSON.stringify(history, null, 2)}\n`);
}

/** Writes LP_TAG into the .env in place (same file, same mode), so a manual compose runs it too. */
function setEnvTag(tag) {
  const text = fs.readFileSync(ENV_FILE, "utf8");
  if (lib.envValue(text, "LP_TAG") !== tag) fs.writeFileSync(ENV_FILE, lib.withEnvValue(text, "LP_TAG", tag));
}

// --- jobs ------------------------------------------------------------------------------------

const jobs = new Map();
let current;

/** Starts `work` as the only job; undefined when another one is running. */
function startJob(action, params, work) {
  if (current) return undefined;
  const job = { id: randomUUID(), action, ...params, state: "running", log: [], startedAt: new Date().toISOString() };
  const say = (line) => {
    job.log.push(`${new Date().toISOString()} ${line}`);
    log(`[${action}] ${line}`);
  };
  current = job;
  jobs.set(job.id, job);
  for (const id of [...jobs.keys()].slice(0, Math.max(0, jobs.size - 20))) jobs.delete(id);
  work(say)
    .then((state) => {
      job.state = state;
    })
    .catch((err) => {
      say(`error: ${err?.stack ?? err}`);
      job.state = "failed";
    })
    .finally(() => {
      job.finishedAt = new Date().toISOString();
      current = undefined;
    });
  return job;
}

// --- operations ------------------------------------------------------------------------------

/** Postgres dump + uploads into backups/, both checked readable; then old ones of KIND pruned. */
async function backup(kind, say) {
  fs.mkdirSync(BACKUPS, { recursive: true, mode: 0o700 });
  const base = path.join(BACKUPS, `${kind}-${lib.stamp()}`);
  const dump = `${base}-db.dump`;
  const uploads = `${base}-uploads.tgz`;
  say(`backup → ${path.basename(base)}-*`);
  const d = await run("docker", ["exec", lib.SERVICES.db, "pg_dump", "-U", "strapi", "-d", "strapi", "-Fc"], { out: dump });
  if (d.code !== 0) throw new Error(`pg_dump failed: ${d.stderr.trim()}`);
  const u = await run("docker", ["exec", lib.SERVICES.strapi, "tar", "-C", "/opt/app/public", "-czf", "-", "uploads"], {
    out: uploads,
  });
  if (u.code !== 0) throw new Error(`uploads tar failed: ${u.stderr.trim()}`);

  // Readable: pg_restore lists the dump's tables, tar lists the uploads
  const l = await run("docker", ["exec", "-i", lib.SERVICES.db, "pg_restore", "-l"], { input: dump });
  const tables = (l.stdout.match(/ TABLE DATA /g) ?? []).length;
  if (l.code !== 0 || tables === 0) throw new Error(`the dump does not read back: ${l.stderr.trim()}`);
  const t = await run("tar", ["-tzf", uploads]);
  if (t.code !== 0) throw new Error(`the uploads archive does not read back: ${t.stderr.trim()}`);
  const files = t.stdout.split("\n").filter((n) => n && !n.endsWith("/")).length;

  const sizes = { db: fs.statSync(dump).size, uploads: fs.statSync(uploads).size };
  say(`backup ok: ${tables} tables (${sizes.db} B), ${files} upload files (${sizes.uploads} B)`);
  for (const name of lib.backupsToPrune(fs.readdirSync(BACKUPS), kind, KEEP[kind])) {
    fs.rmSync(path.join(BACKUPS, name));
    say(`pruned ${name}`);
  }
  return { name: path.basename(base), tables, files, sizes };
}

/** Waits until both images of TAG can be pulled (GitHub Actions may still be building them). */
async function waitForImages(tag, say) {
  const deadline = Date.now() + IMAGE_WAIT_MS;
  let said = false;
  for (;;) {
    const missing = [];
    for (const svc of ["next", "strapi"]) {
      const r = await run("docker", ["pull", "-q", `ghcr.io/${GHCR_USER}/launchpad-${svc}:${tag}`]);
      if (r.code !== 0) missing.push(svc);
    }
    if (missing.length === 0) return say("images pulled");
    if (Date.now() > deadline) throw new Error(`images not in GHCR after ${IMAGE_WAIT_MS / 60_000} min: ${missing}`);
    if (!said) say(`waiting for ${missing.join(" and ")} in GHCR (GitHub Actions still building?)`);
    said = true;
    await sleep(30_000);
  }
}

async function check(c) {
  try {
    const res = await fetch(`http://${lib.SERVICES[c.service]}:${PORTS[c.service]}${c.path}`, {
      redirect: "manual",
      signal: AbortSignal.timeout(60_000),
    });
    return { service: c.service, path: c.path, status: res.status };
  } catch {
    return { service: c.service, path: c.path, status: 0 };
  }
}

/** The smoke test, retried while the containers start. drill: fails on purpose once it passed. */
async function smoke(say, { drill = false } = {}) {
  const deadline = Date.now() + SMOKE_WAIT_MS;
  for (;;) {
    const results = await Promise.all(lib.SMOKE_CHECKS.map(check));
    const failures = lib.smokeFailures(results);
    if (failures.length === 0) {
      if (drill) {
        say("smoke passed; drill: failing it on purpose");
        return false;
      }
      say(`smoke passed (${results.map((r) => `${r.path} ${r.status}`).join(", ")})`);
      return true;
    }
    if (Date.now() > deadline) {
      say(`smoke failed: ${failures.map((f) => `${f.service}${f.path} ${f.status}`).join(", ")}`);
      return false;
    }
    await sleep(5_000);
  }
}

/** Starts TAG and smoke tests it; true when it is up and healthy. */
async function startTag(tag, say, opts) {
  say(`starting ${tag}`);
  const r = await compose(["up", "-d"], tag);
  if (r.code !== 0) {
    say(`compose up failed: ${r.stderr.trim().split("\n").slice(-3).join(" | ")}`);
    return false;
  }
  return smoke(say, opts);
}

async function deploy(tag, drill, say) {
  const prev = await runningTag();
  if (!prev) throw new Error("lp-next and lp-strapi do not run the same tag: fix that first");
  if (prev === tag && !drill) {
    say(`${tag} is already running`);
    return "ok";
  }
  say(`deploy ${tag} (running ${prev})${drill ? ", drill" : ""}`);
  await waitForImages(tag, say);
  const bk = await backup("deploy", say);
  if (await startTag(tag, say, { drill })) {
    setEnvTag(tag);
    record({ action: "deploy", tag, from: prev, result: "ok", backup: bk.name });
    return "ok";
  }
  say(`rolling back to ${prev}`);
  const back = await startTag(prev, say);
  setEnvTag(prev);
  record({ action: "deploy", tag, from: prev, result: back ? "rolled-back" : "rollback-failed", drill, backup: bk.name });
  if (!back) say("the rollback's smoke failed too: look at /logs");
  return back ? "rolled-back" : "failed";
}

async function rollback(target, say) {
  const now = await runningTag();
  const tag = target ?? lib.rollbackTarget(readHistory(), now);
  if (!tag) throw new Error("no earlier healthy tag in the history");
  say(`rollback ${now ?? "?"} → ${tag}`);
  await waitForImages(tag, say);
  if (await startTag(tag, say)) {
    setEnvTag(tag);
    record({ action: "rollback", tag, from: now, result: "ok" });
    return "ok";
  }
  record({ action: "rollback", tag, from: now, result: "failed" });
  return "failed";
}

const EXPORT_FILE = path.join(STATE_DIR, "export-latest.tar.gz");

/** A Strapi export of production into the state volume, for GET /export/latest. */
async function exportContent(say) {
  const name = `/tmp/deployer-export-${lib.stamp()}`;
  say("strapi export (production)");
  const e = await run("docker", ["exec", "-w", "/opt/app", lib.SERVICES.strapi, "node_modules/.bin/strapi", "export", "--no-encrypt", "-f", name]);
  if (e.code !== 0) throw new Error(`strapi export failed: ${(e.stderr || e.stdout).trim().split("\n").slice(-3).join(" | ")}`);
  const c = await run("docker", ["exec", lib.SERVICES.strapi, "cat", `${name}.tar.gz`], { out: EXPORT_FILE });
  await run("docker", ["exec", lib.SERVICES.strapi, "rm", "-f", `${name}.tar.gz`]);
  if (c.code !== 0) throw new Error(`copying the export failed: ${c.stderr.trim()}`);
  say(`export ok: ${fs.statSync(EXPORT_FILE).size} B`);
  return "ok";
}

// --- nightly backup --------------------------------------------------------------------------

function scheduleNightly() {
  setTimeout(async () => {
    while (current) await sleep(10 * 60_000);
    startJob("backup", { kind: "nightly" }, async (say) => {
      const bk = await backup("nightly", say);
      record({ action: "backup", kind: "nightly", result: "ok", backup: bk.name });
      return "ok";
    });
    scheduleNightly();
  }, lib.msUntilNext(new Date(), 3, 30));
}

// --- HTTP ------------------------------------------------------------------------------------

function authorized(req) {
  const got = Buffer.from(req.headers.authorization ?? "");
  const want = Buffer.from(`Bearer ${TOKEN}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

function send(res, status, body) {
  const text = typeof body === "string" ? body : `${JSON.stringify(body, null, 2)}\n`;
  res.writeHead(status, { "content-type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json" });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (d) => {
      data += d;
      if (data.length > 10_000) req.destroy(new Error("body too large"));
    });
    req.on("end", () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        reject(new Error("the body is not JSON"));
      }
    });
    req.on("error", reject);
  });
}

const accepted = (res, job) =>
  job ? send(res, 202, { id: job.id, poll: `/jobs/${job.id}` }) : send(res, 409, { error: "another job is running", job: current?.id });

async function route(req, res) {
  const url = new URL(req.url, "http://deployer");
  const at = `${req.method} ${url.pathname}`;
  if (at === "GET /health") return send(res, 200, "ok\n");
  if (!authorized(req)) return send(res, 401, { error: "a valid Bearer token is required" });

  if (at === "GET /status") {
    const envTag = lib.envValue(fs.readFileSync(ENV_FILE, "utf8"), "LP_TAG");
    return send(res, 200, { running: await runningTags(), envTag, job: current && { id: current.id, action: current.action } });
  }
  if (at === "GET /history") return send(res, 200, readHistory());
  const job = /^GET \/jobs\/([0-9a-f-]{36})$/.exec(at);
  if (job) return jobs.has(job[1]) ? send(res, 200, jobs.get(job[1])) : send(res, 404, { error: "no such job" });

  const images = /^GET \/images\/([0-9a-f]{40})$/.exec(at);
  if (images) {
    // Whether GitHub Actions has pushed both images of a commit yet; nothing is pulled
    const ready = {};
    for (const svc of ["next", "strapi"]) {
      const r = await run("docker", ["manifest", "inspect", `ghcr.io/${GHCR_USER}/launchpad-${svc}:${images[1]}`], {
        timeoutMs: 60_000,
      });
      ready[svc] = r.code === 0;
    }
    return send(res, 200, { tag: images[1], ready: ready.next && ready.strapi, ...ready });
  }
  if (at === "POST /deploy") {
    const body = await readBody(req);
    if (!lib.isImageTag(body.tag)) return send(res, 400, { error: "tag must be a full 40-character commit sha" });
    const drill = body.drill === true;
    return accepted(res, startJob("deploy", { tag: body.tag, drill }, (say) => deploy(body.tag, drill, say)));
  }
  if (at === "POST /rollback") {
    const body = await readBody(req);
    if (body.tag !== undefined && !lib.isImageTag(body.tag)) return send(res, 400, { error: "tag must be a full commit sha" });
    return accepted(res, startJob("rollback", { tag: body.tag }, (say) => rollback(body.tag, say)));
  }
  if (at === "POST /backup") {
    return accepted(
      res,
      startJob("backup", { kind: "manual" }, async (say) => {
        const bk = await backup("manual", say);
        record({ action: "backup", kind: "manual", result: "ok", backup: bk.name });
        return "ok";
      }),
    );
  }
  if (at === "POST /export") return accepted(res, startJob("export", {}, exportContent));
  if (at === "GET /export/latest") {
    if (!fs.existsSync(EXPORT_FILE)) return send(res, 404, { error: "no export yet: POST /export first" });
    res.writeHead(200, { "content-type": "application/gzip", "content-length": fs.statSync(EXPORT_FILE).size });
    return fs.createReadStream(EXPORT_FILE).pipe(res);
  }
  if (at === "GET /logs") {
    const container = lib.SERVICES[url.searchParams.get("service") ?? ""];
    if (!container) return send(res, 400, { error: `service must be one of ${Object.keys(lib.SERVICES).join(", ")}` });
    const r = await run("docker", ["logs", "--tail", String(lib.logLines(url.searchParams.get("lines"))), container]);
    return send(res, 200, r.stdout + r.stderr);
  }
  return send(res, 404, { error: "unknown command" });
}

// --- start -----------------------------------------------------------------------------------

async function main() {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const tokenFile = path.join(LP_DIR, "ghcr.token");
  if (fs.existsSync(tokenFile)) {
    const r = await run("docker", ["login", "ghcr.io", "-u", GHCR_USER, "--password-stdin"], { input: tokenFile });
    log(r.code === 0 ? "logged in to ghcr.io" : `ghcr.io login failed: ${r.stderr.trim()}`);
  } else {
    log(`no ${tokenFile}: pulls from GHCR will fail`);
  }
  if (readHistory().length === 0) {
    const tag = await runningTag();
    if (tag) {
      record({ action: "baseline", tag, result: "ok" });
      log(`baseline: ${tag}`);
    }
  }
  scheduleNightly();
  http
    .createServer((req, res) => {
      route(req, res).catch((err) => send(res, 400, { error: String(err?.message ?? err) }));
    })
    .listen(PORT, () => log(`listening on :${PORT} for the launchpad in ${LP_DIR}`));
}

main();
