import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  root: path.resolve(rootDir, 'apps/web'),
  publicDir: path.resolve(rootDir, 'apps/web/public'),
  plugins: [react()],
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
  build: {
    outDir: path.resolve(rootDir, 'dist/web'),
    emptyOutDir: true,
    sourcemap: false,
    target: 'es2022',
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/firebase') || id.includes('node_modules/@firebase')) return 'vendor-firebase';
          if (id.includes('node_modules/react')) return 'vendor-react';
          if (id.includes('/packages/cloud/')) return 'vyaj-cloud';
          if (id.includes('/packages/reports/')) return 'vyaj-reports';
          if (id.includes('/packages/guardian/') || id.includes('/packages/migration/')) return 'vyaj-guardian';
          return undefined;
        }
      }
    }
  },
  server: {
    host: 'localhost',
    port: 5173,
    strictPort: true
  }
});
