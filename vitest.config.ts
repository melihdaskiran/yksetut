import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    coverage: {
      include: ['src/features/{auth,rooms}/**/*.{ts,tsx}'],
      reporter: ['text', 'lcov'],
      thresholds: { lines: 80, statements: 80, branches: 80, functions: 80 },
    },
  },
});
