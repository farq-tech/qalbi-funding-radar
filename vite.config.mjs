import { defineConfig } from 'vite';

// React rarely changes; in its own file it stays in the phone's cache when only the radar's code is updated.
export default defineConfig({
  build: {
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ }] } },
    },
    chunkSizeWarningLimit: 700,
  },
});
