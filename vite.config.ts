import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

// Tauri 在开发模式下通过环境变量 TAURI_DEV_HOST 注入主机地址（用于局域网调试）
const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  plugins: [svelte()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
  build: {
    target: "es2021",
    outDir: "dist",
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, "/");
          if (norm.includes("node_modules/@codemirror/") || norm.includes("node_modules/@lezer/")) {
            return "vendor-codemirror";
          }
          if (norm.includes("node_modules/markdown-it") || norm.includes("node_modules/katex")) {
            return "vendor-markdown";
          }
          if (norm.includes("node_modules/@tauri-apps/")) {
            return "vendor-tauri";
          }
        },
      },
    },
  },
});
