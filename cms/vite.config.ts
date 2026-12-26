import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // Discover the lazy encoder before the first upload so Vite does not reload an unsaved draft.
  optimizeDeps: {
    include: ['@jsquash/webp/codec/enc/webp_enc.js', '@jsquash/webp/meta.js'],
  },
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    proxy: { '/ja/':'http://127.0.0.1:8787','/en/':'http://127.0.0.1:8787','/api': 'http://127.0.0.1:8787' },
  },
});
