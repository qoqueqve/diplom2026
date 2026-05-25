import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

const backendTarget = process.env.VITE_DEV_BACKEND || 'http://127.0.0.1:4000';

export default defineConfig({
  plugins: [basicSsl()],
  server: {
    host: true,
    port: 5173,
    strictPort: true,
    /** HTTPS нужен для геолокации с телефона по IP в локальной сети */
    https: true,
    proxy: {
      '/api': {
        target: backendTarget,
        changeOrigin: true,
      },
      '/socket.io': {
        target: backendTarget,
        ws: true,
        changeOrigin: true,
      },
    },
  },
  preview: {
    host: true,
    port: 5173,
    https: true,
  },
});
