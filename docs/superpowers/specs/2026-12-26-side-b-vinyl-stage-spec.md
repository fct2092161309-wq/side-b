# Side B · B面 终版实施规范（占位词 + 正文自动识歌 + 左大黑胶/右便签舞台 + 真实 30s 试听）

> 严格落实 `advisor/side-b-vinyl-stage-and-auto-song-verdict.md` 与 `advisor/side-b-vinyl-stage-and-auto-song.opus-reply.md`。

## 1. 数据模型与后端/本地库扩展（Task 9a，`ds-flash`）
- `src/types/journal.ts`：
  - `SongAttachment` 扩展可选字段：`previewUrl?: string`（经 `normalizeExternalUrl` 清洗的 30s 试听流）、`coverImageId?: string`（缓存到 IndexedDB `images` 表的离线封面 ID）。
  - `JournalEntry` 扩展可选字段：`songDismissed?: boolean`（用户点过 `×` 时记住，再编辑不重复弹识别）。
- `src/lib/db.ts` & `src/lib/backup.ts`：
  - `sanitizeSongAttachment` 清洗 `previewUrl` 并保留合法非空 `coverImageId`；`createEntry` / `updateEntry` 支持读写 `songDismissed`；`deleteEntryPermanent` 删除条目时顺带清理 `entry.song?.coverImageId`；`backup.ts` 严格校验上述可选字段并保持 100% 兼容既有 109 项测试与旧版备份！

## 2. 分层正文自动识歌（`src/lib/song.ts`，Task 9a，`ds-flash`）
- `SongSuggestion` 新增 `previewUrl?: string`（取自 iTunes 返回的 `previewUrl`）。
- 归一化对比函数 `normalizeSongTitle(s: string): string`（去空白、去常见标点与括号副标，转小写，用于 L3 精确匹配）。
- `extractTextSongCandidate(text: string): TextSongCandidate | null`：
  - 保留 `detectMusicSharePaste` 为 **L1**（分享粘贴必认）；
  - **排斥规则（同一分句）**：
    - `《X》` 前 6 个非空字符内（不跨句号/换行/分号/叹号/问号）若含 `看|读|追|刷|电影|书|剧|综艺|展` → 排斥该 `《X》`；
    - 遇到 `听书|听播客|听课` → 跳过，绝不误触发“听”动词；
  - **L2 结构写法（离线/在线皆直认）**：按在正文中的首次出现位置匹配：`《歌名》\s*[-—–]\s*歌手`、`歌手《歌名》`、或独立行/分句中的 `歌名\s*[-—–]\s*歌手`（排除 URL、日期 `2026-12-26` 与纯数字）；
  - **L3 听歌动词 + 对象（仅在线完全相等匹配）**：命中 `在听|单曲循环|循环|听了|BGM|耳机里`（排除 `听书/听播客/听课`），后接 `《X》` 或紧邻 ≤12 字对象（截断至标点/空白/`和|然后|一整天|一晚上|一下午|一上午`）；
  - **L4 孤立 `《X》`**（既非 L2 又非 L3）：直接返回 `null`！
  - 只取正文**第一次合法命中**，后续忽略。
- `resolveTextSong(text: string, signal?: AbortSignal): Promise<{ song: SongAttachment; alternatives: SongAttachment[] } | null>`：
  - 若命中 L1 / L2：立即生成本地 `song`，在线查 iTunes（前 3 条作为 `alternatives`，命中同歌名自动补全 `coverUrl` / `previewUrl` / `url`，离线或失败仍返回本地 `song`！）；
  - 若命中 L3：调用 `searchSongsOnline`，仅当结果中存在 `normalizeSongTitle(r.title) === normalizeSongTitle(candidate.title)` 时返回匹配项与前 3 候选；离线或无精确匹配返回 `null`！
- `cacheCoverBlob(coverUrl: string): Promise<string | undefined>`：尽力 `fetch(coverUrl)` 存进 `saveStoredImage`（Blob），失败/CORS/离线静默返回 `undefined`。

