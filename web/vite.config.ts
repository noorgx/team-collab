import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const lb = { target: "http://127.0.0.1:8030" };
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { "@": path.resolve(__dirname, "./src") } },
  server: {
    port: 5197,
    strictPort: true,
    proxy: { "/api": { ...lb, rewrite: (p) => p.replace(/^\/api/, "") }, "/socket.io": { ...lb, ws: true } },
  },
});
