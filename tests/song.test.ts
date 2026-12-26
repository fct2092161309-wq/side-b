import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { JournalEntry, SongAttachment } from '../src/types/journal';
import {
  cacheCoverBlob,
  detectMusicSharePaste,
  extractTextSongCandidate,
  getRecentSongs,
  normalizeSongTitle,
  parseSongInput,
  resolveTextSong,
  searchSongsOnline,
} from '../src/lib/song';
import {
  createEntry,
  db,
  deleteEntryPermanent,
  getImageBlob,
  sanitizeSongAttachment,
  updateEntry,
} from '../src/lib/db';
import { exportBackupPayload, importBackupPayload } from '../src/lib/backup';

beforeEach(async () => {
  await db.entries.clear();
  await db.images.clear();
  await db.dailyMoods.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('parseSongInput', () => {
  it('解析网易云分享文案并剥离平台噪音', () => {
    expect(
      parseSongInput(
        '分享周杰伦的单曲《夜曲》https://y.music.163.com/m/song?id=186016 (@网易云音乐)',
      ),
    ).toEqual({
      title: '夜曲',
      artist: '周杰伦',
      url: 'https://y.music.163.com/m/song?id=186016',
    });
  });

  it('解析 QQ 音乐 / 酷狗 / 酷我 / 汽水分享文案', () => {
    expect(
      parseSongInput(
        '周杰伦《晴天》https://c6.y.qq.com/base/fcgi-bin/u?__=abc123 @QQ音乐',
      ),
    ).toEqual({
      title: '晴天',
      artist: '周杰伦',
      url: 'https://c6.y.qq.com/base/fcgi-bin/u?__=abc123',
    });
    expect(
      parseSongInput(
        '分享草东没有派对的歌曲《山海》 https://m.kugou.com/share?id=7 @酷狗音乐',
      ),
    ).toEqual({
      title: '山海',
      artist: '草东没有派对',
      url: 'https://m.kugou.com/share?id=7',
    });
    expect(
      parseSongInput('周杰伦《夜曲》https://www.kuwo.cn/play_detail/123 @酷我音乐'),
    ).toEqual({
      title: '夜曲',
      artist: '周杰伦',
      url: 'https://www.kuwo.cn/play_detail/123',
    });
    expect(
      parseSongInput('分享周杰伦的单曲《晴天》https://qishui.douyin.com/s/iabc/'),
    ).toEqual({
      title: '晴天',
      artist: '周杰伦',
      url: 'https://qishui.douyin.com/s/iabc/',
    });
  });

  it('解析书名号两种格式', () => {
    expect(parseSongInput('《山海》- 草东没有派对')).toEqual({
      title: '山海',
      artist: '草东没有派对',
    });
    expect(parseSongInput('草东没有派对《山海》')).toEqual({
      title: '山海',
      artist: '草东没有派对',
    });
    expect(parseSongInput('《夜曲》')).toEqual({ title: '夜曲' });
  });

  it('解析手敲分隔符并提取文内链接', () => {
    for (const sep of [' - ', ' — ', ' · ', ' / ', '-']) {
      expect(parseSongInput(`夜曲${sep}周杰伦`)).toEqual({
        title: '夜曲',
        artist: '周杰伦',
      });
    }
    expect(parseSongInput('夜曲 - 周杰伦 https://music.163.com/song?id=186016')).toEqual({
      title: '夜曲',
      artist: '周杰伦',
      url: 'https://music.163.com/song?id=186016',
    });
  });

  it('剥离我正在听等噪音', () => {
    expect(parseSongInput('我正在听周杰伦的《夜曲》')).toEqual({
      title: '夜曲',
      artist: '周杰伦',
    });
  });

  it('纯链接：可读路径段提歌名，否则回退单曲链接', () => {
    expect(parseSongInput('https://music.163.com/song?id=186016')).toEqual({
      title: '单曲链接',
      url: 'https://music.163.com/song?id=186016',
    });
    expect(parseSongInput('https://music.apple.com/cn/song/ye-qu/1440833053')).toEqual({
      title: 'ye qu',
      url: 'https://music.apple.com/cn/song/ye-qu/1440833053',
    });
    expect(
      parseSongInput(
        'https://music.apple.com/cn/song/%E5%A4%9C%E6%9B%B2/1440833053',
      ),
    ).toEqual({
      title: '夜曲',
      url: 'https://music.apple.com/cn/song/%E5%A4%9C%E6%9B%B2/1440833053',
    });
    expect(parseSongInput('https://music.apple.com/cn/song/夜曲/1440833053')).toEqual({
      title: '夜曲',
      url: 'https://music.apple.com/cn/song/夜曲/1440833053',
    });
    expect(parseSongInput('https://music.163.com')).toEqual({
      title: '单曲链接',
      url: 'https://music.163.com',
    });
    // Spotify 的 trackId 不是可读歌名
    expect(
      parseSongInput('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC'),
    ).toEqual({
      title: '单曲链接',
      url: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC',
    });
  });

  it('纯歌名与空白输入', () => {
    expect(parseSongInput('晴天')).toEqual({ title: '晴天' });
    expect(parseSongInput('  夜曲  ')).toEqual({ title: '夜曲' });
    expect(parseSongInput('')).toBeNull();
    expect(parseSongInput('   ')).toBeNull();
  });

  it('丢弃不安全 scheme，不污染歌名/歌手', () => {
    expect(parseSongInput('javascript:alert(1)')).toBeNull();
    expect(parseSongInput('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(parseSongInput('vbscript:msgbox(1)')).toBeNull();
    expect(parseSongInput('夜曲 - 周杰伦 javascript:alert(1)')).toEqual({
      title: '夜曲',
      artist: '周杰伦',
    });
    expect(parseSongInput('晴天 https://music.163.com/song?id=1')).toEqual({
      title: '晴天',
      url: 'https://music.163.com/song?id=1',
    });
  });
});

describe('detectMusicSharePaste', () => {
  it('识别常见音乐域名的分享链接', () => {
    const links = [
      'https://music.163.com/song?id=186016',
      'https://y.qq.com/n/ryqq/songDetail/0039MnYb0qxYhV',
      'https://qishui.douyin.com/s/iabc/',
      'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC',
      'https://music.apple.com/cn/song/ye-qu/1440833053',
      'https://m.kugou.com/share?id=7',
      'https://www.kuwo.cn/play_detail/123',
    ];
    for (const link of links) {
      const parsed = detectMusicSharePaste(link);
      expect(parsed).not.toBeNull();
      expect(parsed?.url).toBe(link);
    }
  });

  it('识别「分享...单曲/歌曲 + 《...》」文案（可无链接）', () => {
    expect(detectMusicSharePaste('分享周杰伦的单曲《夜曲》')).toEqual({
      title: '夜曲',
      artist: '周杰伦',
    });
    expect(detectMusicSharePaste('分享草东没有派对的歌曲《山海》')).toEqual({
      title: '山海',
      artist: '草东没有派对',
    });
  });

  it('普通文本与普通链接绝不误拦截', () => {
    expect(detectMusicSharePaste('今天天气不错，出门散步')).toBeNull();
    expect(detectMusicSharePaste('夜曲 - 周杰伦')).toBeNull();
    expect(detectMusicSharePaste('看这个 https://example.com/page')).toBeNull();
    expect(detectMusicSharePaste('https://blog.example.com/kugou-guide')).toBeNull();
    expect(detectMusicSharePaste('https://example.com/music.apple.com')).toBeNull();
    expect(detectMusicSharePaste('今天分享一首《晴天》给大家')).toBeNull();
    expect(detectMusicSharePaste('')).toBeNull();
    expect(detectMusicSharePaste('   ')).toBeNull();
  });
});

type FetchMock = ReturnType<typeof vi.fn>;

type FetchImpl = (url: string, init?: { signal?: AbortSignal }) => Promise<unknown>;

function stubFetch(impl: FetchImpl): FetchMock {
  const fetchMock = vi.fn();
  fetchMock.mockImplementation(impl);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('searchSongsOnline', () => {
  it('请求 iTunes Search API、解析结果并升级封面清晰度', async () => {
    const fetchMock = stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        resultCount: 3,
        results: [
          {
            trackName: '夜曲',
            artistName: '周杰伦',
            trackViewUrl: 'https://music.apple.com/cn/song/ye-qu/1440833053',
            artworkUrl100:
              'https://is1-ssl.mzstatic.com/image/thumb/Music/v4/100x100bb.jpg',
          },
          {
            trackName: '晴天',
            artistName: '周杰伦',
            trackViewUrl: 'javascript:alert(1)',
          },
          { trackName: '   ', artistName: '无效条目' },
        ],
      }),
    }) as unknown as Response);

    const controller = new AbortController();
    const out = await searchSongsOnline('  夜曲 周杰伦 ', controller.signal);
    expect(out).toEqual([
      {
        title: '夜曲',
        artist: '周杰伦',
        url: 'https://music.apple.com/cn/song/ye-qu/1440833053',
        coverUrl:
          'https://is1-ssl.mzstatic.com/image/thumb/Music/v4/200x200bb.jpg',
      },
      { title: '晴天', artist: '周杰伦' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchMock.mock.calls[0] as [
      string,
      { signal?: AbortSignal },
    ];
    expect(calledUrl).toBe(
      `https://itunes.apple.com/search?term=${encodeURIComponent('夜曲 周杰伦')}` +
        '&media=music&entity=song&limit=6&country=hk&lang=zh_cn',
    );
    expect(init.signal).toBe(controller.signal);
  });

  it('优先录音室原版，Live / Karaoke / Instrumental 排后，再取前 4', async () => {
    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            trackName: '夜曲 (Live)',
            artistName: '周杰伦',
            previewUrl: 'https://audio.example.com/live.m4a',
          },
          {
            trackName: '夜曲 (Karaoke)',
            artistName: '周杰伦',
            previewUrl: 'https://audio.example.com/karaoke.m4a',
          },
          {
            trackName: '夜曲 (Instrumental)',
            artistName: '周杰伦',
            previewUrl: 'https://audio.example.com/inst.m4a',
          },
          {
            trackName: '夜曲',
            artistName: '周杰伦',
            previewUrl: 'https://audio.example.com/studio.m4a',
          },
          { trackName: '晴天', artistName: '周杰伦' },
          { trackName: '七里香', artistName: '周杰伦' },
        ],
      }),
    }) as unknown as Response);
    const out = await searchSongsOnline('夜曲 周杰伦');
    expect(out).toHaveLength(4);
    expect(out[0]).toEqual({
      title: '夜曲',
      artist: '周杰伦',
      previewUrl: 'https://audio.example.com/studio.m4a',
    });
    expect(out.slice(1, 3).map((item) => item.title)).toEqual(['晴天', '七里香']);
    expect(out[3].title).toBe('夜曲 (Live)');
  });

  it('最多返回 4 条候选', async () => {
    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: Array.from({ length: 6 }, (_, index) => ({
          trackName: `歌${index}`,
          artistName: '歌手',
        })),
      }),
    }) as unknown as Response);
    const out = await searchSongsOnline('歌');
    expect(out).toHaveLength(4);
    expect(out[0]).toEqual({ title: '歌0', artist: '歌手' });
  });

  it('空关键词不发请求', async () => {
    const fetchMock = stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ results: [] }),
    }) as unknown as Response);
    expect(await searchSongsOnline('   ')).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('网络错误、非 200、JSON 解析失败均静默返回空数组', async () => {
    stubFetch(async () => {
      throw new Error('network down');
    });
    expect(await searchSongsOnline('夜曲')).toEqual([]);

    stubFetch(async () => ({
      ok: false,
      status: 500,
      json: async () => ({}),
    }) as unknown as Response);
    expect(await searchSongsOnline('夜曲')).toEqual([]);

    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new Error('bad json');
      },
    }) as unknown as Response);
    expect(await searchSongsOnline('夜曲')).toEqual([]);

    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ results: 'nope' }),
    }) as unknown as Response);
    expect(await searchSongsOnline('夜曲')).toEqual([]);
  });

  it('Abort 时静默返回空数组', async () => {
    stubFetch(
      (_url: string, init?: { signal?: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
          });
        }) as Promise<unknown>,
    );
    const controller = new AbortController();
    const pending = searchSongsOnline('夜曲', controller.signal);
    controller.abort();
    expect(await pending).toEqual([]);
  });
});

