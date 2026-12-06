import { defineConfig } from 'vite';
const proxy = {
  '/api': {
    target: process.env.API_URL ?? 'http://localhost:3000',
    rewrite: path => path.replace(/^\/api/,''),
  },
};
export default defineConfig({ server: { proxy }, preview: { proxy } });
