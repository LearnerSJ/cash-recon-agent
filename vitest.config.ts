import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    globals: false,
    projects: [
      {
        plugins: [react()],
        test: {
          name: 'node',
          environment: 'node',
          include: ['src/**/*.test.ts', 'src/**/*.property.test.ts', 'src/**/*.property.test.jsx'],
          exclude: ['src/ui/react/**'],
        },
      },
      {
        plugins: [react()],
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