let entrySeq = 0;

function makeEntry(
  partial: Partial<JournalEntry> & { song?: SongAttachment },
): JournalEntry {
  entrySeq += 1;
  return {
    id: `entry-${entrySeq}`,
    content: '',
    imageIds: [],
    tags: [],
    pinned: false,
    createdAt: entrySeq,
    updatedAt: entrySeq,
    ...partial,
  };
}

describe('getRecentSongs', () => {
  it('按时间倒序、按 title+artist 归一化去重并保留最新一条', () => {
    const entries: JournalEntry[] = [
      makeEntry({
        id: 'a',
        createdAt: 2500,
        song: { title: '晴天', artist: '周杰伦', url: 'https://music.example.com/1' },
      }),
      makeEntry({
        id: 'b',
        createdAt: 3000,
        song: { title: '夜曲', artist: '周杰伦' },
      }),
      makeEntry({
        id: 'c',
        createdAt: 2000,
        song: { title: '晴天', artist: '周杰伦' },
      }),
      makeEntry({ id: 'd', createdAt: 4000 }),
      makeEntry({
        id: 'e',
        createdAt: 5000,
        song: {
          title: '夜曲',
          artist: '周杰伦',
          coverUrl: 'https://img.example.com/new.jpg',
        },
      }),
    ];
    expect(getRecentSongs(entries)).toEqual([
      { title: '夜曲', artist: '周杰伦', coverUrl: 'https://img.example.com/new.jpg' },
      { title: '晴天', artist: '周杰伦', url: 'https://music.example.com/1' },
    ]);
    expect(entries.map((entry) => entry.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
  });

  it('大小写与空白归一化去重，不同歌手不算重复', () => {
    const entries: JournalEntry[] = [
      makeEntry({ createdAt: 1, song: { title: 'Hello', artist: 'Adele' } }),
      makeEntry({ createdAt: 2, song: { title: 'hello', artist: 'ADELE' } }),
      makeEntry({ createdAt: 3, song: { title: 'Hello', artist: 'Other' } }),
    ];
    expect(getRecentSongs(entries, 5)).toEqual([
      { title: 'Hello', artist: 'Other' },
      { title: 'hello', artist: 'ADELE' },
    ]);
  });

  it('默认最多 3 首，支持自定义 limit，空输入返回空数组', () => {
    const many: JournalEntry[] = Array.from({ length: 5 }, (_, index) =>
      makeEntry({
        createdAt: index + 1,
        song: { title: `歌${index}`, artist: '歌手' },
      }),
    );
    const recent = getRecentSongs(many);
    expect(recent.map((song) => song.title)).toEqual(['歌4', '歌3', '歌2']);
    expect(getRecentSongs(many, 1).map((song) => song.title)).toEqual(['歌4']);
    expect(getRecentSongs(many, 0)).toEqual([]);
    expect(getRecentSongs([], 3)).toEqual([]);
  });
});

describe('SongAttachment.coverUrl 兼容与清洗', () => {
  it('sanitizeSongAttachment 保留合法 coverUrl、丢弃非 http(s)', () => {
    expect(
      sanitizeSongAttachment({
        title: '夜曲',
        artist: '周杰伦',
        url: 'https://y.music.163.com/m/song?id=186016',
        coverUrl: 'https://img.example.com/cover.jpg',
      }),
    ).toEqual({
      title: '夜曲',
      artist: '周杰伦',
      url: 'https://y.music.163.com/m/song?id=186016',
      coverUrl: 'https://img.example.com/cover.jpg',
    });
    expect(
      sanitizeSongAttachment({ title: '夜曲', coverUrl: 'javascript:alert(1)' }),
    ).toEqual({ title: '夜曲' });
    expect(
      sanitizeSongAttachment({
        title: '夜曲',
        coverUrl: 'data:image/png;base64,AAAA',
      }),
    ).toEqual({ title: '夜曲' });
  });

  it('备份导入保留合法 coverUrl、丢弃不安全 coverUrl、非法类型整体拒绝', async () => {
    const baseEntry = {
      content: '正文',
      imageIds: [],
      tags: [],
      pinned: false,
      createdAt: 1,
      updatedAt: 1,
    };
    const payload = {
      version: 1,
      exportedAt: 1700000000000,
      images: [],
      entries: [
        {
          ...baseEntry,
          id: 'c1',
          song: {
            title: '夜曲',
            artist: '周杰伦',
            coverUrl: 'https://img.example.com/cover.jpg',
          },
        },
        {
          ...baseEntry,
          id: 'c2',
          createdAt: 2,
          updatedAt: 2,
          song: { title: '晴天', coverUrl: 'javascript:alert(1)' },
        },
      ],
    };
    const result = await importBackupPayload(payload);
    expect(result.addedEntries).toBe(2);
    expect((await db.entries.get('c1'))?.song?.coverUrl).toBe(
      'https://img.example.com/cover.jpg',
    );
    expect((await db.entries.get('c2'))?.song?.coverUrl).toBeUndefined();

    const badPayload = {
      ...payload,
      entries: [
        {
          ...baseEntry,
          id: 'c3',
          song: { title: '晴天', coverUrl: 123 },
        },
      ],
    };
    await expect(importBackupPayload(badPayload)).rejects.toThrow(
      '备份文件格式不正确',
    );
  });
});

describe('normalizeSongTitle', () => {
  it('去除括号副标、空白、常见标点并转小写', () => {
    expect(normalizeSongTitle(' 夜曲 (Live) ')).toBe('夜曲');
    expect(normalizeSongTitle('夜曲（伴奏版）')).toBe('夜曲');
    expect(normalizeSongTitle('《夜曲》')).toBe('夜曲');
    expect(normalizeSongTitle('Hello, World!')).toBe('helloworld');
    expect(normalizeSongTitle('夜曲 - 周杰伦')).toBe('夜曲周杰伦');
    expect(normalizeSongTitle('晴天【2026 Remaster】')).toBe('晴天');
    expect(normalizeSongTitle('')).toBe('');
    expect(normalizeSongTitle('   ')).toBe('');
  });

  it('繁转简折叠：红豆 / 后来 / 大风吹等繁体歌名与简体等价', () => {
    expect(normalizeSongTitle('紅豆')).toBe('红豆');
    expect(normalizeSongTitle('後來')).toBe('后来');
    expect(normalizeSongTitle('大風吹')).toBe('大风吹');
    expect(normalizeSongTitle('聽媽媽的話')).toBe('听妈妈的话');
    expect(normalizeSongTitle('紅色高跟鞋 (Live)')).toBe('红色高跟鞋');
    expect(normalizeSongTitle('說好的幸福呢')).toBe('说好的幸福呢');
    expect(normalizeSongTitle('黃昏')).toBe('黄昏');
    expect(normalizeSongTitle('足跡')).toBe('足迹');
    expect(normalizeSongTitle('紅豆')).toBe(normalizeSongTitle('红豆'));
  });
});

describe('extractTextSongCandidate · Opus L1-L4 验收清单', () => {
  it('L1 分享粘贴必认，保留歌名/歌手/链接', () => {
    expect(
      extractTextSongCandidate(
        '分享周杰伦的单曲《夜曲》https://music.163.com/song?id=186016',
      ),
    ).toEqual({
      layer: 'L1',
      title: '夜曲',
      artist: '周杰伦',
      url: 'https://music.163.com/song?id=186016',
    });
    expect(
      extractTextSongCandidate('https://music.163.com/song?id=186016'),
    ).toEqual({
      layer: 'L1',
      title: '单曲链接',
      url: 'https://music.163.com/song?id=186016',
    });
  });

  it('L2 结构写法直认：歌名 - 歌手 / 歌名 — 歌手 / 《歌名》- 歌手 / 歌手《歌名》', () => {
    expect(extractTextSongCandidate('夜曲 - 周杰伦')).toEqual({
      layer: 'L2',
      title: '夜曲',
      artist: '周杰伦',
    });
    expect(extractTextSongCandidate('夜曲 — 周杰伦')).toEqual({
      layer: 'L2',
      title: '夜曲',
      artist: '周杰伦',
    });
    expect(extractTextSongCandidate('《夜曲》- 周杰伦')).toEqual({
      layer: 'L2',
      title: '夜曲',
      artist: '周杰伦',
    });
    expect(extractTextSongCandidate('周杰伦《夜曲》')).toEqual({
      layer: 'L2',
      title: '夜曲',
      artist: '周杰伦',
    });
    expect(extractTextSongCandidate('草东没有派对《山海》')).toEqual({
      layer: 'L2',
      title: '山海',
      artist: '草东没有派对',
    });
    expect(extractTextSongCandidate('我最近在听周杰伦的《晴天》')).toEqual({
      layer: 'L2',
      title: '晴天',
      artist: '周杰伦',
    });
  });

  it('L2 排除 URL、日期 2026-12-26 与纯数字', () => {
    expect(extractTextSongCandidate('2026-12-26')).toBeNull();
    expect(extractTextSongCandidate('123 - 456')).toBeNull();
    expect(extractTextSongCandidate('https://example.com/a-b')).toBeNull();
    expect(extractTextSongCandidate('08:30 - 09:05')).toBeNull();
    expect(extractTextSongCandidate('今天天气不错，出门散步')).toBeNull();
  });

  it('L3 听歌动词 + 对象：在听/循环/单曲循环/听了/BGM/耳机里', () => {
    expect(extractTextSongCandidate('今天循环夜曲')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
    expect(extractTextSongCandidate('今天在听《夜曲》')).toEqual({
      layer: 'L3',
      title: '夜曲',
      quoted: true,
    });
    expect(extractTextSongCandidate('今天听了夜曲')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
    expect(extractTextSongCandidate('单曲循环《夜曲》')).toEqual({
      layer: 'L3',
      title: '夜曲',
      quoted: true,
    });
    expect(extractTextSongCandidate('BGM：夜曲')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
    expect(extractTextSongCandidate('耳机里是晴天')).toEqual({
      layer: 'L3',
      title: '晴天',
    });
    expect(extractTextSongCandidate('耳机里循环夜曲')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
  });

  it('L3 对象截断：空白/标点/连词/一整天，且最多 12 字', () => {
    expect(extractTextSongCandidate('今天循环夜曲一整天')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
    expect(extractTextSongCandidate('听了夜曲然后回家')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
    expect(extractTextSongCandidate('听了夜曲和周杰伦')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
    expect(extractTextSongCandidate('在听 夜曲 散步')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
    expect(
      extractTextSongCandidate('听了甲乙丙丁戊己庚辛壬癸子丑寅卯'),
    ).toEqual({
      layer: 'L3',
      title: '甲乙丙丁戊己庚辛壬癸子丑',
    });
  });

  it('L3 跳过量词「一首 / 首 / 这首 / 那首 / 一首歌叫」', () => {
    expect(extractTextSongCandidate('听了一首歌叫红豆')).toEqual({
      layer: 'L3',
      title: '红豆',
    });
    expect(extractTextSongCandidate('听了首歌叫红豆')).toEqual({
      layer: 'L3',
      title: '红豆',
    });
    expect(extractTextSongCandidate('听了首歌红豆')).toEqual({
      layer: 'L3',
      title: '红豆',
    });
    expect(extractTextSongCandidate('听了首红豆')).toEqual({
      layer: 'L3',
      title: '红豆',
    });
    expect(extractTextSongCandidate('听了这首歌叫红豆')).toEqual({
      layer: 'L3',
      title: '红豆',
    });
    expect(extractTextSongCandidate('听了那首歌叫红豆')).toEqual({
      layer: 'L3',
      title: '红豆',
    });
    expect(extractTextSongCandidate('听了那首红豆')).toEqual({
      layer: 'L3',
      title: '红豆',
    });
    expect(extractTextSongCandidate('听了一首歌叫《冷门歌》')).toEqual({
      layer: 'L3',
      title: '冷门歌',
      quoted: true,
    });
  });

  it('L3 扩展动词：正在听/想听/要听/听完/听到/听着/听一首/放着/在放/正在放/播放', () => {
    expect(extractTextSongCandidate('正在听红豆')).toEqual({
      layer: 'L3',
      title: '红豆',
    });
    expect(extractTextSongCandidate('想听大风吹')).toEqual({
      layer: 'L3',
      title: '大风吹',
    });
    expect(extractTextSongCandidate('想听晴天')).toEqual({
      layer: 'L3',
      title: '晴天',
    });
    expect(extractTextSongCandidate('要听红豆')).toEqual({
      layer: 'L3',
      title: '红豆',
    });
    expect(extractTextSongCandidate('听完《夜曲》')).toEqual({
      layer: 'L3',
      title: '夜曲',
      quoted: true,
    });
    expect(extractTextSongCandidate('我想听《夜曲》')).toEqual({
      layer: 'L3',
      title: '夜曲',
      quoted: true,
    });
    expect(extractTextSongCandidate('听到晴天')).toEqual({
      layer: 'L3',
      title: '晴天',
    });
    expect(extractTextSongCandidate('听着夜曲')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
    expect(extractTextSongCandidate('听一首晴天')).toEqual({
      layer: 'L3',
      title: '晴天',
    });
    expect(extractTextSongCandidate('放着晴天')).toEqual({
      layer: 'L3',
      title: '晴天',
    });
    expect(extractTextSongCandidate('在放晴天')).toEqual({
      layer: 'L3',
      title: '晴天',
    });
    expect(extractTextSongCandidate('正在放晴天')).toEqual({
      layer: 'L3',
      title: '晴天',
    });
    expect(extractTextSongCandidate('播放晴天')).toEqual({
      layer: 'L3',
      title: '晴天',
    });
    // 新动词同样与 L2 歌手前缀兼容
    expect(extractTextSongCandidate('正在放周杰伦的《晴天》')).toEqual({
      layer: 'L2',
      title: '晴天',
      artist: '周杰伦',
    });
  });

  it('L3 排除听书 / 听播客 / 听课，绝不误触发“听”动词', () => {
    expect(extractTextSongCandidate('我在听书《三体》')).toBeNull();
    expect(extractTextSongCandidate('我在听播客《故事》')).toBeNull();
    expect(extractTextSongCandidate('我在听课《高数》')).toBeNull();
    expect(extractTextSongCandidate('今天在听播客')).toBeNull();
    expect(extractTextSongCandidate('听了听课')).toBeNull();
    expect(extractTextSongCandidate('听书 - 单田芳')).toBeNull();
  });

  it('Fallback A：非排除《X》返回 L3 候选，quoted 缺省（仅在线精确匹配）', () => {
    expect(extractTextSongCandidate('《夜曲》')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
    expect(extractTextSongCandidate('《晴天》')).toEqual({
      layer: 'L3',
      title: '晴天',
    });
    expect(extractTextSongCandidate('今天突然想到《夜曲》')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
    expect(extractTextSongCandidate('突然想到《夜曲》')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
    expect(extractTextSongCandidate('我在写《夜曲》')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
  });

  it('Fallback B：独立短行裸歌名与「歌手 歌名」', () => {
    expect(extractTextSongCandidate('晴天')).toEqual({
      layer: 'L3',
      title: '晴天',
    });
    expect(extractTextSongCandidate('  夜曲  ')).toEqual({
      layer: 'L3',
      title: '夜曲',
    });
    expect(extractTextSongCandidate('周杰伦 晴天')).toEqual({
      layer: 'L3',
      title: '周杰伦 晴天',
    });
    expect(extractTextSongCandidate('今天下雨了\n晴天\n第二行')).toEqual({
      layer: 'L3',
      title: '晴天',
    });
  });

  it('Fallback B 拒绝空行、纯数字、日期、URL、#tag、句子标点与散文前缀', () => {
    expect(extractTextSongCandidate('')).toBeNull();
    expect(extractTextSongCandidate('   ')).toBeNull();
    expect(extractTextSongCandidate('12345')).toBeNull();
    expect(extractTextSongCandidate('2026-12-26')).toBeNull();
    expect(extractTextSongCandidate('2026年12月26日')).toBeNull();
    expect(extractTextSongCandidate('12月26日')).toBeNull();
    expect(extractTextSongCandidate('08:30')).toBeNull();
    expect(extractTextSongCandidate('https://example.com/a-b')).toBeNull();
    expect(extractTextSongCandidate('#日常')).toBeNull();
    expect(extractTextSongCandidate('今天天气不错，出门散步')).toBeNull();
    expect(extractTextSongCandidate('今天天气不错')).toBeNull();
    expect(extractTextSongCandidate('刚下班')).toBeNull();
    expect(extractTextSongCandidate('外面风很大，我们回家')).toBeNull();
    expect(extractTextSongCandidate('我在听播客')).toBeNull();
    expect(extractTextSongCandidate('听了听课')).toBeNull();
  });

  it('同分句排斥：看/读/追/刷/电影/书/剧/综艺/展 前 6 字内不识别', () => {
    expect(extractTextSongCandidate('看完《花样年华》')).toBeNull();
    expect(extractTextSongCandidate('在读《百年孤独》')).toBeNull();
    expect(extractTextSongCandidate('追《漫长的季节》')).toBeNull();
    expect(extractTextSongCandidate('刷《狂飙》')).toBeNull();
    expect(extractTextSongCandidate('这部电影《花样年华》')).toBeNull();
    expect(extractTextSongCandidate('那本书《活着》')).toBeNull();
    expect(extractTextSongCandidate('看剧《狂飙》')).toBeNull();
    expect(extractTextSongCandidate('追综艺《种地吧》')).toBeNull();
    expect(extractTextSongCandidate('去看展《印象派》')).toBeNull();
    // 排斥不跨句号：前一句看电影不影响下一句在听歌
    expect(extractTextSongCandidate('看完电影。今天在听《夜曲》')).toEqual({
      layer: 'L3',
      title: '夜曲',
      quoted: true,
    });
  });

  it('只取正文第一次合法命中，后续忽略', () => {
    expect(
      extractTextSongCandidate('夜曲 - 周杰伦\n晴天 - 周杰伦'),
    ).toEqual({
      layer: 'L2',
      title: '夜曲',
      artist: '周杰伦',
    });
    expect(
      extractTextSongCandidate('《夜曲》- 周杰伦，还有《晴天》- 周杰伦'),
    ).toEqual({
      layer: 'L2',
      title: '夜曲',
      artist: '周杰伦',
    });
    expect(extractTextSongCandidate('今天循环《夜曲》，明天循环《晴天》')).toEqual({
      layer: 'L3',
      title: '夜曲',
      quoted: true,
    });
    expect(extractTextSongCandidate('今天循环《夜曲》，晴天 - 周杰伦')).toEqual({
      layer: 'L3',
      title: '夜曲',
      quoted: true,
    });
    expect(extractTextSongCandidate('夜曲 - 周杰伦，今天循环《晴天》')).toEqual({
      layer: 'L2',
      title: '夜曲',
      artist: '周杰伦',
    });
  });
});

describe('searchSongsOnline previewUrl', () => {
  it('解析合法 previewUrl，丢弃非 http(s) 试听地址', async () => {
    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            trackName: '夜曲',
            artistName: '周杰伦',
            previewUrl: 'https://audio.example.com/preview.m4a',
          },
          {
            trackName: '晴天',
            artistName: '周杰伦',
            previewUrl: 'javascript:alert(1)',
          },
        ],
      }),
    }) as unknown as Response);
    expect(await searchSongsOnline('夜曲')).toEqual([
      {
        title: '夜曲',
        artist: '周杰伦',
        previewUrl: 'https://audio.example.com/preview.m4a',
      },
      { title: '晴天', artist: '周杰伦' },
    ]);
  });
});

describe('resolveTextSong', () => {
  it('L2 离线仍返回本地 song，alternatives 为空', async () => {
    stubFetch(async () => {
      throw new Error('offline');
    });
    await expect(resolveTextSong('夜曲 - 周杰伦')).resolves.toEqual({
      song: { title: '夜曲', artist: '周杰伦' },
      alternatives: [],
    });
  });

  it('L2 在线命中同歌名自动补全 coverUrl / previewUrl / url，前 3 条作 alternatives', async () => {
    const fetchMock = stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            trackName: '夜曲',
            artistName: '周杰伦',
            trackViewUrl: 'https://music.apple.com/cn/song/1',
            artworkUrl100: 'https://img.example.com/a/100x100bb.jpg',
            previewUrl: 'https://audio.example.com/p1.m4a',
          },
          {
            trackName: '晴天',
            artistName: '周杰伦',
            previewUrl: 'https://audio.example.com/p2.m4a',
          },
          {
            trackName: '七里香',
            artistName: '周杰伦',
            previewUrl: 'https://audio.example.com/p3.m4a',
          },
          {
            trackName: '夜曲2',
            artistName: '翻唱',
            previewUrl: 'https://audio.example.com/p4.m4a',
          },
        ],
      }),
    }) as unknown as Response);
    const result = await resolveTextSong('夜曲 - 周杰伦');
    const expectedSong: SongAttachment = {
      title: '夜曲',
      artist: '周杰伦',
      url: 'https://music.apple.com/cn/song/1',
      coverUrl: 'https://img.example.com/a/200x200bb.jpg',
      previewUrl: 'https://audio.example.com/p1.m4a',
    };
    expect(result?.song).toEqual(expectedSong);
    expect(result?.alternatives).toHaveLength(3);
    expect(result?.alternatives[0]).toEqual(expectedSong);
    const [calledUrl] = fetchMock.mock.calls[0] as [string, unknown];
    expect(calledUrl).toContain(`term=${encodeURIComponent('夜曲 周杰伦')}`);
  });

  it('L3 在线歌名规范化完全相等才返回，并保留前 3 候选', async () => {
    const fetchMock = stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            trackName: '夜曲 (Live)',
            artistName: '周杰伦',
            previewUrl: 'https://audio.example.com/live.m4a',
          },
          {
            trackName: '晴天',
            artistName: '周杰伦',
          },
          {
            trackName: '七里香',
            artistName: '周杰伦',
          },
        ],
      }),
    }) as unknown as Response);
    const result = await resolveTextSong('今天循环夜曲');
    expect(result?.song).toEqual({
      title: '夜曲 (Live)',
      artist: '周杰伦',
      previewUrl: 'https://audio.example.com/live.m4a',
    });
    expect(result?.alternatives).toHaveLength(3);
    const [calledUrl] = fetchMock.mock.calls[0] as [string, unknown];
    expect(calledUrl).toContain(`term=${encodeURIComponent('夜曲')}`);
  });

  it('L3 繁简折叠匹配：搜简体命中繁体歌名，反之亦然', async () => {
    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          { trackName: '紅豆', artistName: '王菲' },
          { trackName: '紅豆 (Live)', artistName: '王菲' },
        ],
      }),
    }) as unknown as Response);
    const result = await resolveTextSong('今天听了红豆');
    expect(result?.song).toEqual({ title: '紅豆', artist: '王菲' });
    expect(result?.alternatives).toHaveLength(2);

    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [{ trackName: '大风吹', artistName: '王赫野' }],
      }),
    }) as unknown as Response);
    const newer = await resolveTextSong('今天听了大風吹');
    expect(newer?.song).toEqual({ title: '大风吹', artist: '王赫野' });
  });

  it('L3 同歌名多版本时优先非 Live / Karaoke / Instrumental 原版', async () => {
    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          { trackName: '夜曲 (Live)', artistName: '周杰伦' },
          { trackName: '夜曲 (Karaoke)', artistName: '周杰伦' },
          {
            trackName: '夜曲',
            artistName: '周杰伦',
            previewUrl: 'https://audio.example.com/studio.m4a',
          },
        ],
      }),
    }) as unknown as Response);
    const result = await resolveTextSong('今天循环夜曲');
    expect(result?.song).toEqual({
      title: '夜曲',
      artist: '周杰伦',
      previewUrl: 'https://audio.example.com/studio.m4a',
    });
  });

  it('L3 书名号对象离线/未收录时回退本地歌名', async () => {
    stubFetch(async () => {
      throw new Error('offline');
    });
    await expect(resolveTextSong('听了《冷门歌》')).resolves.toEqual({
      song: { title: '冷门歌' },
      alternatives: [],
    });

    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [{ trackName: '晴天', artistName: '周杰伦' }],
      }),
    }) as unknown as Response);
    await expect(resolveTextSong('听了一首歌叫《冷门歌》')).resolves.toEqual({
      song: { title: '冷门歌' },
      alternatives: [],
    });
  });

  it('L3 未加书名号的普通短语（听了他的话）不误挂歌', async () => {
    stubFetch(async () => {
      throw new Error('offline');
    });
    await expect(resolveTextSong('听了他的话')).resolves.toBeNull();

    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [{ trackName: '晴天', artistName: '周杰伦' }],
      }),
    }) as unknown as Response);
    await expect(resolveTextSong('听了他的话')).resolves.toBeNull();
  });

  it('L3 无精确匹配或离线返回 null', async () => {
    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [{ trackName: '晴天', artistName: '周杰伦' }],
      }),
    }) as unknown as Response);
    expect(await resolveTextSong('今天循环夜曲')).toBeNull();

    stubFetch(async () => {
      throw new Error('offline');
    });
    expect(await resolveTextSong('今天循环夜曲')).toBeNull();
  });

  it('Fallback A《夜曲》仅在线精确匹配：命中返回，离线/未命中返回 null', async () => {
    const fetchMock = stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [{ trackName: '夜曲', artistName: '周杰伦' }],
      }),
    }) as unknown as Response);
    const result = await resolveTextSong('《夜曲》');
    expect(result?.song).toEqual({ title: '夜曲', artist: '周杰伦' });
    expect(result?.alternatives).toHaveLength(1);
    const [calledUrl] = fetchMock.mock.calls[0] as [string, unknown];
    expect(calledUrl).toContain(`term=${encodeURIComponent('夜曲')}`);

    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [{ trackName: '晴天', artistName: '周杰伦' }],
      }),
    }) as unknown as Response);
    await expect(resolveTextSong('《夜曲》')).resolves.toBeNull();

    stubFetch(async () => {
      throw new Error('offline');
    });
    await expect(resolveTextSong('《夜曲》')).resolves.toBeNull();
  });

  it('裸歌名晴天与 正在听红豆 / 想听大风吹 在线精确匹配', async () => {
    const fetchMock = stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [{ trackName: '晴天', artistName: '周杰伦' }],
      }),
    }) as unknown as Response);
    const bare = await resolveTextSong('晴天');
    expect(bare?.song).toEqual({ title: '晴天', artist: '周杰伦' });
    const [calledUrl] = fetchMock.mock.calls[0] as [string, unknown];
    expect(calledUrl).toContain(`term=${encodeURIComponent('晴天')}`);

    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [{ trackName: '紅豆', artistName: '王菲' }],
      }),
    }) as unknown as Response);
    const listening = await resolveTextSong('正在听红豆');
    expect(listening?.song).toEqual({ title: '紅豆', artist: '王菲' });

    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [{ trackName: '大风吹', artistName: '王赫野' }],
      }),
    }) as unknown as Response);
    const want = await resolveTextSong('想听大风吹');
    expect(want?.song).toEqual({ title: '大风吹', artist: '王赫野' });
  });

  it('「周杰伦 晴天」两段 token 双向匹配', async () => {
    const fetchMock = stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [
          {
            trackName: '晴天',
            artistName: '周杰伦',
            previewUrl: 'https://audio.example.com/q.m4a',
          },
          { trackName: '七里香', artistName: '周杰伦' },
        ],
      }),
    }) as unknown as Response);
    const result = await resolveTextSong('周杰伦 晴天');
    expect(result?.song).toEqual({
      title: '晴天',
      artist: '周杰伦',
      previewUrl: 'https://audio.example.com/q.m4a',
    });
    expect(result?.alternatives).toHaveLength(2);
    const [calledUrl] = fetchMock.mock.calls[0] as [string, unknown];
    expect(calledUrl).toContain(`term=${encodeURIComponent('周杰伦 晴天')}`);

    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        results: [{ trackName: '晴天', artistName: '周杰伦' }],
      }),
    }) as unknown as Response);
    const reversed = await resolveTextSong('晴天 周杰伦');
    expect(reversed?.song).toEqual({ title: '晴天', artist: '周杰伦' });
  });

  it('裸歌名 / 歌手 歌名离线返回 null（不回退本地歌名）', async () => {
    stubFetch(async () => {
      throw new Error('offline');
    });
    await expect(resolveTextSong('晴天')).resolves.toBeNull();
    await expect(resolveTextSong('周杰伦 晴天')).resolves.toBeNull();
  });

  it('排除项与普通句子不请求网络直接返回 null', async () => {
    const fetchMock = stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ results: [] }),
    }) as unknown as Response);
    for (const input of [
      '看完《花样年华》',
      '在读《百年孤独》',
      '我在听书《三体》',
      '我在听播客《故事》',
      '我在听课《高数》',
      '听书 - 单田芳',
      '今天天气不错，出门散步',
    ]) {
      await expect(resolveTextSong(input)).resolves.toBeNull();
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('cacheCoverBlob', () => {
  const COVER_BYTES = new Uint8Array([1, 2, 3, 4]);

  it('成功抓取图片并存入 images 表，返回离线封面 ID', async () => {
    const fetchMock = stubFetch(async () => ({
      ok: true,
      status: 200,
      blob: async () => new Blob([COVER_BYTES], { type: 'image/jpeg' }),
    }) as unknown as Response);
    const id = await cacheCoverBlob('https://img.example.com/cover.jpg');
    expect(typeof id).toBe('string');
    expect(id).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith('https://img.example.com/cover.jpg');
    const stored = await db.images.get(id!);
    expect(stored?.mimeType).toBe('image/jpeg');
    expect(stored?.width).toBeGreaterThan(0);
    expect(stored?.height).toBeGreaterThan(0);
    expect(new Uint8Array(await stored!.blob.arrayBuffer())).toEqual(COVER_BYTES);
  });

  it('非法 URL / 网络失败 / 非 200 / 非图片 / 空 Blob 均静默返回 undefined', async () => {
    const fetchMock = stubFetch(async () => {
      throw new Error('offline');
    });
    expect(await cacheCoverBlob('javascript:alert(1)')).toBeUndefined();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await cacheCoverBlob('https://img.example.com/cover.jpg')).toBeUndefined();

    stubFetch(async () => ({
      ok: false,
      status: 404,
      blob: async () => new Blob([COVER_BYTES], { type: 'image/jpeg' }),
    }) as unknown as Response);
    expect(await cacheCoverBlob('https://img.example.com/cover.jpg')).toBeUndefined();

    stubFetch(async () => ({
      ok: true,
      status: 200,
      blob: async () => new Blob(['<html>'], { type: 'text/html' }),
    }) as unknown as Response);
    expect(await cacheCoverBlob('https://img.example.com/cover.jpg')).toBeUndefined();

    stubFetch(async () => ({
      ok: true,
      status: 200,
      blob: async () => new Blob([], { type: 'image/jpeg' }),
    }) as unknown as Response);
    expect(await cacheCoverBlob('https://img.example.com/cover.jpg')).toBeUndefined();
    expect(await db.images.count()).toBe(0);
  });
});

