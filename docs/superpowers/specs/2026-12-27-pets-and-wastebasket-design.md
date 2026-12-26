# Side B — 书桌小宠物（4画风全量）与俯视废纸篓交互设计规格

## 1. 目标与边界
在保持 Side B 暖纸书桌极简美学（白天燕麦亚麻 `#F3ECE1` / 黑夜深黑曜石 `#11100F`、零文字干扰主桌面）的前提下，新增两项高触感物理交互：
1. **便签删除 → 抛物线投入废纸篓 + 纸团累计溢出 + 单击俯视展开/拖出恢复 + 双击清空**；
2. **4 种画风全量可切换的书桌小宠物（暖墨线稿 / 极简剪影 / 暖色像素 / 纸片贴纸）× 4 种伙伴（橘白猫 / 小柴犬 / 圆团雀 / 垂耳兔）**，融合桌面陪伴与写印记解锁/喂食养成。

约束：纯静态前端零新增依赖（React 19 + TypeScript + Tailwind v4 + Lucide + Vitest），保留 `mark_journal_db` IndexedDB 结构不变（新增非破坏性读写函数以支持废纸篓无损恢复图片），新状态存于 `localStorage`。

---

## 2. 子系统 A：实体废纸篓、抛物线投递与俯视捞纸 (`src/lib/trash.ts` + `src/lib/db.ts` + `src/components/Wastebasket.tsx`)

### 2.1 数据模型与物理纯函数 (`src/lib/trash.ts` + `src/lib/db.ts`)
- `TrashedNote`: `{ entry: JournalEntry; ball: PaperBall; trashedAt: number }`
- `PaperBall`: `{ id: string; seed: number; tint: 'warm' | 'oat' | 'kraft'; rot: number; scale: number; createdAt: number }`
- `BASKET_CAPACITY = 6`（篓内最多叠放 6 颗可见纸团；第 7+ 颗滚落到篓外桌面）
- `MAX_VISIBLE_OVERFLOW = 8`（桌面最多渲染 8 颗溢出纸团避免遮挡正文）
- `TRASH_STORAGE_KEY = 'sideb-trash-items-v1'`
- `createPaperBall(id, now?)`：基于 `id` 确定性哈希生成 `seed / tint / rot / scale`。
- `layoutPaperBalls(balls)`：侧视废纸篓布局——前 6 颗 `zone: 'inside'` 叠放于 64×68 篓内；第 7+ 颗取最新最多 8 颗 `zone: 'overflow'` 散落于篓左侧 `x ∈ [-98, -18]`。
- `layoutTopDownBalls(balls, radius)`：俯视圆形废纸篓布局——基于黄金角/确定性抖动把纸团有机平铺在圆形篓底内（超过容量时外圈略贴近篓沿），保证每颗纸团都可被清晰点选与抓取。
- `sampleParabolicArc(start, end, t)`：二次贝塞尔抛物线，`t ∈ [0, 1]`，控制点抬高 `Math.max(110, Math.abs(end.x - start.x) * 0.36)` px，返回 `{ x, y, rot, scale }`。
- `isOutsideRim(dx, dy, rimRadius)`：判断拖动手势是否拖出圆形废纸篓口（`Math.hypot(dx, dy) > rimRadius`）。
- `loadTrashedNotes() / saveTrashedNotes(items)`：安全读写 `localStorage`（容错损坏 JSON / 配额异常）。
- `db.ts` 扩展：
  - `removeEntryOnly(id)`：仅从 `db.entries` 移出，保留图片 Blob 供废纸篓展开与拖出恢复；
  - `restoreEntryRecord(entry)`：`db.entries.put(entry)` 原样恢复条目；
  - `purgeEntryImages(entries)`：清空废纸篓时清理不再被 `db.entries` 引用的图片与封面 Blob。

