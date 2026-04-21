import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: false,
    projects: [
      {
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/**/*.test.ts', 'src/**/*.property.test.ts'],
          exclude: ['src/ui/react/**'],
        },
      },
      {
        test: {
          name: 'jsdom',
          environment: 'jsdom',
          include: [
            'src/ui/react/**/*.test.ts',
            'src/ui/react/**/*.test.tsx',
            'src/ui/react/**/*.property.test.ts',
            'src/ui/react/**/*.property.test.tsx',
          ],
        },
      },
    ],
  },
});
