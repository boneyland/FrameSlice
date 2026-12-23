import { defineConfig } from 'vite';

// Lets the page share memory between threads, which multi-threaded FFmpeg needs.
// public/_headers does the same on Netlify and Cloudflare; see the README for other hosts.
const headers = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
};

export default defineConfig({
  // Relative asset paths, so the build works from any sub-folder of a host.
  base: './',
  // The media library is most of the main bundle and is needed straight away.
  build: { target: 'es2022', chunkSizeWarningLimit: 800 },
  worker: { format: 'es' },
  // Pre-bundling breaks the address of its worker script.
  optimizeDeps: { exclude: ['@ffmpeg/ffmpeg'] },
  server: { headers },
  preview: { headers },
});
