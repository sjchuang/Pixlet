import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  workers: process.env.CI ? 2 : 3,
  reporter: 'list',
  use: {
    actionTimeout: 10_000,
    baseURL: process.env.PIXLET_URL ?? 'http://localhost:4173',
    viewport: { width: 1440, height: 900 },
    locale: 'zh-TW',
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required', ...(process.env.PIXLET_WEBGPU ? ['--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan'] : [])] },
  },
  // With PIXLET_URL set, the tests run against a server that is already up.
  webServer: process.env.PIXLET_URL ? undefined : { command: 'npx vite preview --port 4173 --strictPort', url: 'http://localhost:4173', reuseExistingServer: !process.env.CI },
});
