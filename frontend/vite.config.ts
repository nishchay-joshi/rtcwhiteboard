import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const backend = process.env.BACKEND_URL ?? "http://127.0.0.1:8000";

export default defineConfig({
  plugins: [react()],
  server: {
    // same address for page and API: cookies and websockets just work
    proxy: { "/api": { target: backend, ws: true } },
  },
});
