import { defineConfig } from 'tsup'

export default defineConfig({
  entry: ['src/index.ts'],
  dts: true,
  format: ['esm', 'cjs'],
  outDir: 'dist',
  splitting: false,
  clean: true,
  target: 'es2020',
  minify: false,
})
