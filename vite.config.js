import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  base: '/RouteUp/', // если уже добавлял для GitHub Pages — оставь
  server: {
    allowedHosts: ['.trycloudflare.com'],
    proxy: {
      '/api/ollama': {
        target: 'http://127.0.0.1:11434',
        changeOrigin: true,
        secure: false,
        rewrite: (path) => path.replace(/^\/api\/ollama/, ''),
        timeout: 120000,
        proxyTimeout: 120000,
      },
    },
  },
  optimizeDeps: {
    exclude: [
      '@paddleocr/paddleocr-js',
      'onnxruntime-web'
    ],
    include: [
      'clipper-lib',
      '@techstark/opencv-js'
      // если в начале node_modules/@paddleocr/paddleocr-js/dist/index.mjs 
      // есть другие пакеты (например, js-untar или pako), добавьте их сюда же
    ]
  },
  worker: {
    format: 'es'
  },
  // если понадобится preview-сервер (npm run preview) — продублируй
  preview: {
    allowedHosts: ['.trycloudflare.com'],
  },
})