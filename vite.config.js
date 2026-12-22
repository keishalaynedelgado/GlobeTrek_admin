import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const page = (file) => fileURLToPath(new URL(file, import.meta.url));

// Runs the /api routes (server/api.js) inside `vite` and `vite preview`, so `npm run dev`
// starts the pages and the API together. The API uses the booking site's database
// (see server/config.js), so the booking site needs to have been started at least once.
const adminApi = () => {
  const mount = (server) => {
    server.middlewares.use(async (req, res, next) => {
      if (!req.url?.startsWith("/api/")) return next();
      const { apiMiddleware } = await import("./server/api.js");
      apiMiddleware(req, res, next);
    });
  };
  return { name: "globetrek-admin-api", configureServer: mount, configurePreviewServer: mount };
};

export default defineConfig({
  plugins: [adminApi()],
  server: { port: 5174, strictPort: true },
  preview: { port: 4174, strictPort: true },
  build: {
    rollupOptions: {
      input: {
        contracts: page("./index.html"),
        activity: page("./activity.html"),
        payments: page("./payments.html"),
        destinations: page("./destinations.html"),
        faq: page("./faq.html"),
        login: page("./login.html"),
        customerContracts: page("./contract.html"),
      },
    },
  },
});
