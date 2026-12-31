import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': 'http://localhost:4500',
      '/uploads': 'http://localhost:4500',
      '/ws': {
        target: 'ws://localhost:4500',
        ws: true
      }
    }
  }
});
