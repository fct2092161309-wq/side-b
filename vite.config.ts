import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import ts from 'typescript';
import type { Plugin } from 'vite';

/**
 * Vitest 运行时用 TypeScript 编译器做纯进程内转译，替代 esbuild 子进程服务：
 * 在禁止子进程管道的受限环境（如本机沙箱）里 esbuild 会 spawn EPERM。
 * 生产构建（mode !== 'test'）仍走 Vite 默认的 esbuild 管线。
 */
const tsTranspilePlugin: Plugin = {
  name: 'mark:ts-transpile',
  enforce: 'pre',
  transform(code, id) {
    const file = id.split('?')[0];
    if (!/\.(ts|tsx|mts)$/.test(file) || file.includes('node_modules')) return null;
    const result = ts.transpileModule(code, {
      fileName: file,
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: ts.JsxEmit.ReactJSX,
        sourceMap: true,
        useDefineForClassFields: true,
      },
    });
    return { code: result.outputText, map: result.sourceMapText ?? null };
  },
};

export default defineConfig(({ mode }) => {
  const isTest = mode === 'test';
  return {
    // GitHub Pages 可能部署在任意仓库子路径，相对 base 保证资源不 404
    base: './',
    // 测试模式不挂 plugin-react：其 config 钩子会重新启用 esbuild 子进程
    plugins: isTest ? [tailwindcss(), tsTranspilePlugin] : [react(), tailwindcss()],
    esbuild: isTest ? false : undefined,
    test: {
      environment: 'node',
      include: ['tests/**/*.test.ts'],
      // worker_threads 而非 forks：受限环境下子进程 IPC 管道不可用
      pool: 'threads',
    },
  };
});
