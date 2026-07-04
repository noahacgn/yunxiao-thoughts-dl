import typescript from '@rollup/plugin-typescript';
import { builtinModules } from 'node:module';

const external = [
  ...builtinModules,
  ...builtinModules.map((moduleName) => `node:${moduleName}`),
  'cac',
  'cli-progress'
];

const tsPlugin = () =>
  typescript({
    tsconfig: './tsconfig.rollup.json',
    declaration: false,
    declarationMap: false
  });

export default [
  {
    input: 'src/cli.ts',
    output: {
      banner: '#!/usr/bin/env node',
      file: 'dist/cli.js',
      format: 'esm',
      sourcemap: true
    },
    external,
    plugins: [tsPlugin()]
  },
  {
    input: 'src/index.ts',
    output: {
      file: 'dist/index.js',
      format: 'esm',
      sourcemap: true
    },
    external,
    plugins: [tsPlugin()]
  }
];
