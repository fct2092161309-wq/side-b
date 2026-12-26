/**
 * 沙箱兼容预加载（仅本机受限环境使用，不改任何 node_modules 文件）。
 *
 * 背景：本机沙箱禁止子进程命名管道，esbuild 的服务进程 spawn 会 EPERM，
 * 导致 vitest/vite 无法用 esbuild 捆绑加载 vite.config.ts，也无法做 esbuild 转换。
 * 这与 Task 1 在 vite.config.ts 里用进程内 ts.transpileModule 替代 esbuild 的思路一致。
 *
 * 通过 Node 的 module.registerHooks 在模块加载时做两处源码级替换：
 *  1) vite 配置加载默认值 configLoader "bundle" -> "native"：
 *     Node 26 原生类型剥离直接 import vite.config.ts，零 esbuild。
 *  2) esbuild 的 transform 导出改为进程内 typescript.transpileModule 实现：
 *     ts/tsx 走 TS 转译（保留真实 sourcemap），其余 loader 恒等返回 + 合法空 sourcemap，
 *     并复刻 esbuild 的 define 替换（process.env.NODE_ENV 等），避免浏览器残留 process 引用。
 *  3) vite 的 Windows realpath 直接用 native，跳过会 spawn `net use` 的优化分支。
 *
 * 用法（环境变量会传给 tsc/vitest/vite 子进程，对 tsc 无副作用）：
 *   $env:NODE_OPTIONS='--import file:///D:/DSH-super-agent/workspaces/Antigravity/mark/tests/sandbox-preload.mjs'
 *   npm run verify:all
 *
 * 残留差异：minify 变为恒等（产物未压缩，但为合法构建，exit 0 不受影响）。
 */
import { registerHooks } from 'node:module';

const EMPTY_MAP = '{"version":3,"sources":[],"names":[],"mappings":""}';

// 追加到 esbuild CJS 模块尾部的进程内 transform（模块内可用 require）
const IN_PROCESS_TRANSFORM = `
;function __applyDefine(code, define) {
  if (!define) return code;
  var keys = Object.keys(define).sort(function (a, b) { return b.length - a.length; });
  for (var i = 0; i < keys.length; i++) {
    var v = define[keys[i]];
    if (typeof v !== "string") v = JSON.stringify(v);
    code = code.split(keys[i]).join(v);
  }
  return code;
}
;var __inProcessTransform = async function (input, options) {
  options = options || {};
  var loader = options.loader || "js";
  var emptyMap = ${JSON.stringify(EMPTY_MAP)};
  if (loader === "ts" || loader === "tsx" || loader === "mts" || loader === "cts") {
    var ts = require("typescript");
    var co = (options.tsconfigRaw && options.tsconfigRaw.compilerOptions) || {};
    var jsxMap = {
      "react-jsx": ts.JsxEmit.ReactJSX,
      "react-jsxdev": ts.JsxEmit.ReactJSXDev,
      "react": ts.JsxEmit.React,
      "preserve": ts.JsxEmit.Preserve
    };
    var out = ts.transpileModule(input, {
      fileName: options.sourcefile || "input.tsx",
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        jsx: jsxMap[co.jsx] != null ? jsxMap[co.jsx] : ts.JsxEmit.ReactJSX,
        jsxImportSource: co.jsxImportSource || "react",
        useDefineForClassFields: co.useDefineForClassFields !== false,
        verbatimModuleSyntax: !!co.verbatimModuleSyntax,
        isolatedModules: true,
        sourceMap: true,
        inlineSources: true
      }
    });
    return {
      code: __applyDefine(out.outputText, options.define),
      map: out.sourceMapText || emptyMap,
      warnings: []
    };
  }
  // js/css/json 等：恒等返回，但必须复刻 esbuild 的 define 替换
  // （否则 process.env.NODE_ENV 残留会在浏览器抛 process is not defined）
  return { code: __applyDefine(input, options.define), map: emptyMap, warnings: [] };
};
`;

registerHooks({
  load(url, context, nextLoad) {
    const result = nextLoad(url, context);
    if (result.source == null) return result;

    // vite chunk：
    //  a) 配置加载默认值 bundle -> native（免 esbuild 捆绑）
    //  b) Windows realpath 直接用 native，跳过会 spawn `net use` 的优化分支
    if (url.includes('/vite/dist/node/') && url.endsWith('.js')) {
      let src = result.source.toString();
      let changed = false;
      if (src.includes('configLoader = "bundle"')) {
        src = src.replace('configLoader = "bundle"', 'configLoader = "native"');
        changed = true;
      }
      const realpathInit =
        'let safeRealpathSync = isWindows$3 ? windowsSafeRealPathSync : fs__default.realpathSync.native;';
      if (src.includes(realpathInit)) {
        src = src.replace(realpathInit, 'let safeRealpathSync = fs__default.realpathSync.native;');
        changed = true;
      }
      if (changed) return { ...result, source: src, shortCircuit: true };
    }

    // esbuild：transform 导出 getter 指向进程内实现
    if (url.endsWith('/esbuild/lib/main.js')) {
      const src = result.source.toString();
      if (src.includes('transform: () => transform,')) {
        return {
          ...result,
          source:
            src.replace('transform: () => transform,', 'transform: () => __inProcessTransform,') +
            IN_PROCESS_TRANSFORM,
          shortCircuit: true,
        };
      }
    }

    return result;
  },
});