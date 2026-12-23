import { getRequestListener } from '@hono/node-server'
import { readFileSync } from 'node:fs'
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

/** `vite build` makes the site served by the CRM itself, `vite build --mode site` the one that lives apart from it. */
function variant(apart: boolean): Plugin {
  return {
    name: 'fatifit-variant',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        apart
          ? html.replace(/<!--crm-->[^]*?<!--\/crm-->/g, '').replace(/<!--site([^]*?)\/site-->/g, '$1')
          : html.replace(/<!--site[^]*?\/site-->/g, '').replace(/<!--\/?crm-->/g, ''),
    },
    generateBundle() {
      if (apart) this.emitFile({ type: 'asset', fileName: '_headers', source: readFileSync('deploy/site/_headers') })
    },
  }
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), api(), variant(mode === 'site')],
  server: { port: 5199, strictPort: true },
  build: {
    outDir: mode === 'site' ? 'release/site' : 'dist',
    rollupOptions: { input: ['index.html', 'privacy.html', ...(mode === 'site' ? [] : ['admin.html'])] },
    assetsInlineLimit: 0,
  },
}))
