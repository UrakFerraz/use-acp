import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  root: process.env.VITEST ? "." : "demo",
  // Tailwind only styles the demo; keep it out of the library test run
  plugins: process.env.VITEST ? [] : [tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "demo"),
    },
  },
  test: {
    environment: "jsdom",
    coverage: {
      enabled: true,
      include: ["src/**"],
      exclude: ["demo/**", "scripts/**"],
      reportOnFailure: true,
      reporter: ["text", "html", "json-summary", "json"],
    },
    // The backend is its own package with its own node-environment config. The Claude Code mods
    // in .claude/skills test against Claude Code's own runtime (claude-code/testing), not this one
    exclude: [...configDefaults.exclude, "backend/**", ".claude/**"],
    watch: false,
  },
  base: "/use-acp/",
  build: {
    rollupOptions: {
      // The demo, and the login page the deployed gateway sends people to (demo/login.html)
      input: {
        main: path.resolve(import.meta.dirname, "demo/index.html"),
        login: path.resolve(import.meta.dirname, "demo/login.html"),
      },
    },
  },
  server: {
    // The observability backend; the browser only ever talks to the dev server's origin
    proxy: { "/api": "http://127.0.0.1:3010" },
  },
});