## 3. 真唱机音频播放控制器（`src/lib/audio.ts`，Task 9a，`ds-flash`）
- `PlaybackPhase = 'idle' | 'spinning_up' | 'playing' | 'stopping'`
- `PlaybackSnapshot { entryId: string | null; phase: PlaybackPhase; error?: boolean }`
- 严格遵循真唱机启停序列：
  - `play(entryId: string, previewUrl: string)`:
    - 若正在播另一首，先停旧的；立刻进入 `spinning_up`（碟片转），`300ms` 后落臂切 `playing` 并播放 `HTMLAudioElement`；
    - 音频 `ended`（30 秒播完）自动切入 `stopping`（抬臂），`1200ms` 后归 `idle`；
    - 若离线或播放被浏览器拦截/报错，平滑 `stopping → idle` 不伪装播放。
  - `stop()` / `toggle(entryId, previewUrl)`:
    - 正在播放或起转时调用 → 立即暂停音频、切 `stopping`（抬臂 + 碟片 1.2s 减速），1200ms 后归 `idle`。
  - 提供 `subscribe(listener)` + `getSnapshot()` 供 React `useSyncExternalStore` 消费。

## 4. 零按钮记录框 + 左大黑胶/右便签沉浸舞台（Task 9b，`dsh` + `emil-design-eng`）
- **占位文案**：`Composer.tsx` 占位文案改为 **`随便写点，放进 B 面`**。
- **彻底删除 `♪` 按钮与选歌输入框**（`Composer.tsx` 左下角只留 `🖼` 图片图标）：
  - 主正文 `onPaste` 保留 L1 分享粘贴拦截（立即挂预览条并清噪音链接）；
  - 正文变化停手 `1200ms` 触发 `resolveTextSong`（若已有用户未移除的手动粘贴歌或本条已点过 `×` 则跳过；保存时若防抖尚未跑完也即时同步跑 L2 离线直认确保兜底写法 100% 不漏）；
  - 命中后底部柔和浮出零文字感微缩黑胶预览条（左侧封面图可点击在 `alternatives` 前 3 版本间循环切换，右侧 `×` 忽略并标记 `songDismissed: true`；正文原字原样保留）；保存时尽力调用 `cacheCoverBlob` 存入 `coverImageId`。
- **「左大黑胶 + 右便签纸」沉浸舞台（`src/components/VinylStageModal.tsx` [NEW]）**：
  - 点击卡片小黑胶即打开舞台（携带卡片小黑胶 `[data-vinyl-id]` 与卡片正文位置做 FLIP 共享元素飞入；便签晚黑胶 `80ms`；退场原路收回；减弱动效改 `150ms` 淡入淡出）。
  - **桌面构图**：居中无硬切比例——黑胶直径 `clamp(260px, 36vw, 440px)`，从方形专辑封套向右滑出约 `40%` 直径靠近右侧便签；便签宽约黑胶 `1.1x`（32–36 汉字/行）。
  - **真实黑胶工艺**：
    - 圆心标裁自专辑封面（优先读离线 `coverImageId` Blob，再回退 `coverUrl` 或暖标）+ `2%` 针孔；
    - 极淡同心 `repeating-radial-gradient` 沟槽；
    - **固定不转的 `conic-gradient` 斜角高光层**叠在旋转碟片之上；
    - `3px` 暖铜唱臂 + 圆形支点底座（`playing` 时落盘，`spinning_up`/`stopping`/`idle` 时抬起；`stopping` 时碟片 1.2s 减速停稳；离线或无 `previewUrl` 时碟片静止、唱臂收起）；
    - 点击大黑胶切换播放/暂停（有 `previewUrl` 且在线时真出声；下方极简歌名·歌手 + 可选 `↗` 外链）。
  - **棉纸便签纸**：底色 `var(--bg-surface)` + 棉纸颗粒 + 仅 `-0.6°` 微倾 + 右下微翘阴影 + 顶缘心情细色条（同记录框左缘语言）+ 最多 1 张 `+1.5°` 小相纸（点击看灯箱）；**双击便签**收回舞台并直接打开原卡 `EditModal`！
  - **遮罩与关闭**：暖色半透明底（~`0.72`，`backdrop-blur <= 8px`）；点空白 / `Esc` / 轻下拖关闭；
  - **移动端**：黑胶在上（~`38vh`），便签在下可滚；下滚便签时黑胶平滑收缩为 `~64px` 顶条；仅当便签 `scrollTop === 0` 时允许轻下拖关闭。
- **小黑胶同步规则（`SongPill.tsx`）**：
  - 严格遵守 **“转 = 在响”**：`phase` 驱动小黑胶起转/落臂/抬臂减速停下；退出大舞台时若仍在播放，原卡小黑胶继续转动且唱臂搭在碟上；无音频/暂停/离线一律静止。
