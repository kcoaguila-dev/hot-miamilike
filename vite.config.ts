import { defineConfig } from "vite";
// Relative base so the same dist/ works on GitHub Pages project sites, itch.io, and local files.
export default defineConfig({ base: "./", server: { host: "127.0.0.1", port: 5174 } });
