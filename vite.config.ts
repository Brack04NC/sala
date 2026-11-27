import {defineConfig} from 'vite';
export default defineConfig({
  build:{emptyOutDir:true},
  server:{allowedHosts:['terminal.local']},
  preview:{allowedHosts:['terminal.local']},
});
