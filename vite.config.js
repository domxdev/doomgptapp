import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cloudflare } from "@cloudflare/vite-plugin";

export default defineConfig({
  plugins: [
    react(),
    cloudflare({
      // Connect the AI binding to the real Workers AI service
      experimental: {
        remoteBindings: true,
      },
    }),
  ],
});