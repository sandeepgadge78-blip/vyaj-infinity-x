import {defineConfig} from 'vitest/config';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@vyaj/financial-core': path.resolve(rootDir, 'packages/financial-core/src/index.ts'),
      '@vyaj/security': path.resolve(rootDir, 'packages/security/src/index.ts'),
      '@vyaj/data': path.resolve(rootDir, 'packages/data/src/index.ts'),
      '@vyaj/domain': path.resolve(rootDir, 'packages/domain/src/index.ts'),
      '@vyaj/reports': path.resolve(rootDir, 'packages/reports/src/index.ts'),
      '@vyaj/guardian': path.resolve(rootDir, 'packages/guardian/src/index.ts'),
      '@vyaj/intelligence': path.resolve(rootDir, 'packages/intelligence/src/index.ts'),
      '@vyaj/migration': path.resolve(rootDir, 'packages/migration/src/index.ts'),
      '@vyaj/cloud': path.resolve(rootDir, 'packages/cloud/src/index.ts')
    }
  },
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node'
  }
});