### 2.2 桌面废纸篓与俯视舞台 (`src/components/Wastebasket.tsx`)
- **抛物线投入**：下拖删除 / 菜单删除 / `Delete` 键删除均捕获卡片 DOM 中心点 → 520ms 两段式动画（先揉皱成纸团 → 沿抛物线旋飞入右下角篓口）→ 篓身回弹颠簸；若总数 `> 6`，新纸团从篓口滚落左侧桌面。
- **下拖预热**：`CardStack` 下拖卡片时上报 `dragDeleteProgress`（0..1），废纸篓提前从右下角探出并微倾迎接，过阈值亮起陶土色提示。
- **层级感侧视 SVG 废纸篓**：后壁网线 → 篓内纸团层 → 前壁半透明竖肋与篓口环，左侧散落溢出纸团；当废纸篓有纸团时静静留在右下角，清空后优雅隐退。
- **单击 vs 双击废纸篓**：
  - **单击**（230ms 区分双击）：打开 **俯视废纸篓舞台**；
  - **双击**：直接播放倾倒清空动画（篓身轻倾 28°、纸团收缩消散），永久清理所有待删图片并清空废纸篓；
  - `Ctrl/⌘+Z`：即时恢复最近丢入的一条便签并弹出对应纸团。
- **俯视废纸篓舞台（Top-Down Inspector）**：
  - 深暖半透明遮罩 + 居中圆形俯视废纸篓（直径 `min(82vw, 340px)`，带暖墨金属/藤编圆环与内壁景深阴影）；
  - 篓内平铺全部纸团（可直观看到纸团堆叠）；
  - **单击任意纸团**：就地平滑展开为一张带极淡折痕纹理的可读便签卡（呈现日期、心情、照片缩略、正文、歌曲；再点收拢或点击展开卡外侧折回纸团）；
  - **拖出篓口外恢复**：按住任意纸团（或已展开便签）向圆环外拖动，越过圆环边界（`isOutsideRim`）时圆环柔亮提示、纸团舒展变大；松手即刻恢复该条目到 Side B 照片堆！未越界松手则弹簧回落篓内；
  - 按 `Esc` 或点击背景遮罩关闭俯视视图。

---

## 3. 子系统 B：4画风全量书桌小宠物 (`src/lib/pets.ts` + `PetSprites.tsx` + `DeskPets.tsx` + `PetNestPopover.tsx`)

### 3.1 数据模型与养成 (`src/lib/pets.ts`)
- **4 画风 (`PetStyle`)**：`'ink'`（暖墨线稿）、`'silhouette'`（极简剪影）、`'pixel'`（暖色像素）、`'sticker'`（纸片贴纸）
- **4 伙伴 (`PetSpecies`) & 解锁门槛**：
  - `'cat'` 橘白猫（`unlockAt: 0`）、`'shiba'` 小柴犬（`unlockAt: 1`）、`'bird'` 圆团雀（`unlockAt: 3`）、`'bunny'` 垂耳兔（`unlockAt: 6`）
- **状态 (`sideb-pets-v1`)**：`style`（默认 `'ink'`）、`activeIds`（默认 `['cat']`，可同时上桌 0–4 只）、`affection`（摸头 +1，喂零食 +3，每 5 点 1 颗心，0..5）、`snacks`（初始 5，每写 1 条印记 +2，上限 99）。
- **物理纯函数**：`stepPetWander`（走走停停、触边折返、永不越界）、`resolveLandingSurface`（拖动松手吸附记录框上沿或屏幕底部）。

### 3.2 4×4 精灵绘制与桌面互动 (`PetSprites.tsx` + `DeskPets.tsx` + `PetNestPopover.tsx` + `Header.tsx`)
- 完整 16 套（4 物种 × 4 画风）SVG/像素精灵，原生适配白天/黑夜配色，支持 `idle / walk / sleep / groove / happy / eat / drag` 七态。
- 桌面零文字：单击摸头弹跳飘心、拖动可放到记录框纸边或桌面底部、双击喂零食小跑去吃、订阅 `audioPlayer` 随黑胶摇摆、黑夜拉绳关灯蜷起来打盹、丢纸团时好奇张望。
- 顶栏右侧增加克制的单线 `PawPrint` 图标打开「小宠窝」Popover：顶部 4 画风切换胶囊、中部 4 伙伴实时缩略与上桌开关+亲密心数+解锁进度、底部小零食数与一键投喂。
