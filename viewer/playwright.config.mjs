// SPDX-License-Identifier: Apache-2.0
import { defineConfig } from '@playwright/test'
import { interactionTimeout, scenarioTimeout } from './tests/timing.mjs'

const port = Number(process.env.KFV_PORT ?? 4173)
const baseURL = 'http://127.0.0.1:' + port
const engines = (process.env.KFV_BROWSERS ?? 'chromium').split(',')
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.mjs',
  outputDir: process.env.KFV_RESULTS ?? 'test-results',
  workers: 1,
  retries: 0,
  reporter: 'list',
  timeout: scenarioTimeout,
  expect: { timeout: interactionTimeout },
  use: { baseURL, viewport: { width: 640, height: 560 }, actionTimeout: interactionTimeout },
  projects: engines.map(browserName => ({
    name: browserName,
    use: { browserName, channel: browserName === 'chromium' ? process.env.KFV_CHANNEL ?? 'chromium' : undefined },
  })),
  webServer: {
    command: 'node scripts/serve.mjs',
    url: baseURL,
    env: { PORT: String(port) },
    reuseExistingServer: false,
  },
})
