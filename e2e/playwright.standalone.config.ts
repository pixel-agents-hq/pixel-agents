import { defineConfig } from '@playwright/test';

import base from './playwright.config';

// Standalone validation must neither download nor launch VS Code. Per-test
// fixtures allocate their own HOME/USERPROFILE, registry and free TCP port.
export default defineConfig({
  ...base,
  globalSetup: undefined,
  testMatch: '**/standalone/**/*.spec.ts',
});
