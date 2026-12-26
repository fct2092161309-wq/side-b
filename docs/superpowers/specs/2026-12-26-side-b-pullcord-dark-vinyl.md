# Side B · B面 视觉与触感精修规范：大半露出的大黑胶 + 台灯小拉绳 + 高级暖暗夜色盘

## 1. 放大后大黑胶露出一大半（`src/index.css` & `VinylStageModal.tsx`）
- 桌面端 `.stage-layout`：
  - `--vinyl-d: clamp(200px, min(27vw, 44vh), 340px);`
  - `.stage-vinyl-group { width: calc(var(--vinyl-d) * 1.66); height: var(--vinyl-d); }`
  - `.stage-disc { left: calc(var(--vinyl-d) * 0.64); }`（约 **64% 碟面**从封套滑出，完整露出圆心封面标、2% 针孔、同心沟槽与固定斜角高光）
  - `.stage-tonearm { left: calc(var(--vinyl-d) * 1.18); }`（暖铜唱臂优雅落于外露黑胶沟槽，绝不与右侧 `.stage-note` 重叠）
  - `.stage-track { max-width: calc(var(--vinyl-d) * 1.66); }`
- 进场双开动效（`VinylStageModal.tsx`）：`.stage-disc` 起始 `translateX(-54%)`，进场平滑滑出至 `translateX(0)`。
- 移动端（`max-width: 767px`）：`--vinyl-d: min(44vw, 21vh);`（`1.66 * 44vw ≈ 73vw` 居中舒展、零横向溢出）。

## 2. 台灯小拉绳主题开关（新增 `src/components/PullCordSwitch.tsx`，替换 `Header.tsx` 的日月图标）
- 嵌入顶栏右侧主题槽位，从顶栏上缘自然垂下（高度适配 `h-14` 顶栏，静止垂长约 `34px`，不遮挡下方内容）：
  - 上段：`1.5px` 垂直拉绳（顶栏上沿出发，拖动时实时平滑伸长）；
  - 底端：精致水滴/木珠拉坠（约 `11px×13px` 圆润拉珠，带极细金属环衔接，悬停微亮）。
- **点击 + 下拉双交互**：
  - **轻点**：拉珠向下轻拉 `10px` 并触发弹性回弹微晃，立即切换白天/黑夜；
  - **按住下拉**（`pointerdown` + `setPointerCapture` + `pointermove`）：拉绳随手向下平滑伸长，位移经 `rubberBand(dy, 40, 0.72)` 阻尼；下拉超过阈值 `18px` 时拉珠微亮提示已到档位并轻震 `navigator.vibrate?.(10)`，松手时切换主题并带阻尼弹簧回弹与极轻钟摆微晃；
  - **浅色态**：温润深咖绳 + 核桃木色拉珠；
  - **深色态**：暖古铜绳 + 柔和微发光的暖琥珀象牙拉珠（宛如深夜床头台灯开关的微弱暖光）；
  - 完整键盘无障碍（`Enter`/`Space`，准确 `aria-label`），严格遵循 `prefers-reduced-motion`（减弱动效时取消回弹微晃）。

## 3. 重调黑夜模式配色（`src/styles/tokens.css`、`src/index.css`、`index.html`）
告别沉闷混浊的暗棕泥感，升级为**丝绒暖黑曜石 + 烛光暖纸四层立体层级**：
- `index.html`：`html.dark { background: #11100f; }`
- `src/styles/tokens.css`（`html.dark`）：
  - `--bg-canvas: #11100f`（深邃丝绒暖夜，顶部柔和台灯暖光晕 `radial-gradient(120% 520px at 50% -160px, rgb(214 148 84 / 0.10) 0%, rgb(156 102 56 / 0.04) 46%, transparent 76%)`）
  - `--bg-composer: #191715`（聚焦时升至 `#211e1b`）
  - `--bg-stack-3: #181614`（严格亮于画布，不再比画布更暗！）
  - `--bg-stack-2: #1d1a17`
  - `--bg-stack-1: #23201c`
  - `--bg-surface: #292521`（Tier-1 前景主卡清晰浮出，配 `inset 0 1px 0 rgb(255 234 206 / 0.08)` 暖顶光唇边）
  - `--bg-subtle: #332e28`
  - `--border-hairline: #39332c`
  - `--border-focus: #8a7662`
  - `--text-primary: #f4ece1`（温润奶油白，高对比护眼）
  - `--text-secondary: #bfb2a3`
  - `--text-muted: #8c7f70`
  - `--accent-bg: #ede1d0`、`--accent-fg: #181512`
  - `--card-top-sheen: rgb(255 234 206 / 0.08)`
- **深色黑胶质感强化**（`src/index.css`）：
  - `html.dark .vinyl-disc-spin` 与 `html.dark .stage-disc-rotor` 改用更深邃的漆黑 `#0c0b0a` + 细腻暖银边缘反光（`inset 0 0 0 1px rgb(255 235 210 / 0.14)`），让黑胶在深色卡片上依然通透分明、绝不糊成一团。
