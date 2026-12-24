import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: {
    setupFiles: ['./vitest.setup.ts'],
    coverage: {
      include: ['src/features/{admin,auth,rooms}/**/*.{ts,tsx}', 'src/server/{etut,security}/**/*.ts', 'src/proxy.ts'],
      reporter: ['text', 'lcov'],
      thresholds: { lines: 80, statements: 80, branches: 80, functions: 80 },
    },
  },
});
