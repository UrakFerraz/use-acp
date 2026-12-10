// Prints AUTH_PASSWORD_HASH for a password: the only form of it the server keeps (deploy/.env).
//
//   node scripts/hash-password.ts                    asks for it, without showing what you type
//   printf '%s' "$PASSWORD" | node scripts/hash-password.ts
//
// To change the login: put the new line in /opt/aos/.env and restart the app container. Every
// session signed with the old password ends with it.
import { stdin, stdout } from "node:process";
import { hashPassword } from "../backend/src/auth/password.ts";

async function readPiped(): Promise<string> {
  let text = "";
  for await (const chunk of stdin) text += chunk;
  return text.replace(/\r?\n$/, "");
}

function askHidden(prompt: string): Promise<string> {
  return new Promise((resolve, reject) => {
    stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const onData = (key: string) => {
      for (const ch of key) {
        if (ch === "\r" || ch === "\n") {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off("data", onData);
          stdout.write("\n");
          resolve(value);
          return;
        }
        if (ch === "\u0003") {
          stdin.setRawMode(false);
          reject(new Error("cancelled"));
          return;
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

const password = stdin.isTTY ? await askHidden("Password: ") : await readPiped();
if (password.length < 12) {
  console.error("Use at least 12 characters.");
  process.exit(1);
}
stdout.write(`AUTH_PASSWORD_HASH=${await hashPassword(password)}\n`);
