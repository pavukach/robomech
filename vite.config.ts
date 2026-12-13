import { defineConfig } from "vite";
import { bakePlugin } from "./scripts/bake/plugin.ts";

export default defineConfig({
  plugins: [bakePlugin()],
  server: { host: true },
  build: { target: "es2022", chunkSizeWarningLimit: 6000 },
});
