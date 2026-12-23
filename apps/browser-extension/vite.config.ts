import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: './',
  build: {
    target: 'chrome120',
    modulePreload: { polyfill: false },
    rolldownOptions: {
      input: { popup: 'popup.html', background: 'src/background.ts' },
      // The manifest refers to the service worker by a fixed name.
      output: { entryFileNames: '[name].js' },
    },
  },
});
