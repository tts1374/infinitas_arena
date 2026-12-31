import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const repoRoot = new URL("../..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    manifest: "asset-manifest.json",
    rolldownOptions: {
      input: {
        index: "index.html",
        overlay: "overlay.html",
      },
      output: {
        codeSplitting: {
          groups: [
            { name: "vendor-react", test: /\/node_modules\/(?:react|react-dom|scheduler)\//, priority: 1 },
            { name: "vendor-icons", test: /\/node_modules\/lucide-react\//, priority: 1 },
            { name: "vendor-tauri", test: /\/node_modules\/@tauri-apps\//, priority: 1 },
            { name: "vendor", test: /\/node_modules\// },
          ],
        },
      },
    },
  },
  server: {
    fs: {
      allow: [repoRoot],
    },
    host: "0.0.0.0",
    port: 1420,
    strictPort: true,
  },
});
