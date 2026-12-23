import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // Whole runs are simulated step by step.
    testTimeout: 120_000,
  },
});
