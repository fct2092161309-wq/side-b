import type { JournalEntry, SongAttachment } from '../types/journal';
import { saveStoredImage } from './db';
import { normalizeExternalUrl } from './text';

export interface SongSuggestion {
  title: string;
  artist: string;
  url?: string;
  coverUrl?: string;
  previewUrl?: string;
}

/** http(s) 链接：允许中文路径段，遇到空白、引号、括号、书名号停止 */
const HTTP_URL_RE = /https?:\/\/[^\s<>"'()[\]{}（）【】《》]+/g;
const URL_TRAILING_PUNCT_RE = /[.,;:!?。，、；：！？#]+$/;
/** 非 http(s) / 不安全 scheme：解析前直接剔除 */
const UNSAFE_SCHEME_RE = /(?:javascript|vbscript|data|file|ftp):[^\s]+/gi;

const MUSIC_DOMAINS = [
  'music.163.com',
  'y.qq.com',
  'qishui.douyin.com',
  'open.spotify.com',
  'music.apple.com',
  'kugou.com',
  'kuwo.cn',
] as const;

const MUSIC_DOMAIN_RE = new RegExp(
  `(?:^|[^a-z0-9-])(?:[a-z0-9-]+\\.)*(?:${MUSIC_DOMAINS.map((domain) =>
    domain.replace(/\./g, '\\.'),
  ).join('|')})(?![a-z0-9-])`,
  'i',
);

/** 分享文案：分享周杰伦的单曲《夜曲》 / 我正在听周杰伦的《夜曲》 */
const SHARE_RE = /(?:分享|我正在听|我在听|正在听|来听)\s*(.*?)\s*《\s*([^》]+?)\s*》/;

const PLATFORM_SUFFIX_RE =
  /(?:^|[\s\-—–·\/|]+)[（(]?\s*(?:网易云音乐|QQ音乐|酷狗音乐|酷我音乐|汽水音乐|Spotify|Apple Music)\s*[）)]?\s*$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stripBookQuotes(value: string): string {
  return value
    .trim()
    .replace(/^《\s*/, '')
    .replace(/\s*》$/, '')
    .trim();
}

function cleanNoise(text: string): string {
  return text
    .replace(/[（(]\s*@[^()（）]*[)）]/g, ' ')
    .replace(/@[A-Za-z0-9_\u4e00-\u9fff]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanArtist(raw: string): string {
  let artist = cleanNoise(raw)
    .replace(PLATFORM_SUFFIX_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  artist = artist
    .replace(/^[-—–·\/|:：\s]+/, '')
    .replace(/[-—–·\/|:：\s]+$/, '');
  return stripBookQuotes(artist);
}

function cleanShareArtist(raw: string): string {
  const withoutRole = raw
    .trim()
    .replace(/的?\s*(?:单曲|歌曲|新歌|专辑|原曲|音乐)\s*$/, '')
    .replace(/的\s*$/, '');
  return cleanArtist(withoutRole);
}

/** 尝试从纯链接路径的可读段（如 Apple Music 的 /song/<slug>/<id>）提取歌名 */
function titleFromUrl(urlString: string): string | undefined {
  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    return undefined;
  }
  let segments: string[];
  try {
    segments = parsed.pathname
      .split('/')
      .filter(Boolean)
      .map((segment) => decodeURIComponent(segment));
  } catch {
    segments = parsed.pathname.split('/').filter(Boolean);
  }
  for (let i = 0; i < segments.length - 1; i += 1) {
    if (/^(?:song|songs|track|tracks|album|albums)$/i.test(segments[i])) {
      const candidate = segments[i + 1].trim();
      if (!candidate || /^\d+$/.test(candidate)) continue;
      // Spotify / QQ 等平台的纯 ID 段不是歌名
      if (/^[A-Za-z0-9]{16,}$/.test(candidate)) continue;
      const readable = candidate.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
      if (readable && /[\p{L}\p{N}]/u.test(readable)) return readable;
    }
  }
  return undefined;
}

export function parseSongInput(raw: string): SongAttachment | null {
  if (typeof raw !== 'string') return null;
  let text = raw.trim();
  if (!text) return null;

  // 先剔除不安全 / 非 http(s) 的类链接 scheme，避免污染歌名或歌手
  text = text.replace(UNSAFE_SCHEME_RE, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  let extractedUrl: string | undefined;
  const withoutUrls = text.replace(HTTP_URL_RE, (match) => {
    if (!extractedUrl) {
      const cleaned = match.replace(URL_TRAILING_PUNCT_RE, '');
      // 保留原始链接文本，仅用 normalizeExternalUrl 校验 http(s) 合法性
      if (normalizeExternalUrl(cleaned)) extractedUrl = cleaned;
    }
    return ' ';
  });

  const rest = cleanNoise(withoutUrls);
  let title = '';
  let artist = '';

  const shareMatch = rest.match(SHARE_RE);
  if (shareMatch) {
    title = stripBookQuotes(shareMatch[2]);
    artist = cleanShareArtist(shareMatch[1]);
  } else {
    const leadingBook = rest.match(/^《\s*([^》]+?)\s*》(.*)$/);
    if (leadingBook) {
      title = leadingBook[1].trim();
      const tail = leadingBook[2]
        .trim()
        .replace(/^(?:[-—–·\/|:：]\s*)+/, '')
        .trim();
      artist = cleanArtist(tail);
    } else {
      const bookWithArtist = rest.match(/^(.+?)\s*《\s*([^》]+?)\s*》(.*)$/);
      if (bookWithArtist) {
        artist = cleanArtist(bookWithArtist[1]);
        title = bookWithArtist[2].trim();
      } else {
        const separated = rest.match(/^(.+?)\s*[-—–·\/|]\s*(.+)$/);
        if (separated) {
          title = stripBookQuotes(separated[1]);
          artist = cleanArtist(separated[2]);
        } else {
          title = stripBookQuotes(rest);
        }
      }
    }
  }

  title = title.replace(/\s+/g, ' ').trim();

  if (!title) {
    if (!extractedUrl) return null;
    const fromUrl = titleFromUrl(extractedUrl);
    return { title: fromUrl ?? '单曲链接', url: extractedUrl };
  }
  if (!/[\p{L}\p{N}]/u.test(title)) return null;

  const song: SongAttachment = { title };
  if (artist) song.artist = artist;
  if (extractedUrl) song.url = extractedUrl;
  return song;
}

function hasMusicDomain(text: string): boolean {
  const urls = text.match(HTTP_URL_RE);
  if (urls && urls.length > 0) {
    for (const candidate of urls) {
      const normalized = normalizeExternalUrl(candidate.replace(URL_TRAILING_PUNCT_RE, ''));
      if (!normalized) continue;
      try {
        const host = new URL(normalized).hostname.toLowerCase();
        if (
          MUSIC_DOMAINS.some((domain) => host === domain || host.endsWith(`.${domain}`))
        ) {
          return true;
        }
      } catch {
        // 忽略无法解析的链接
      }
    }
    return false;
  }
  return MUSIC_DOMAIN_RE.test(text);
}

export function detectMusicSharePaste(text: string): SongAttachment | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed) return null;
  const hasSharePhrase =
    /分享[^\n]{0,40}?(?:单曲|歌曲)[^\n]{0,10}?《[^》]+》/.test(trimmed) ||
    /分享[^\n]{0,40}?《[^》]+》[^\n]{0,10}?(?:单曲|歌曲)/.test(trimmed);
  if (!hasMusicDomain(trimmed) && !hasSharePhrase) return null;
  return parseSongInput(trimmed);
}

export type SongCandidateLayer = 'L1' | 'L2' | 'L3';

export interface TextSongCandidate {
  layer: SongCandidateLayer;
  title: string;
  artist?: string;
  url?: string;
  /** 对象由《》包裹（离线/未收录时允许回退为本地歌名） */
  quoted?: boolean;
  /** 兼容别名（不可枚举，不参与 toEqual） */
  source?: SongCandidateLayer;
  /** 兼容别名（不可枚举，不参与 toEqual） */
  level?: 1 | 2 | 3;
}

export interface ResolvedTextSong {
  song: SongAttachment;
  alternatives: SongAttachment[];
}

const CLAUSE_BOUNDARY_RE = /[。！？!?；;\n]/;
const SENTENCE_SPLIT_RE = /[。！？!?；;，,\n：:]/;
const BOOK_EXCLUSION_RE = /[看读追刷]|电影|综艺|书|剧|展|听书|听播客|听课/;
const LISTEN_EXCLUDED_RE = /听书|听播客|听课/g;
const L3_VERB_SOURCE =
  '单曲循环|正在听|在听|听了|听着|听完|听到|想听|要听|听一首|放着|在放|正在放|播放|循环|BGM|耳机里';
const NON_ARTIST_RE =
  /(?:一首|这首|那首|歌曲|单曲|新歌|专辑|分享|推荐|喜欢|电影|综艺|书|剧|循环|在听|听了|想听|要听|听到|听说|正在听|耳机|bgm|看了|读了|追了|刷了|在读|在看|在追|在刷|今天|昨天|今晚|昨晚|最近|早上|上午|下午|晚上|刚才|刚刚|突然|忽然|想到|想起|关于|写着|写了|写|播放|在放|放着|打开|搜索|搜|找)/i;

function hasContentChars(value: string): boolean {
  return /[\p{L}\p{N}]/u.test(value);
}

function hasLetter(value: string): boolean {
  return /\p{L}/u.test(value);
}

/** 繁→简折叠表：每项「繁体简体」两字一组，覆盖歌名常见繁体字 */
const TRAD_TO_SIMP_PAIRS = `
愛爱 礙碍 靄霭 骯肮 襖袄 奧奥 罷罢 擺摆 敗败 辦办 幫帮 綁绑 鎊镑 謗谤 剝剥 鮑鲍
寶宝 報报 備备 憊惫 輩辈 幣币 閉闭 畢毕 斃毙 邊边 變变 辯辩 辮辫 標标 錶表 別别
賓宾 濱滨 繽缤 餅饼 補补 參参 蠶蚕 殘残 慘惨 燦灿 倉仓 蒼苍 艙舱 層层 廁厕 側侧
測测 惻恻 摻掺 攙搀 讒谗 饞馋 纏缠 產产 鏟铲 顫颤 場场 嘗尝 長长 償偿 腸肠 廠厂
暢畅 鈔钞 車车 徹彻 塵尘 陳陈 襯衬 稱称 懲惩 癡痴 遲迟 齒齿 衝冲 蟲虫 寵宠 銃铳
籌筹 綢绸 躊踌 櫥橱 廚厨 鋤锄 雛雏 礎础 儲储 處处 觸触 傳传 瘡疮 闖闯 創创 錘锤
純纯 綽绰 詞词 辭辞 賜赐 聰聪 蔥葱 從从 叢丛 湊凑 竄窜 錯错 達达 帶带 貸贷 擔担
單单 膽胆 彈弹 當当 擋挡 黨党 蕩荡 檔档 搗捣 島岛 導导 盜盗 燈灯 鄧邓 敵敌 滌涤
遞递 締缔 點点 墊垫 電电 澱淀 釣钓 調调 疊叠 釘钉 頂顶 訂订 東东 動动 凍冻 鬥斗
獨独 讀读 賭赌 鍛锻 斷断 緞缎 隊队 對对 噸吨 鈍钝 頓顿 奪夺 墮堕 鵝鹅 額额 惡恶
餓饿 兒儿 爾尔 餌饵 貳贰 發发 罰罚 閥阀 髮发 煩烦 範范 販贩 飯饭 訪访 紡纺 飛飞
廢废 費费 紛纷 墳坟 憤愤 糞粪 豐丰 風风 瘋疯 鋒锋 馮冯 縫缝 諷讽 鳳凤 膚肤 輻辐
撫抚 輔辅 賦赋 復复 複复 負负 訃讣 婦妇 縛缚 該该 蓋盖 幹干 乾干 趕赶 稈秆 剛刚
綱纲 鋼钢 崗岗 鎬镐 擱搁 鴿鸽 閣阁 個个 給给 龔龚 宮宫 鞏巩 貢贡 溝沟 構构 購购
夠够 顧顾 僱雇 剮剐 掛挂 關关 觀观 館馆 慣惯 貫贯 廣广 規规 歸归 龜龟 閨闺 軌轨
滾滚 鍋锅 國国 過过 駭骇 韓韩 漢汉 號号 賀贺 鶴鹤 轟轰 鴻鸿 紅红 後后 壺壶 護护
滬沪 戶户 華华 畫画 劃划 話话 懷怀 壞坏 歡欢 環环 還还 緩缓 換换 喚唤 謊谎 揮挥
輝辉 毀毁 賄贿 匯汇 會会 諱讳 誨诲 繪绘 葷荤 渾浑 夥伙 貨货 禍祸 獲获 穫获 擊击
機机 積积 飢饥 譏讥 雞鸡 級级 極极 擠挤 薺荠 計计 記记 際际 濟济 繼继 紀纪 夾夹
價价 駕驾 殲歼 監监 堅坚 箋笺 間间 艱艰 檢检 鹼碱 揀拣 撿捡 簡简 儉俭 減减 薦荐
賤贱 見见 鍵键 艦舰 劍剑 餞饯 漸渐 濺溅 將将 漿浆 獎奖 講讲 醬酱 膠胶 澆浇 驕骄
嬌娇 攪搅 繳缴 絞绞 轎轿 較较 階阶 節节 潔洁 結结 屆届 緊紧 謹谨 進进 晉晋 燼烬
盡尽 儘尽 勁劲 荊荆 莖茎 經经 鏡镜 競竞 淨净 糾纠 舊旧 廄厩 駒驹 舉举 據据 鋸锯
懼惧 劇剧 鵑鹃 絹绢 訣诀 絕绝 鈞钧 軍军 駿骏 開开 凱凯 顆颗 殼壳 課课 墾垦 懇恳
摳抠 庫库 褲裤 誇夸 塊块 寬宽 礦矿 曠旷 況况 虧亏 巋岿 窺窥 潰溃 擴扩 闊阔 蠟蜡
臘腊 來来 賴赖 蘭兰 攔拦 欄栏 爛烂 濫滥 撈捞 勞劳 澇涝 樂乐 壘垒 類类 淚泪 籬篱
離离 裡里 裏里 禮礼 麗丽 勵励 厲厉 歷历 曆历 瀝沥 隸隶 倆俩 聯联 連连 蓮莲 憐怜
簾帘 斂敛 臉脸 練练 煉炼 戀恋 鏈链 糧粮 涼凉 兩两 輛辆 諒谅 療疗 遼辽 獵猎 臨临
鄰邻 鱗鳞 靈灵 嶺岭 領领 鈴铃 齡龄 瀏浏 劉刘 龍龙 聾聋 籠笼 壟垄 攏拢 樓楼 盧卢
蘆芦 顱颅 爐炉 虜虏 魯鲁 擼撸 錄录 陸陆 驢驴 呂吕 鋁铝 侶侣 屢屡 縷缕 慮虑 濾滤
綠绿 攣挛 巒峦 攬揽 纜缆 亂乱 倫伦 掄抡 輪轮 論论 傑杰 張张 趙赵 鄭郑 黃黄 澤泽 譚谭 鍾钟 瑋玮 蘿萝 邏逻 鑼锣 騾骡 羅罗 絡络 媽妈
瑪玛 碼码 螞蚂 馬马 罵骂 嗎吗 買买 麥麦 賣卖 邁迈 脈脉 饅馒 蠻蛮 滿满 貓猫 錨锚
鉚铆 貿贸 麼么 麽么 沒没 黴霉 門门 悶闷 們们 夢梦 謎谜 彌弥 覓觅 綿绵 麵面 麪面
廟庙 滅灭 憫悯 閩闽 鳴鸣 銘铭 謬谬 謀谋 畝亩 鉬钼 納纳 鈉钠 難难 撓挠 腦脑 惱恼
鬧闹 內内 餒馁 膩腻 擬拟 釀酿 鳥鸟 聶聂 鎳镍 寧宁 擰拧 濘泞 紐纽 農农 濃浓 膿脓
瘧疟 諾诺 歐欧 鷗鸥 嘔呕 毆殴 慪怄 漚沤 盤盘 龐庞 賠赔 噴喷 鵬鹏 騙骗 飄飘 頻频
貧贫 蘋苹 憑凭 評评 潑泼 鋪铺 撲扑 僕仆 樸朴 譜谱 齊齐 騎骑 豈岂 啟启 氣气 棄弃
遷迁 簽签 籤签 謙谦 錢钱 鉗钳 潛潜 淺浅 譴谴 槍枪 嗆呛 牆墙 強强 搶抢 橋桥 喬乔
僑侨 翹翘 竊窃 親亲 欽钦 輕轻 氫氢 傾倾 頃顷 請请 慶庆 瓊琼 窮穷 趨趋 區区 驅驱
軀躯 齲龋 權权 勸劝 卻却 鵲鹊 確确 讓让 饒饶 擾扰 繞绕 熱热 認认 紉纫 韌韧 榮荣
絨绒 軟软 銳锐 閏闰 灑洒 薩萨 賽赛 傘伞 喪丧 騷骚 掃扫 澀涩 殺杀 紗纱 曬晒 刪删
閃闪 陝陕 贍赡 傷伤 賞赏 燒烧 紹绍 賒赊 攝摄 設设 紳绅 審审 瀋沈 腎肾 滲渗 聲声
繩绳 勝胜 師师 獅狮 濕湿 詩诗 屍尸 時时 蝕蚀 實实 識识 駛驶 勢势 適适 釋释 飾饰
視视 試试 壽寿 獸兽 樞枢 輸输 書书 贖赎 屬属 術术 樹树 豎竖 數数 帥帅 雙双 誰谁
稅税 順顺 說说 碩硕 爍烁 絲丝 飼饲 鬆松 頌颂 訟讼 蘇苏 訴诉 肅肃 雖虽 隨随 歲岁
孫孙 損损 縮缩 瑣琐 鎖锁 臺台 檯台 颱台 態态 攤摊 貪贪 癱瘫 灘滩 壇坛 罈坛 談谈
嘆叹 歎叹 湯汤 燙烫 濤涛 騰腾 謄誊 體体 屜屉 條条 貼贴 鐵铁 廳厅 聽听 銅铜 統统
頭头 圖图 塗涂 團团 頹颓 蛻蜕 脫脱 鴕鸵 駝驼 橢椭 襪袜 彎弯 灣湾 頑顽 萬万 網网
韋韦 違违 圍围 為为 爲为 維维 偉伟 偽伪 僞伪 緯纬 謂谓 衛卫 溫温 聞闻 紋纹 穩稳
問问 甕瓮 撾挝 蝸蜗 渦涡 窩窝 臥卧 嗚呜 烏乌 誣诬 無无 蕪芜 吳吴 塢坞 霧雾 務务
誤误 犧牺 襲袭 習习 銑铣 戲戏 細细 蝦虾 轄辖 峽峡 狹狭 廈厦 嚇吓 鮮鲜 纖纤 鹹咸
賢贤 銜衔 閑闲 閒闲 顯显 險险 現现 縣县 獻献 鄉乡 詳详 響响 項项 蕭萧 銷销 曉晓
嘯啸 協协 挾挟 攜携 脅胁 諧谐 寫写 瀉泻 謝谢 鋅锌 釁衅 興兴 洶汹 鏽锈 繡绣 虛虚
噓嘘 鬚须 須须 許许 敘叙 緒绪 續续 軒轩 懸悬 選选 癬癣 絢绚 學学 詢询 尋寻 馴驯
訓训 訊讯 遜逊 壓压 鴉鸦 鴨鸭 啞哑 亞亚 訝讶 煙烟 菸烟 鹽盐 嚴严 顏颜 閻阎 豔艳
艷艳 厭厌 硯砚 彥彦 諺谚 驗验 鴦鸯 楊杨 揚扬 瘍疡 陽阳 癢痒 養养 樣样 謠谣 搖摇
遙遥 瑤瑶 藥药 爺爷 頁页 業业 葉叶 醫医 儀仪 遺遗 蟻蚁 義义 議议 誼谊 譯译 異异
億亿 憶忆 藝艺 陰阴 銀银 飲饮 隱隐 櫻樱 嬰婴 鷹鹰 應应 營营 蠅蝇 贏赢 穎颖 喲哟
擁拥 傭佣 踴踊 憂忧 優优 郵邮 鈾铀 猶犹 遊游 於于 與与 嶼屿 語语 禦御 獄狱 預预
譽誉 淵渊 轅辕 園园 員员 圓圆 緣缘 遠远 願愿 約约 躍跃 鑰钥 嶽岳 粵粤 雲云 運运
蘊蕴 韻韵 雜杂 災灾 載载 攢攒 暫暂 贊赞 讚赞 髒脏 臟脏 贓赃 鑿凿 棗枣 竈灶 澤泽
賊贼 贈赠 紮扎 軋轧 鍘铡 閘闸 詐诈 齋斋 債债 氈毡 盞盏 斬斩 嶄崭 棧栈 戰战 綻绽
張张 漲涨 帳帐 賬账 脹胀 趙赵 蟄蛰 轍辙 鍺锗 這这 貞贞 針针 偵侦 診诊 鎮镇 陣阵
掙挣 睜睁 猙狰 爭争 幀帧 鄭郑 證证 織织 職职 執执 紙纸 摯挚 擲掷 質质 滯滞 鍾钟
鐘钟 終终 種种 腫肿 眾众 衆众 謅诌 軸轴 皺皱 晝昼 驟骤 豬猪 諸诸 誅诛 燭烛 矚瞩
囑嘱 貯贮 鑄铸 築筑 註注 駐驻 專专 磚砖 轉转 賺赚 樁桩 莊庄 裝装 妝妆 壯壮 狀状
錐锥 贅赘 墜坠 綴缀 諄谆 準准 濁浊 茲兹 資资 漬渍 綜综 總总 縱纵 鄒邹 組组 鑽钻
隻只 闆板 係系 繫系 穀谷 傢家 醜丑 牽牵 瞞瞒 穢秽 囉啰 嘍喽 唄呗 嘰叽 嘮唠 嘖啧
嘩哗 鬢鬓 鱷鳄 鸚鹦 鵡鹉 鴛鸳 鷺鹭 鸝鹂 鶯莺 妳你 牠它 喫吃 錫锡 藉借 颳刮 颶飓
恆恒 驚惊 鬍胡 鬱郁 顛颠 癲癫 巔巅 癇痫 頸颈 頰颊 頒颁 頗颇 題题 飽饱 餃饺 餡馅
饋馈 餘余 馭驭 馳驰 駁驳 駱骆 驛驿 驍骁 驥骥 驪骊 佔占 靂雳 韜韬 蹤踪 洩泄 兇凶
佇伫 躑踯 蹌跄 蹣蹒 躡蹑 躋跻 蹺跷 軼轶 軻轲 軾轼 輒辄 輟辍 輯辑 輾辗 輿舆
並并 併并 徵征 嚮向 腳脚 跡迹 蹟迹 踐践 簷檐 祕秘 昇升 瑋玮 瀧泷 詠咏 譚谭 葦苇
樺桦 嫻娴 黃黄
`;

const TRAD_TO_SIMP_MAP: ReadonlyMap<string, string> = (() => {
  const map = new Map<string, string>();
  for (const pair of TRAD_TO_SIMP_PAIRS.split(/\s+/)) {
    const chars = Array.from(pair);
    if (chars.length === 2) map.set(chars[0], chars[1]);
  }
  return map;
})();

/** 歌名归一化：去括号副标、繁转简、去空白常见标点并转小写，用于 L3 精确匹配 */
export function normalizeSongTitle(s: string): string {
  if (typeof s !== 'string') return '';
  let value = s.trim();
  const bracketRe =
    /[（(【\[〔{〈「『][^（()）【\[\]】〔〕{}〈〉「」『』]*[）)】\]〕}〉」』]/g;
  let previous = '';
  while (value !== previous) {
    previous = value;
    value = value.replace(bracketRe, '');
  }
  const folded = value.replace(/[\u3400-\u9fff]/g, (ch) => TRAD_TO_SIMP_MAP.get(ch) ?? ch);
  return folded
    .toLowerCase()
    .replace(/[\s\u3000]+/g, '')
    .replace(
      /[《》〈〉「」『』"'“”‘’·•.,，。、;；:：!！?？\-—–_~～…/\\|()（）\[\]【】{}]/g,
      '',
    );
}

function findClauseStart(text: string, index: number, boundaryRe: RegExp): number {
  let start = index;
  while (start > 0 && !boundaryRe.test(text[start - 1])) start -= 1;
  return start;
}

/** 《X》前 6 个非空字符（同分句、不跨句号/换行/分号/叹号/问号）出现观看类词则排斥 */
function isExcludedBookTitle(text: string, bookIndex: number): boolean {
  const start = findClauseStart(text, bookIndex, CLAUSE_BOUNDARY_RE);
  const prefix = Array.from(text.slice(start, bookIndex).replace(/\s+/g, ''));
  const lastSix = prefix.slice(-6).join('');
  return BOOK_EXCLUSION_RE.test(lastSix);
}

function normalizeAutoArtist(raw: string): string | undefined {
  const artist = cleanNoise(raw)
    .replace(PLATFORM_SUFFIX_RE, ' ')
    .replace(/^[\s\-—–·\/|:：,，、]+/, '')
    .replace(/[\s\-—–·\/|:：,，、。！？!?]+$/, '')
    .replace(/(?:的)?\s*(?:单曲|歌曲|新歌|专辑|原曲|音乐)\s*$/, '')
    .replace(/的\s*$/, '')
    .trim();
  if (!artist) return undefined;
  if (/[《》\n]/.test(artist)) return undefined;
  if (/https?:\/\/|www\./i.test(artist)) return undefined;
  if (Array.from(artist).length > 30) return undefined;
  if (!hasContentChars(artist) || !hasLetter(artist)) return undefined;
  if (NON_ARTIST_RE.test(artist)) return undefined;
  if (
    /(?:在|了|着|过|把|被|和|与|跟|就|也|都|还|完|起|到|听|看|读|追|刷|写|想|要|说|唱|哼|放|找|搜|问|叫)$/.test(
      artist,
    )
  ) {
    return undefined;
  }
  if (/^(?:我|你|他|她|它)$/.test(artist)) return undefined;
  return artist;
}

function artistFromPrefix(rawPrefix: string): string | undefined {
  let seg = rawPrefix.replace(/听书|听播客|听课/g, ' ').trim();
  if (!seg) return undefined;
  const lastClose = seg.lastIndexOf('》');
  if (lastClose >= 0) seg = seg.slice(lastClose + 1);
  const markerRe = new RegExp(
    `${L3_VERB_SOURCE}|分享|推荐|喜欢|听`,
    'gi',
  );
  let lastEnd = -1;
  for (const matched of seg.matchAll(markerRe)) {
    if (matched.index !== undefined) lastEnd = matched.index + matched[0].length;
  }
  if (lastEnd > 0) {
    const tail = seg.slice(lastEnd).replace(/^[\s:：,，、]+/, '');
    if (tail) seg = tail;
  }
  seg = seg.replace(/^[\s:：,，、]+/, '').trim();
  return normalizeAutoArtist(seg);
}

interface TextClause {
  text: string;
  start: number;
}

function splitIntoClauses(text: string): TextClause[] {
  const clauses: TextClause[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    if (SENTENCE_SPLIT_RE.test(text[i])) {
      if (i > start) clauses.push({ text: text.slice(start, i), start });
      start = i + 1;
    }
  }
  if (start < text.length) clauses.push({ text: text.slice(start), start });
  return clauses;
}

interface PositionedCandidate {
  index: number;
  candidate: TextSongCandidate;
}

function collectBookStructureCandidates(text: string): PositionedCandidate[] {
  const out: PositionedCandidate[] = [];
  const bookRe = /《\s*([^》\n]+?)\s*》/g;
  let match: RegExpExecArray | null;
  while ((match = bookRe.exec(text)) !== null) {
    const title = match[1].trim();
    if (!hasContentChars(title)) continue;
    const openIndex = match.index;
    const closeEnd = openIndex + match[0].length;
    if (isExcludedBookTitle(text, openIndex)) continue;
    const afterMatch = /^\s*[-—–]\s*([^\n。！？!?；;，,]+)/.exec(
      text.slice(closeEnd),
    );
    if (afterMatch) {
      const artist = normalizeAutoArtist(afterMatch[1]);
      if (artist) {
        out.push({ index: openIndex, candidate: { layer: 'L2', title, artist } });
        continue;
      }
    }
    const clauseStart = findClauseStart(text, openIndex, SENTENCE_SPLIT_RE);
    const artist = artistFromPrefix(text.slice(clauseStart, openIndex));
    if (artist) {
      out.push({ index: openIndex, candidate: { layer: 'L2', title, artist } });
    }
  }
  return out;
}

function collectPlainStructureCandidates(text: string): PositionedCandidate[] {
  const out: PositionedCandidate[] = [];
  const withoutUrls = text.replace(/https?:\/\/[^\s]+/gi, (match) =>
    ' '.repeat(match.length),
  );
  for (const clause of splitIntoClauses(withoutUrls)) {
    const raw = clause.text;
    const seg = raw.trim();
    if (!seg) continue;
    if (seg.includes('《') || seg.includes('》')) continue;
    if (/https?:\/\/|www\./i.test(seg)) continue;
    if (/^\d{4}\s*[-—–/]\s*\d{1,2}(?:[-—–/]\s*\d{1,2})?/.test(seg)) continue;
    if (/^\d{1,2}[:：]\d{2}\s*[-—–]\s*\d{1,2}[:：]\d{2}/.test(seg)) continue;
    const sepMatch = /^(.+?)\s*[-—–]\s*(.+)$/.exec(seg);
    if (!sepMatch) continue;
    const title = stripBookQuotes(sepMatch[1]).trim();
    const artist = normalizeAutoArtist(sepMatch[2]);
    if (!title || !artist) continue;
    if (!hasLetter(title)) continue;
    if (Array.from(title).length > 60) continue;
    const offset = raw.indexOf(sepMatch[1]);
    out.push({
      index: clause.start + Math.max(0, offset),
      candidate: { layer: 'L2', title, artist },
    });
  }
  return out;
}

function extractVerbCandidate(text: string): PositionedCandidate | undefined {
  const masked = text.replace(LISTEN_EXCLUDED_RE, (match) => ' '.repeat(match.length));
  const verbRe = new RegExp(L3_VERB_SOURCE, 'gi');
  const verbPrefixRe = new RegExp(`^(?:${L3_VERB_SOURCE})`, 'i');
  const quantifierRe = /^(?:一|这|那)?首(?:歌)?(?:叫)?/;
  let match: RegExpExecArray | null;
  while ((match = verbRe.exec(masked)) !== null) {
    let cursor = match.index + match[0].length;
    while (cursor < masked.length && /[\s:：是着过了]/.test(masked[cursor])) cursor += 1;
    const quantifier = quantifierRe.exec(masked.slice(cursor));
    if (quantifier) {
      cursor += quantifier[0].length;
      while (cursor < masked.length && /[\s:：是着过了]/.test(masked[cursor])) cursor += 1;
    }
    if (cursor >= masked.length) continue;
    if (verbPrefixRe.test(masked.slice(cursor))) continue;
    if (masked[cursor] === '《') {
      const close = masked.indexOf('》', cursor + 1);
      if (close === -1) continue;
      const title = masked.slice(cursor + 1, close).trim();
      if (!hasContentChars(title)) continue;
      if (isExcludedBookTitle(masked, cursor)) continue;
      return { index: match.index, candidate: { layer: 'L3', title, quoted: true } };
    }
    const chars: string[] = [];
    let pos = cursor;
    while (pos < masked.length && chars.length < 12) {
      const remaining = masked.slice(pos);
      if (/^(?:https?:\/\/|www\.)/i.test(remaining)) break;
      if (/^(?:然后|一整天|一晚上|一下午|一上午|和)/.test(remaining)) break;
      const ch = String.fromCodePoint(remaining.codePointAt(0) ?? 0);
      if (/[\s，,。.!！?？;；:：、《》()（）【】\[\]{}"'“”‘’]/.test(ch)) break;
      chars.push(ch);
      pos += ch.length;
    }
    const title = chars.join('').trim();
    if (!title || !hasContentChars(title)) continue;
    // 形如「在听周杰伦的《晴天》」：对象其实是歌手前缀，交给 L2 结构写法解析
    if (pos < masked.length && masked[pos] === '《') continue;
    if (/^(?:书|播客|课)$/.test(title)) continue;
    return { index: match.index, candidate: { layer: 'L3', title } };
  }
  return undefined;
}

/** Fallback A：未被观看/阅读类语境排斥的《X》作为 L3 候选（需在线精确匹配） */
function extractLooseBookCandidate(
  text: string,
): TextSongCandidate | undefined {
  const bookRe = /《\s*([^》\n]+?)\s*》/g;
  let match: RegExpExecArray | null;
  while ((match = bookRe.exec(text)) !== null) {
    const title = match[1].trim();
    if (!hasContentChars(title)) continue;
    if (isExcludedBookTitle(text, match.index)) continue;
    return { layer: 'L3', title };
  }
  return undefined;
}

const FALLBACK_PROSE_PREFIX_RE =
  /^(?:今天|昨天|明天|刚|看完|看了|在看|读完|读了|在读|买了|吃了|去了|睡了|起床|上班|下班|开会|打卡|听书|听播客|听课)/;
const FALLBACK_SENTENCE_PUNCT_RE = /[。！？!?；;，,]/;
const FALLBACK_DATE_RE =
  /^(?:\d{4}\s*[-—–/.]\s*\d{1,2}|\d{1,2}\s*[-—–/.]\s*\d{1,2}|\d{1,2}[:：]\d{2}|\d{4}\s*年\s*\d{1,2}\s*月(?:\s*\d{1,2}\s*[日号])?|\d{1,2}\s*月\s*\d{1,2}\s*[日号])/;
const FALLBACK_URL_RE = /https?:\/\/|www\./i;
const FALLBACK_EXCLUDED_LISTEN_RE = /听书|听播客|听课/;

/** Fallback B：独立短行裸歌名 / 「歌手 歌名」 */
function extractStandaloneLineCandidate(
  text: string,
): TextSongCandidate | undefined {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const charCount = Array.from(line).length;
    if (charCount > 18) continue;
    if (!hasLetter(line)) continue;
    if (FALLBACK_URL_RE.test(line)) continue;
    if (FALLBACK_DATE_RE.test(line)) continue;
    if (/^#/.test(line)) continue;
    if (FALLBACK_SENTENCE_PUNCT_RE.test(line)) continue;
    if (FALLBACK_PROSE_PREFIX_RE.test(line)) continue;
    if (/[《》]/.test(line)) continue;
    if (FALLBACK_EXCLUDED_LISTEN_RE.test(line)) continue;
    return { layer: 'L3', title: line };
  }
  return undefined;
}

function finalizeCandidate(candidate: TextSongCandidate): TextSongCandidate {
  const level = candidate.layer === 'L1' ? 1 : candidate.layer === 'L2' ? 2 : 3;
  Object.defineProperties(candidate, {
    source: { value: candidate.layer, enumerable: false },
    level: { value: level, enumerable: false },
  });
  return candidate;
}

/**
 * 分层正文自动识歌：
 * L1 分享粘贴必认；L2 结构写法直认；L3 听歌动词 + 对象（需在线精确匹配）；
 * L4 孤立《X》不自动挂。只取正文第一次合法命中。
 */
export function extractTextSongCandidate(
  text: string,
): TextSongCandidate | null {
  if (typeof text !== 'string') return null;
  if (!text.trim()) return null;

  const shared = detectMusicSharePaste(text);
  if (shared) {
    const candidate: TextSongCandidate = { layer: 'L1', title: shared.title };
    if (shared.artist) candidate.artist = shared.artist;
    if (shared.url) candidate.url = shared.url;
    return finalizeCandidate(candidate);
  }

  const structures = [
    ...collectBookStructureCandidates(text),
    ...collectPlainStructureCandidates(text),
  ]
    .filter(
      ({ candidate }) => !/^(?:听书|听播客|听课)$/.test(candidate.title),
    )
    .sort((a, b) => a.index - b.index);
  const verbCandidate = extractVerbCandidate(text);
  const firstStructure = structures[0];
  if (
    firstStructure &&
    (!verbCandidate || firstStructure.index <= verbCandidate.index)
  ) {
    return finalizeCandidate(firstStructure.candidate);
  }
  if (verbCandidate) return finalizeCandidate(verbCandidate.candidate);

  // Fallback A：非排除《X》（quoted 缺省，仅在线精确匹配）
  const looseBookCandidate = extractLooseBookCandidate(text);
  if (looseBookCandidate) return finalizeCandidate(looseBookCandidate);

  // Fallback B：独立短行裸歌名
  const standaloneLineCandidate = extractStandaloneLineCandidate(text);
  if (standaloneLineCandidate) return finalizeCandidate(standaloneLineCandidate);

  // L4：没有任何合法语境，不自动挂歌
  return null;
}

function suggestionToAttachment(suggestion: SongSuggestion): SongAttachment {
  const song: SongAttachment = { title: suggestion.title };
  const artist = typeof suggestion.artist === 'string' ? suggestion.artist.trim() : '';
  if (artist) song.artist = artist;
  if (suggestion.url) song.url = suggestion.url;
  if (suggestion.coverUrl) song.coverUrl = suggestion.coverUrl;
  if (suggestion.previewUrl) song.previewUrl = suggestion.previewUrl;
  return song;
}

function buildSearchQuery(title: string, artist?: string): string {
  return [title.trim(), artist?.trim() ?? ''].filter(Boolean).join(' ');
}

export async function resolveTextSong(
  text: string,
  signal?: AbortSignal,
): Promise<ResolvedTextSong | null> {
  const candidate = extractTextSongCandidate(text);
  if (!candidate) return null;

  if (candidate.layer === 'L3') {
    const results = await searchSongsOnline(candidate.title, signal);
    const target = normalizeSongTitle(candidate.title);
    const tokens = candidate.title.trim().split(/\s+/).filter(Boolean);
    const tokenPairs: Array<[string, string]> = [];
    if (tokens.length === 2) {
      const first = normalizeSongTitle(tokens[0]);
      const second = normalizeSongTitle(tokens[1]);
      if (first && second) tokenPairs.push([first, second]);
    }
    const matches = results.filter(
      (item) => {
        const itemTitle = normalizeSongTitle(item.title);
        if (itemTitle === target) return true;
        const itemArtist = normalizeSongTitle(item.artist ?? '');
        return tokenPairs.some(
          ([first, second]) =>
            (itemTitle === first && itemArtist === second) ||
            (itemTitle === second && itemArtist === first),
        );
      },
    );
    const matched =
      matches.find((item) => !isNonStudioSuggestion(item)) ?? matches[0];
    if (!matched) {
      if (candidate.quoted) {
        return { song: { title: candidate.title }, alternatives: [] };
      }
      return null;
    }
    return {
      song: suggestionToAttachment(matched),
      alternatives: results.slice(0, 3).map(suggestionToAttachment),
    };
  }

  const localSong: SongAttachment = { title: candidate.title };
  if (candidate.artist) localSong.artist = candidate.artist;
  if (candidate.url) localSong.url = candidate.url;

  const results = await searchSongsOnline(
    buildSearchQuery(candidate.title, candidate.artist),
    signal,
  );
  const alternatives = results.slice(0, 3).map(suggestionToAttachment);
  const targetTitle = normalizeSongTitle(candidate.title);
  const targetArtist = candidate.artist
    ? normalizeSongTitle(candidate.artist)
    : '';
  const titleMatches = results.filter(
    (item) => normalizeSongTitle(item.title) === targetTitle,
  );
  const matched =
    (targetArtist
      ? titleMatches.find(
          (item) => normalizeSongTitle(item.artist) === targetArtist,
        )
      : undefined) ?? titleMatches[0];
  if (matched) {
    if (!localSong.artist && matched.artist) localSong.artist = matched.artist;
    if (!localSong.url && matched.url) localSong.url = matched.url;
    if (!localSong.coverUrl && matched.coverUrl) {
      localSong.coverUrl = matched.coverUrl;
    }
    if (!localSong.previewUrl && matched.previewUrl) {
      localSong.previewUrl = matched.previewUrl;
    }
  }
  return { song: localSong, alternatives };
}

async function readImageSize(
  blob: Blob,
): Promise<{ width: number; height: number }> {
  try {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      try {
        if (bitmap.width > 0 && bitmap.height > 0) {
          return { width: bitmap.width, height: bitmap.height };
        }
      } finally {
        if (typeof bitmap.close === 'function') bitmap.close();
      }
    }
  } catch {
    // 解码不可用时退回正数占位尺寸，保证备份校验仍合法
  }
  return { width: 1, height: 1 };
}

/** 尽力把封面缓存为 IndexedDB Blob，失败/CORS/离线静默返回 undefined */
export async function cacheCoverBlob(
  coverUrl: string,
): Promise<string | undefined> {
  const normalized = normalizeExternalUrl(coverUrl);
  if (!normalized) return undefined;
  try {
    const response = await fetch(normalized);
    if (!response || response.ok === false) return undefined;
    if (typeof response.status === 'number' && response.status !== 200) {
      return undefined;
    }
    const blob = await response.blob();
    if (!blob || blob.size <= 0) return undefined;
    const mimeType = blob.type
      ? blob.type.startsWith('image/')
        ? blob.type
        : ''
      : 'image/jpeg';
    if (!mimeType) return undefined;
    const size = await readImageSize(blob);
    const stored = await saveStoredImage({
      blob,
      width: size.width,
      height: size.height,
      mimeType,
    });
    return stored.id;
  } catch {
    return undefined;
  }
}

const ITUNES_SEARCH_ENDPOINT = 'https://itunes.apple.com/search';

/** Live / 现场 / 伴奏 / 纯音乐等非录音室原版标记 */
const NON_STUDIO_TITLE_RE =
  /(?:\blive\b|\bkaraoke\b|\binstrumental\b|现场|演唱会|卡拉\s*ok|伴奏|纯音乐|演奏版)/i;

function isNonStudioSuggestion(suggestion: SongSuggestion): boolean {
  return NON_STUDIO_TITLE_RE.test(suggestion.title);
}

export async function searchSongsOnline(
  query: string,
  signal?: AbortSignal,
): Promise<SongSuggestion[]> {
  if (typeof query !== 'string') return [];
  const term = query.trim();
  if (!term) return [];
  const url =
    `${ITUNES_SEARCH_ENDPOINT}?term=${encodeURIComponent(term)}` +
    '&media=music&entity=song&limit=6&country=hk&lang=zh_cn';
  try {
    const response = signal ? await fetch(url, { signal }) : await fetch(url);
    if (response.ok === false) return [];
    if (typeof response.status === 'number' && response.status !== 200) return [];
    const payload: unknown = await response.json();
    if (!isRecord(payload) || !Array.isArray(payload.results)) return [];
    const suggestions: SongSuggestion[] = [];
    for (const item of payload.results) {
      if (!isRecord(item)) continue;
      const title = typeof item.trackName === 'string' ? item.trackName.trim() : '';
      if (!title) continue;
      const artist = typeof item.artistName === 'string' ? item.artistName.trim() : '';
      const suggestion: SongSuggestion = { title, artist };
      const link =
        typeof item.trackViewUrl === 'string'
          ? normalizeExternalUrl(item.trackViewUrl)
          : undefined;
      if (link) suggestion.url = link;
      const artwork =
        typeof item.artworkUrl100 === 'string'
          ? item.artworkUrl100.trim().replace('100x100bb', '200x200bb')
          : '';
      const coverUrl = normalizeExternalUrl(artwork);
      if (coverUrl) suggestion.coverUrl = coverUrl;
      const preview =
        typeof item.previewUrl === 'string'
          ? normalizeExternalUrl(item.previewUrl)
          : undefined;
      if (preview) suggestion.previewUrl = preview;
      suggestions.push(suggestion);
    }
    // 优先录音室原版，Live / Karaoke / Instrumental / 伴奏等排后，再取前 4
    suggestions.sort(
      (a, b) =>
        Number(isNonStudioSuggestion(a)) - Number(isNonStudioSuggestion(b)),
    );
    return suggestions.slice(0, 4);
  } catch {
    return [];
  }
}

function songKey(song: SongAttachment): string {
  const title = song.title.trim().replace(/\s+/g, ' ').toLowerCase();
  const artist = (song.artist ?? '').trim().replace(/\s+/g, ' ').toLowerCase();
  return `${title}\u0000${artist}`;
}

export function getRecentSongs(entries: JournalEntry[], limit = 3): SongAttachment[] {
  if (!Array.isArray(entries) || limit <= 0) return [];
  const sorted = [...entries].sort((a, b) => b.createdAt - a.createdAt);
  const result: SongAttachment[] = [];
  const seen = new Set<string>();
  for (const entry of sorted) {
    const song = entry?.song;
    if (!song || typeof song.title !== 'string') continue;
    const title = song.title.trim();
    if (!title) continue;
    const key = songKey({ ...song, title });
    if (seen.has(key)) continue;
    seen.add(key);
    const recent: SongAttachment = { title };
    const artist = typeof song.artist === 'string' ? song.artist.trim() : '';
    if (artist) recent.artist = artist;
    if (typeof song.url === 'string' && song.url) recent.url = song.url;
    if (typeof song.coverUrl === 'string' && song.coverUrl) recent.coverUrl = song.coverUrl;
    result.push(recent);
    if (result.length >= limit) break;
  }
  return result;
}
