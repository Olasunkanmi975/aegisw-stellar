import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { handleX402SignalRequest } from "./server/x402Handler";

function aegiswX402Plugin(): Plugin {
  return {
    name: "aegisw-x402-facilitator",
    configureServer(server) {
      server.middlewares.use("/api/x402/signal", (req, res, next) => {
        // Restore full path so URL parsing inside handler sees /api/x402/signal?...
        req.url = `/api/x402/signal${req.url === "/" ? "" : req.url ?? ""}`;
        void handleX402SignalRequest(req, res).catch(next);
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), aegiswX402Plugin()],
  resolve: {
    alias: {
      "@deployments": resolve(__dirname, "../../deployments"),
    },
  },
  server: {
    port: 5173,
    fs: {
      allow: [resolve(__dirname, "../..")],
    },
  },
  build: {
    target: "es2022",
    sourcemap: false,
  },
});
