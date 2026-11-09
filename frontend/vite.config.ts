import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  base: "/finance-queue/",
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
    allowedHosts: ["parents-burner-wife-housewares.trycloudflare.com"],
    proxy: {
      "/api": { target: "http://localhost:4000" },
      "/socket.io": { target: "http://localhost:4000", ws: true },
    },
  },
});
