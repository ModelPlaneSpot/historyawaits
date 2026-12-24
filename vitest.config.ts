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
    include: ['src/**/*.test.ts'],
    // Whole-world simulations run for months of game time; under parallel
    // load they need longer than vitest's 5 s default.
    testTimeout: 60000,
  },
})
