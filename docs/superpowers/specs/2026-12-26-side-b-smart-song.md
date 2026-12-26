# Side B · B面 智能选歌体验升级规范

## 1. 核心理念：3 个表单框 → 1 个智能框 + 粘贴自动识别 + 实时联想
用户绝不应该为了记一首歌而填“歌名 / 歌手 / 链接”三个表单框。

## 2. 纯逻辑模块（`src/lib/song.ts`，由 `ds-flash` 实现并单测）
### 数据模型扩展（完全向后兼容既有 88 项测试）
- `SongAttachment` 新增可选字段 `coverUrl?: string`（仅接受合法 `http(s)` URL，经 `normalizeExternalUrl` 清洗，纳入 `db.ts` 与 `backup.ts` 校验）。

### 核心函数
1. `parseSongInput(raw: string): SongAttachment | null`
   - 支持一键解析主流中文/国际音乐平台分享文案与随手输入：
     - **网易云音乐**：`分享周杰伦的单曲《夜曲》https://y.music.163.com/m/song?id=186016 (@网易云音乐)` → `{ title: '夜曲', artist: '周杰伦', url: 'https://y.music.163.com/m/song?id=186016' }`
     - **QQ 音乐 / 酷狗 / 酷我**：`周杰伦《晴天》https://c6.y.qq.com/... @QQ音乐`、`分享草东没有派对的歌曲《山海》 https://...` → 自动拆出 `title`、`artist`、`url`，自动剥离 `@网易云音乐`、`@QQ音乐`、`(@网易云音乐)`、`我正在听`、`分享...的单曲/歌曲` 等平台噪音文案；
     - **书名号格式**：`《山海》- 草东没有派对`、`草东没有派对《山海》`；
     - **分隔符手敲**：`夜曲 - 周杰伦`、`夜曲 — 周杰伦`、`夜曲 · 周杰伦`、`夜曲 / 周杰伦`（自动拆为 `title` + `artist`，同时提取文内 `http(s)://` 链接）；
     - **纯链接**：若粘贴纯 `http(s)://` 链接，尝试从 Apple Music 等路径可读段提取歌名，否则回退用域名/“单曲链接”作为 `title` 并保留 `url`；
     - **纯歌名**：仅敲 `晴天` → `{ title: '晴天' }`。
2. `detectMusicSharePaste(text: string): SongAttachment | null`
   - 专门用于主正文框 `onPaste` 自动拦截：仅当粘贴内容**明确具备音乐分享特征**（含常见音乐域名 `music.163.com` / `y.qq.com` / `qishui.douyin.com` / `open.spotify.com` / `music.apple.com` / `kugou.com` / `kuwo.cn`，或明确包含 `分享...单曲/歌曲` + `《...》`）时才返回解析结果，普通段落粘贴绝不误拦截！
3. `searchSongsOnline(query: string, signal?: AbortSignal): Promise<SongSuggestion[]>`
   - 使用免费免密、支持 CORS 的公开 Apple iTunes Search API：`https://itunes.apple.com/search?term=<q>&media=music&entity=song&limit=4&country=cn`；
   - 返回 `Array<{ title: string; artist: string; url?: string; coverUrl?: string }>`（`artworkUrl100` 可升级为 `200x200bb` 提升清晰度）；
   - 网络错误、非 200 或 Abort 时**静默返回 `[]`**，绝不抛错打断用户输入。
4. `getRecentSongs(entries: JournalEntry[], limit = 3): SongAttachment[]`
   - 从已有记录提取最近去重（按 `title + artist` 小写归一化）的 `limit` 首歌，方便单曲循环时一键复用。

## 3. UI 交互升级（`Composer.tsx` + `SongPill.tsx` + `App.tsx`，由 `dsh` 实现）
- **合并为 1 个智能输入框**：点 `♪` 展开单行输入条（占位 `歌名，或粘贴音乐分享`），彻底移除原来并排的 3 个文本框！
  - 输入为空且有近期听过的歌时，下方轻轻浮出最多 3 个极简历史歌名胶囊，点一下秒选；
  - 粘贴分享文案或敲 `夜曲 - 周杰伦` 时，立刻实时识别并在下方呈现一枚紧凑可移除的已识别黑胶胶囊预览（`● 夜曲 · 周杰伦 [×]`），回车或直接点 `记下` 即可保存；
  - 敲关键词（≥ 2 字符且非纯链接）防抖 `280ms` 请求 `searchSongsOnline`，在下拉轻列表里展示最多 4 条带微缩封面的候选歌曲，点一下即自动填满 `title`、`artist`、`coverUrl`、`url` 并收起输入框只留已选预览条；
  - **主正文框智能粘贴**：在正文区直接 `Ctrl+V` 贴入网易云/QQ音乐/Spotify/Apple Music 分享文案，自动把歌挂成黑胶附件并省去正文里的杂乱链接（用户无需先点 `♪`）。
- **实体黑胶封套支持真实专辑封面**（`SongPill.tsx`）：
  - 若 `song.coverUrl` 存在且加载成功，44×44px 方形唱片封套直接呈现真实专辑封面（叠一层极淡纸感柔光与细腻内描边，保持暖色协调）；若无封面或离线加载失败，无缝回退到原有的暖牛皮纸 `B` 压纹封套！
