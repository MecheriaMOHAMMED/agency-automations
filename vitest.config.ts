import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // The first test in a file boots in-memory Postgres (PGlite) and builds a migrated template.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
