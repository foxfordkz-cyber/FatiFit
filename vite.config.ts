import { getRequestListener } from '@hono/node-server'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

/** In development the API runs inside Vite, on the demo database. */
function api(): Plugin {
  return {
    name: 'fatifit-api',
    apply: 'serve',
    async configureServer(server) {
      const { createApp } = await import('./server/app.ts')
      const { openDb } = await import('./server/db.ts')
      const app = createApp(openDb('data/demo.db'), { https: false, trustProxy: false, setupCode: 'dev' })
      const listener = getRequestListener(app.fetch)
      server.middlewares.use((req, res, next) => {
        if (req.url?.startsWith('/api/')) return void listener(req, res)
        if (req.url === '/admin' || req.url?.startsWith('/admin?')) req.url = '/admin.html'
        next()
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), api()],
  server: { port: 5199, strictPort: true },
  build: { rollupOptions: { input: ['index.html', 'admin.html', 'privacy.html'] }, assetsInlineLimit: 0 },
})
