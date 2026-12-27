import { defineConfig } from 'vitest/config'
import path from 'node:path'

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  test: {
    environment: 'node',
    setupFiles: ['src/testSetup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    // Whole-world simulations run for months of game time; under parallel
    // load they need longer than vitest's 5 s default.
    testTimeout: 60000,
    // Long synchronous simulations starve worker threads' messaging ("Timeout
    // calling onTaskUpdate"); separate processes, fewer at once, avoid it.
    pool: 'forks',
    maxWorkers: 4,
  },
})
