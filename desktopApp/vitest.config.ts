import { defineConfig, mergeConfig } from 'vitest/config';
import vite from './vite.config';

export default mergeConfig(
  vite({ mode: 'test', command: 'serve' }),
  defineConfig({
    // Transport tests exercise the browser audio engine; native services supply explicit IPC mocks.
    define: {
      'import.meta.env.VITE_DESKTOP': JSON.stringify(
        process.env.BITCHORD_TEST_DESKTOP === '1' ? '1' : '0',
      ),
    },
    resolve: { conditions: ['browser'] },
    test: {
      environment: 'happy-dom',
      include: ['tests/**/*.test.ts'],
      maxWorkers: 2,
      minWorkers: 1,
      restoreMocks: true,
    },
  }),
);
