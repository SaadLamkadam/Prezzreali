import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";

// Defense-in-depth deny-list for the dev server. Vite happily serves
// /.git/config, /package.json, and other repo metadata at request time;
// browser-based scanners use those paths to fingerprint a site. Keep the
// dev server behaving like the production server (which 404s these paths
// via the Express middleware in backend/src/middleware/denyList.js).
const DEV_DENY_PATTERNS: RegExp[] = [
  /^\/\.git(\/|$)/,
  /^\/\.svn(\/|$)/,
  /^\/\.hg(\/|$)/,
  /^\/\.env(\.|$)/,
  /^\/\.env$/,
  /^\/\.npmrc$/,
  /^\/\.aws(\/|$)/,
  /^\/\.ssh(\/|$)/,
  /^\/package\.json$/,
  /^\/package-lock\.json$/,
  /^\/yarn\.lock$/,
  /^\/pnpm-lock\.yaml$/,
  /^\/tsconfig.*\.json$/,
  /^\/vite\.config\.(t|j)s$/,
  /^\/dockerfile$/,
  /^\/docker-compose.*$/,
  /\.(pem|key|cer|crt|p12|pfx)$/,
];

function denyListPlugin(): Plugin {
  return {
    name: "deny-sensitive-paths",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url || "").split("?")[0].toLowerCase();
        for (const pat of DEV_DENY_PATTERNS) {
          if (pat.test(url)) {
            res.statusCode = 404;
            res.setHeader("Content-Type", "application/json");
            res.end(JSON.stringify({ error: "Not Found" }));
            return;
          }
        }
        next();
      });
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  base: process.env.VITE_BASE_PATH || '/',
  server: {
    host: "::",
    port: 3001,
    strictPort: true,
    hmr: {
      overlay: false,
    },
    proxy: {
      '/api': {
        target: 'http://localhost:5001',
        changeOrigin: true,
      },
    },
  },
  plugins: [denyListPlugin(), react(), mode === "development" && componentTagger()].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    sourcemap: false,
    minify: 'esbuild',
    target: 'es2020',
    cssCodeSplit: true,
    rollupOptions: {
      output: {
        chunkFileNames: 'assets/[hash].js',
        entryFileNames: 'assets/[hash].js',
        assetFileNames: 'assets/[hash][extname]',
      },
    },
  },
  // Strip console.* / debugger from production output via esbuild
  esbuild: mode === 'production' ? { drop: ['console', 'debugger'] } : {},
}));
