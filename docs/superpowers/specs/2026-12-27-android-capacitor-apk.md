# Side B — Capacitor 安卓 App 打包与手机端原生细节规格

## 1. 接入目标
在保留现有纯静态 Web/GitHub Pages 零退化的前提下，通过已安装的 Capacitor 7（`capacitor.config.ts`、`src/lib/native.ts`）补齐安卓端原生体验，并配置 GitHub Actions 云端自动构建可直接下载安装的 `Side-B.apk`。

## 2. 原生体验接线
1. `index.html`：
   - `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />`
   - 新增 `<meta name="theme-color" content="#f3ece1" />`、`<meta name="mobile-web-app-capable" content="yes" />`、`<meta name="apple-mobile-web-app-capable" content="yes" />`
   - 内联首屏主题脚本同时更新 `meta[name="theme-color"]`（dark `#11100f` / light `#f3ece1`）。
2. `src/hooks/useTheme.ts`：
   - 挂载与 `theme` 变化时调用 `void syncNativeStatusBar(theme)`；
   - `toggleTheme` 调用 `hapticImpact('light')`。
3. `src/components/CardStack.tsx`：
   - 用 `hapticImpact('light')` 替换原 `navigator.vibrate?.(8)`。
4. `src/App.tsx`：
   - 接入 `registerAndroidBackButton`，按优先级消费返回键：
     `lightbox` 关闭 → `editing` 关闭 → `stageEntry` 关闭 → 若存在 `[role="dialog"]`（俯视废纸篓 / 小宠窝等）则派发 `new KeyboardEvent('keydown', { key: 'Escape' })` 关闭 → `searchOpen` 关闭 → `view === 'spread'` 时 `gather()` → 其余返回 `false` 温和退到后台。
   - `handleDelete` 调 `hapticImpact('medium')`，`handleTogglePin` 与 `handlePet` 调 `hapticImpact('light')`。
5. `src/index.css`：
   - 顶栏安全区适配 `padding-top: env(safe-area-inset-top)`，`.wastebasket` 底部适配 `env(safe-area-inset-bottom)` 避开安卓手势导航条。

## 3. 暖纸黑胶 App 图标与启动页 (`scripts/generate-app-icons.mjs`)
- 纯 Node 内置模块（`node:fs` + `node:zlib`，零第三方依赖），采用 2×2 或 4×4 超采样抗锯齿输出 5 张标准 PNG 到 `assets/`：
  - `assets/icon-only.png` (`1024×1024`)：燕麦纸底 `#F3ECE1` + 居中黑胶 `#2B2118` + 细暖白唱片纹路 + 陶土玫瑰中心贴标 `#C48078` + 中心孔 `#F3ECE1`
  - `assets/icon-foreground.png` (`1024×1024`)：透明背景，同款黑胶居中缩放至安卓自适应图标 66% 安全区内
  - `assets/icon-background.png` (`1024×1024`)：纯 `#F3ECE1`
  - `assets/splash.png` (`1200×1200`)：浅色 `#F3ECE1` 底 + 居中黑胶徽标
  - `assets/splash-dark.png` (`1200×1200`)：深色 `#11100F` 底 + 居中黑胶徽标（深色外圈柔和暖边）

## 4. GitHub Actions 云端自动出 APK (`.github/workflows/android-apk.yml`)
- 触发：`push` 到 `main` + `workflow_dispatch`，`permissions: { contents: write }`
- `ubuntu-latest`，`actions/setup-node@v4` (Node 22 + npm cache)，`actions/setup-java@v4` (Java 21, `distribution: 'temurin'`)
- 步骤：
  1. `npm ci` → `npm run build`
  2. `npx cap add android`
  3. `npx --yes @capacitor/assets@3 generate --android --iconBackgroundColor '#F3ECE1' --iconBackgroundColorDark '#11100F' --splashBackgroundColor '#F3ECE1' --splashBackgroundColorDark '#11100F'`
  4. `npx cap sync android`
  5. `cd android && chmod +x gradlew && ./gradlew assembleDebug`
  6. 复制 `android/app/build/outputs/apk/debug/app-debug.apk` 到 `Side-B.apk`
  7. `actions/upload-artifact@v4` 上传 `Side-B.apk`
  8. 用 `gh release`（带 `GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}`）更新/创建 tag `android-latest`（`--clobber`）直接挂载 `Side-B.apk`，便于手机浏览器免解压一键下载安装。
