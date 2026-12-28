import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8083',
      '/mcp': 'http://127.0.0.1:8083',
      '/actions': 'http://127.0.0.1:8083',
      '/slack': 'http://127.0.0.1:8083',
      '/webhook': 'http://127.0.0.1:8083',
      '/healthz': 'http://127.0.0.1:8083',
      '/readyz': 'http://127.0.0.1:8083',
      '/kb': 'http://127.0.0.1:8083',
    },
  },
});
