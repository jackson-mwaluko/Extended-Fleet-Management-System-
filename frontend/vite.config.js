import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Split large third-party libraries into their own cacheable chunks so the
// initial payload is smaller and vendor code isn't re-downloaded on every app
// deploy. Grouped by library family to keep the chunk count sensible.
function manualChunks(id) {
  if (!id.includes('node_modules')) return undefined;
  if (id.includes('recharts') || id.includes('/d3-') || id.includes('victory-vendor')) return 'charts';
  if (id.includes('@mui/x-data-grid')) return 'mui-datagrid';
  if (id.includes('@mui/x-date-pickers')) return 'mui-datepickers';
  if (id.includes('@mui') || id.includes('@emotion')) return 'mui';
  if (id.includes('react-router') || id.includes('react-dom') || id.includes('/react/') || id.includes('scheduler')) return 'react-vendor';
  if (id.includes('dayjs') || id.includes('axios')) return 'utils';
  return 'vendor';
}

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: true },
    },
  },
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: { output: { manualChunks } },
  },
});
