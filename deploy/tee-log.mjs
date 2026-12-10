// tee-log.mjs <file>: copies stdin to stdout (the tmux pane) and to <file>, rotating it as it
// grows: past AOS_LOG_MAX_MB (50) the file becomes <file>.1, the older ones shift, three are kept.
// A hub prints every message of every connection, so the log is rotated while it is written,
// not only between restarts.
import { closeSync, existsSync, openSync, renameSync, rmSync, statSync, writeSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: node tee-log.mjs <file>");
  process.exit(2);
}
const maxBytes = Number(process.env.AOS_LOG_MAX_MB ?? 50) * 1024 * 1024;
const KEEP = 3;

let fd = openSync(file, "a");
let size = existsSync(file) ? statSync(file).size : 0;

function rotate() {
  closeSync(fd);
  rmSync(`${file}.${KEEP}`, { force: true });
  for (let i = KEEP - 1; i >= 1; i--) {
    if (existsSync(`${file}.${i}`)) renameSync(`${file}.${i}`, `${file}.${i + 1}`);
  }
  renameSync(file, `${file}.1`);
  fd = openSync(file, "a");
  size = 0;
}

process.stdin.on("data", (chunk) => {
  process.stdout.write(chunk);
  try {
    if (size + chunk.length > maxBytes && size > 0) rotate();
    writeSync(fd, chunk);
    size += chunk.length;
  } catch (error) {
    // A full disk must not take the process down with it: the pane still shows everything
    process.stderr.write(`[tee-log] ${error instanceof Error ? error.message : error}\n`);
  }
});
process.stdin.on("end", () => closeSync(fd));
// The pane's Ctrl-C reaches this process too: keep copying until the command itself has ended
process.on("SIGINT", () => {});