describe('Task 9a 数据模型扩展：previewUrl / coverImageId / songDismissed', () => {
  it('sanitizeSongAttachment 清洗 previewUrl 并保留非空 coverImageId', () => {
    expect(
      sanitizeSongAttachment({
        title: '夜曲',
        previewUrl: 'https://audio.example.com/preview.m4a',
        coverImageId: '  img-cover  ',
      }),
    ).toEqual({
      title: '夜曲',
      previewUrl: 'https://audio.example.com/preview.m4a',
      coverImageId: 'img-cover',
    });
    expect(
      sanitizeSongAttachment({
        title: '夜曲',
        previewUrl: 'javascript:alert(1)',
        coverImageId: '   ',
      }),
    ).toEqual({ title: '夜曲' });
  });

  it('createEntry / updateEntry 读写 songDismissed', async () => {
    const created = await createEntry({ content: '正文', songDismissed: true });
    expect(created.songDismissed).toBe(true);
    expect((await db.entries.get(created.id))?.songDismissed).toBe(true);
    const updated = await updateEntry(created.id, { songDismissed: false });
    expect(updated.songDismissed).toBe(false);
    expect((await db.entries.get(created.id))?.songDismissed).toBe(false);
  });

  it('deleteEntryPermanent 连带清理 song.coverImageId 指向的离线封面', async () => {
    const coverBlob = new Blob([new Uint8Array([9, 8, 7])], { type: 'image/png' });
    await db.images.add({
      id: 'cover-del',
      blob: coverBlob,
      mimeType: 'image/png',
      width: 2,
      height: 2,
      size: coverBlob.size,
      createdAt: 1,
    });
    const created = await createEntry({
      content: '带封面',
      song: { title: '夜曲', coverImageId: 'cover-del' },
    });
    expect(await getImageBlob('cover-del')).toBeDefined();
    await deleteEntryPermanent(created.id);
    expect(await db.entries.get(created.id)).toBeUndefined();
    expect(await getImageBlob('cover-del')).toBeUndefined();
  });

  it('备份导入保留 previewUrl / coverImageId / songDismissed，丢弃不安全 URL，兼容旧 v1 备份', async () => {
    const baseEntry = {
      content: '正文',
      imageIds: [],
      tags: [],
      pinned: false,
      createdAt: 1,
      updatedAt: 1,
    };
    const payload = {
      version: 1,
      exportedAt: 1700000000000,
      images: [],
      entries: [
        {
          ...baseEntry,
          id: 'ext-1',
          songDismissed: true,
          song: {
            title: '夜曲',
            previewUrl: 'https://audio.example.com/preview.m4a',
            coverImageId: 'cover-1',
          },
        },
        {
          ...baseEntry,
          id: 'ext-2',
          createdAt: 2,
          updatedAt: 2,
          song: {
            title: '晴天',
            previewUrl: 'javascript:alert(1)',
            coverImageId: '   ',
          },
        },
        {
          ...baseEntry,
          id: 'ext-3',
          createdAt: 3,
          updatedAt: 3,
        },
      ],
    };
    const result = await importBackupPayload(payload);
    expect(result.addedEntries).toBe(3);
    const first = await db.entries.get('ext-1');
    expect(first?.song).toEqual({
      title: '夜曲',
      previewUrl: 'https://audio.example.com/preview.m4a',
      coverImageId: 'cover-1',
    });
    expect(first?.songDismissed).toBe(true);
    expect((await db.entries.get('ext-2'))?.song).toEqual({ title: '晴天' });
    expect((await db.entries.get('ext-3'))?.song).toBeUndefined();
    expect((await db.entries.get('ext-3'))?.songDismissed).toBeUndefined();
  });

  it('非法 previewUrl / coverImageId / songDismissed 类型整体拒绝', async () => {
    const baseEntry = {
      content: '正文',
      imageIds: [],
      tags: [],
      pinned: false,
      createdAt: 1,
      updatedAt: 1,
    };
    const makePayload = (entry: Record<string, unknown>) => ({
      version: 1,
      exportedAt: 1700000000000,
      images: [],
      entries: [{ ...baseEntry, id: 'bad-1', ...entry }],
    });
    const badPayloads: unknown[] = [
      makePayload({ song: { title: '夜曲', previewUrl: 123 } }),
      makePayload({ song: { title: '夜曲', coverImageId: 123 } }),
      makePayload({ songDismissed: 'yes' }),
    ];
    for (const bad of badPayloads) {
      await expect(importBackupPayload(bad)).rejects.toThrow('备份文件格式不正确');
    }
    expect(await db.entries.count()).toBe(0);
  });

  it('导出 / 导入往返完整保留新增可选字段', async () => {
    await createEntry({
      content: '正文',
      songDismissed: true,
      song: {
        title: '夜曲',
        artist: '周杰伦',
        previewUrl: 'https://audio.example.com/preview.m4a',
        coverImageId: 'cover-1',
      },
      createdAt: 1000,
    });
    const payload = await exportBackupPayload();
    const json: unknown = JSON.parse(JSON.stringify(payload));
    await db.entries.clear();
    await importBackupPayload(json);
    const restored = (await db.entries.toArray())[0];
    expect(restored.song).toEqual({
      title: '夜曲',
      artist: '周杰伦',
      previewUrl: 'https://audio.example.com/preview.m4a',
      coverImageId: 'cover-1',
    });
    expect(restored.songDismissed).toBe(true);
  });
});
