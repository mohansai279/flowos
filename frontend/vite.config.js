import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// While developing, Vite serves the screens on port 5173
// and forwards /api and /ws to the backend on port 4000.
export default defineConfig({
  plugins: [react()],
  server: { proxy: { '/api': 'http://localhost:4000', '/ws': { target: 'ws://localhost:4000', ws: true } } },
  build: { chunkSizeWarningLimit: 6000 },
});
