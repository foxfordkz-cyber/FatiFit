import { defineConfig, devices } from '@playwright/test'

const PORT = 5210
export default defineConfig({
  testDir: 'tests',
  testMatch: '*.e2e.ts',
  workers: 2,
  fullyParallel: true,
  timeout: 25_000,
  use: { baseURL: `http://localhost:${PORT}`, actionTimeout: 5_000, locale: 'ru-RU', timezoneId: 'Etc/GMT-5' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  // The built app on its own copy of the invented studio.
  webServer: {
    command: 'node server/seed.ts data/e2e.db && node server/index.ts',
    env: { DB_PATH: 'data/e2e.db', PORT: String(PORT), HOST: 'localhost', INSECURE_HTTP: '1' },
    url: `http://localhost:${PORT}/api/public`,
  },
})
