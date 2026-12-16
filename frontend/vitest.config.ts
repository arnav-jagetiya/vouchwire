import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { vouchwireEvidencePlugin } from './evidence-plugin.ts';

export default defineConfig({
  plugins: [react(), vouchwireEvidencePlugin()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    css: true,
    testTimeout: 15000,
    restoreMocks: true,
    clearMocks: true,
    include: ['src/**/*.test.{ts,tsx}'],
    coverage: {
      reporter: ['text', 'html'],
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/test/**'],
    },
  },
});
