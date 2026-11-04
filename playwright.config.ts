import { defineConfig } from '@playwright/test';

// E2E do app Electron empacotado em dist/ (rode `npm run build` antes; `npm run test:e2e` já faz).
export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: '**/*.e2e.ts',
  timeout: 120_000,
  workers: 1,
  reporter: [['list']],
  outputDir: 'test-results',
});
