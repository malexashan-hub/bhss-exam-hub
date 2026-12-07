// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  vite: {
    plugins: [VitePWA({
      outDir: "dist/client", filename: "sw.js", registerType: "autoUpdate", injectRegister: null,
      manifest: false, devOptions: { enabled: false },
      workbox: {
        navigateFallback: null, cleanupOutdatedCaches: true, clientsClaim: true, skipWaiting: true,
        globPatterns: ["assets/**/*.{js,css,woff,woff2}", "school-logo.jpg"],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        runtimeCaching: [
          { urlPattern: ({ request, url }) => request.mode === "navigate" && url.origin === self.location.origin && url.pathname === "/student", handler: "NetworkFirst", options: { networkTimeoutSeconds: 3, cacheableResponse: { statuses: [200] } } },
          { urlPattern: ({ url }) => url.origin === self.location.origin && /^\/assets\/.*[-.][A-Za-z0-9_-]{8,}\.(js|css|woff2?)$/.test(url.pathname), handler: "CacheFirst", options: { cacheName: "bh-static-assets-v1", expiration: { maxEntries: 100, maxAgeSeconds: 30 * 86400 }, cacheableResponse: { statuses: [200] } } },
        ],
      },
    })],
  },
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
