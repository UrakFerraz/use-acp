import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vitest/config";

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
    watch: false,
  },
  base: "/use-acp/",
});
