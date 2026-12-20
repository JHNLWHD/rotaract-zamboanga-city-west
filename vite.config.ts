import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react-swc';
import path from 'path';
import { componentTagger } from 'lovable-tagger';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  define: {
    // Social images come from the production origin unless OG_IMAGE_ORIGIN is
    // set (Workers Builds has no per-deploy URL variable).
    'import.meta.env.VITE_OG_IMAGE_ORIGIN': JSON.stringify(
      process.env.OG_IMAGE_ORIGIN || 'https://rotaract.rotaryzcwest.org'
    ),
  },
  server: {
    host: '::',
    port: 8080,
  },
  plugins: [react(), mode === 'development' && componentTagger()].filter(
    Boolean
  ),
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
}));
