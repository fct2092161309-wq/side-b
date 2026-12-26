# Side B · B面 物理手感与微交互升级规范（Emil Design Engineering 标准）

## 1. 纯数学物理与 FLIP 引擎（`src/lib/motion.ts`，由 `ds-flash` 实现并单测）
- **2D 阻尼弹簧积分器**：
  - `SpringConfig { stiffness: number; damping: number; mass?: number; restDelta?: number; restSpeed?: number }`
  - 预设：`SPRING_CARD`（`stiffness: 320, damping: 28, mass: 1`，克制轻弹回位）、`SPRING_SNAPPY`（`stiffness: 420, damping: 32, mass: 1`）。
  - `stepSpring(state: { value: number; velocity: number }, target: number, dtSec: number, config: SpringConfig): { value: number; velocity: number; done: boolean }`（单步半隐式欧拉积分，`dtSec` 上限钳制到 `0.032s` 防切后台跳帧）。
  - `createSpring2D(onUpdate, onComplete?)`：基于 `requestAnimationFrame` 的**可随时打断（interruptible）** 2D 弹簧运行器，支持传入松手时的真实初速度 `(vx, vy)`，再次抓取时从当前 `(x, y)` 零跳变接管。
- **FLIP 几何计算**：
  - `RectLike { left: number; top: number; width: number; height: number }`
  - `computeFlipDelta(first: RectLike, last: RectLike): { dx: number; dy: number; sx: number; sy: number } | null`（计算从 `last` 逆推回 `first` 的位移与缩放比例，尺寸为 0 或差异 < 0.5px 时返回 `null`）。
- **自然物理辅助**：
  - `computeDragTorque(dx: number, grabOffsetYNorm: number, maxDeg?: number): number`（根据水平位移与抓点距卡片中心的纵向偏移产生自然力矩旋转，上限默认 `14deg`）。
  - `rubberBand(distance: number, maxRange: number, factor?: number): number`（双指捏合/越界软阻尼）。

## 2. 真实 FLIP 展开/收拢连续飞入动画（`App.tsx` + `CardStack.tsx`）
- 切换 `stack ⇄ spread` 前，收集当前视口内所有 `[data-flip-id]` 元素的 `getBoundingClientRect()` 存入 `Map<string, DOMRect>`（同时记录照片堆中心点作为未在堆中露出卡片的起源锚点）。
- 切换视图后在 `useLayoutEffect` 中：
  - 对每个匹配 `data-flip-id` 的新卡片，用 `computeFlipDelta(first, last)` 立刻施加逆向 `transform`（`transition: none`）；
  - 对 `stack → spread` 中原本藏在堆底（不在 `first` Map 中）的卡片，从堆中心锚点轻微缩放入场（带 `18ms` 递增轻错峰）；
  - 强制一次重排后，切回 `420ms cubic-bezier(0.22, 1, 0.36, 1)` 过渡到自然位，实现真正的“卡片从叠堆飞散铺桌、再聚拢飞回叠堆”。
- 严格遵循 `prefers-reduced-motion: reduce`（减弱动效下直接跳过 FLIP 瞬切）。

## 3. 可打断弹簧拖拽、真实抛卡与双指实时反馈（`CardStack.tsx`）
- 使用 `createSpring2D` 替代固定时长 CSS 回弹：
  - 松手未过阈值时，携带真实指针速度 `(vx, vy)` 按 `SPRING_CARD` 自然弹性回位；回弹途中若用户再次抓住卡片，立即 `stop()` 从当前坐标无缝接管，绝无跳闪。
  - 左右甩/拖翻卡时，顺着松手速度与抓点力矩（`computeDragTorque`）自然弧线飞出，同时下一张卡平滑弹簧前推就位。
  - 修复前卡入场短暂透字：入场动画保持实底高不透明度（`opacity: 1` 搭配 `transform` 与纸影进场），消除背卡文字透过前卡的鬼影。
  - 向上拖动时上方单线置顶 SVG 环位置微调（或随堆高安全避让），避免压到本月点阵圆点。
  - 触屏双指张开/捏合时提供**实时跟手缩放预演**（经 `rubberBand` 阻尼），松手过阈值直接顺接 FLIP 展开/收拢。

## 4. 细腻棉纸颗粒质感与克制触感打磨（`tokens.css` + `index.css` + 组件）
- 使用纯内联 SVG `feTurbulence`（零外链图片、零性能负担）为暖亚麻画布与棉纸卡片叠一层极克制的实体相纸颗粒（浅色 `opacity: 0.032`、深色 `opacity: 0.025`，`pointer-events: none`），配合卡片顶缘极细高光唇边（`inset 0 1px 0 var(--card-top-sheen)`）与更柔和的双层暖棕环境投影。
- 按钮与黑胶唱片胶囊补齐克制按压微沉反馈（`active:scale-[0.97]`），`DailyMoodBar` 圆珠切档时增加细腻弹性微震/缩放反馈。
