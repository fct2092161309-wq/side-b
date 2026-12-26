import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import type { BackupPayload, JournalEntry } from '../src/types/journal';
import {
  createEntry,
  db,
  deleteEntryPermanent,
  getImageBlob,
  getStorageStats,
  listEntries,
  toggleEntryPin,
  updateEntry,
} from '../src/lib/db';
import {
  exportBackupPayload,
  exportEntriesToMarkdown,
  importBackupPayload,
} from '../src/lib/backup';
import { blobToDataUrl, compressImageFile, dataUrlToBlob } from '../src/lib/image';

beforeEach(async () => {
  await db.entries.clear();
  await db.images.clear();
});

const PNG_BYTES = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);

async function seedImage(id: string): Promise<Blob> {
  const blob = new Blob([PNG_BYTES], { type: 'image/png' });
  await db.images.add({
    id,
    blob,
    mimeType: 'image/png',
    width: 4,
    height: 3,
    size: blob.size,
    createdAt: Date.now(),
  });
  return blob;
}

describe('db CRUD', () => {
  it('createEntry 持久化、自动提取标签，listEntries 按时间倒序', async () => {
    const older = await createEntry({ content: '早 #日常', createdAt: 1000 });
    const newer = await createEntry({ content: '晚 #散步 https://a.com/x#sec', createdAt: 2000 });
    expect(newer.tags).toEqual(['散步']); // URL 锚点不算标签
    const listed = await listEntries();
    expect(listed.map((e) => e.id)).toEqual([newer.id, older.id]);
    expect(listed[0].pinned).toBe(false);
    expect(listed[0].createdAt).toBe(2000);
    expect(listed[0].updatedAt).toBe(2000);
  });

  it('空正文 + 歌名 / 空正文 + 图片可保存；三者全空拒绝（Review Focus 5）', async () => {
    const songOnly = await createEntry({ content: '', song: { title: '夜曲', artist: '周杰伦' } });
    expect(songOnly.song?.title).toBe('夜曲');
    await seedImage('img-a');
    const imageOnly = await createEntry({ content: '  ', imageIds: ['img-a'] });
    expect(imageOnly.imageIds).toEqual(['img-a']);
    await expect(createEntry({ content: '   ' })).rejects.toThrow();
    await expect(createEntry({ content: '', song: { title: '  ' } })).rejects.toThrow();
    expect(await db.entries.count()).toBe(2);
  });

  it('歌曲链接仅保留 http(s)，javascript:/data: 被丢弃（Review Focus 2）', async () => {
    const bad = await createEntry({
      content: 'x',
      song: { title: '歌', url: 'javascript:alert(1)' },
    });
    expect(bad.song?.url).toBeUndefined();
    const bad2 = await createEntry({
      content: 'y',
      song: { title: '歌', url: 'data:text/html,<script>alert(1)</script>' },
    });
    expect(bad2.song?.url).toBeUndefined();
    const good = await createEntry({
      content: 'z',
      song: { title: '歌', url: 'https://music.example.com/s#top' },
    });
    expect(good.song?.url).toBe('https://music.example.com/s#top');
  });

  it('超过 4 张图片拒绝', async () => {
    await expect(
      createEntry({ content: 'x', imageIds: ['a', 'b', 'c', 'd', 'e'] }),
    ).rejects.toThrow();
  });

  it('updateEntry 重算标签、保留 createdAt、推进 updatedAt，可清除心情/歌曲', async () => {
    const created = await createEntry({ content: '旧 #旧标签', mood: 'calm', createdAt: 1000 });
    const updated = await updateEntry(created.id, { content: '新 #新标签', mood: null });
    expect(updated.tags).toEqual(['新标签']);
    expect(updated.mood).toBeUndefined();
    expect(updated.createdAt).toBe(1000);
    expect(updated.updatedAt).toBeGreaterThan(1000);
    const withSong = await updateEntry(created.id, { song: { title: '夜曲' } });
    expect(withSong.song?.title).toBe('夜曲');
    const clearedSong = await updateEntry(created.id, { song: null });
    expect(clearedSong.song).toBeUndefined();
    expect(clearedSong.content).toBe('新 #新标签');
  });

  it('updateEntry 清空到全空时拒绝且不落库', async () => {
    const created = await createEntry({ content: '有内容', createdAt: 1000 });
    await expect(updateEntry(created.id, { content: ' ' })).rejects.toThrow();
    const stored = await db.entries.get(created.id);
    expect(stored?.content).toBe('有内容');
    await expect(updateEntry('missing-id', { content: 'x' })).rejects.toThrow();
  });

  it('toggleEntryPin 往返翻转', async () => {
    const created = await createEntry({ content: 'x' });
    expect((await toggleEntryPin(created.id)).pinned).toBe(true);
    expect((await toggleEntryPin(created.id)).pinned).toBe(false);
  });

  it('deleteEntryPermanent 连带删除关联图片 Blob', async () => {
    await seedImage('img-del');
    const created = await createEntry({ content: '带图', imageIds: ['img-del'] });
    expect(await getImageBlob('img-del')).toBeDefined();
    await deleteEntryPermanent(created.id);
    expect(await db.entries.get(created.id)).toBeUndefined();
    expect(await getImageBlob('img-del')).toBeUndefined();
    await expect(deleteEntryPermanent('missing-id')).resolves.toBeUndefined();
  });

  it('getStorageStats 统计条目数、图片数与字节', async () => {
    const blob = await seedImage('img-s');
    await createEntry({ content: 'x', imageIds: ['img-s'] });
    await createEntry({ content: 'y' });
    expect(await getStorageStats()).toEqual({
      entryCount: 2,
      imageCount: 1,
      imageBytes: blob.size,
    });
  });
});

describe('backup export / import', () => {
  it('JSON 往返一致：条目、标签、歌曲与图片字节完整恢复', async () => {
    await seedImage('img-1');
    await createEntry({
      content: '看图 #日常',
      mood: 'calm',
      imageIds: ['img-1'],
      createdAt: 1000,
    });
    await createEntry({
      content: '',
      song: { title: '夜曲', artist: '周杰伦', url: 'https://music.example.com/song#top' },
      createdAt: 2000,
    });
    const payload = await exportBackupPayload();
    expect(payload.version).toBe(1);
    expect(payload.entries).toHaveLength(2);
    expect(payload.images).toHaveLength(1);

    // 模拟用户导出文件再导入：经过 JSON 序列化
    const json: unknown = JSON.parse(JSON.stringify(payload));
    await db.entries.clear();
    await db.images.clear();
    const result = await importBackupPayload(json);
    expect(result).toEqual({
      addedEntries: 2,
      skippedEntries: 0,
      addedImages: 1,
      skippedImages: 0,
    });
    const restored = await listEntries();
    expect(restored[0].song).toEqual({
      title: '夜曲',
      artist: '周杰伦',
      url: 'https://music.example.com/song#top',
    });
    expect(restored[1].tags).toEqual(['日常']);
    expect(restored[1].mood).toBe('calm');
    expect(restored[1].createdAt).toBe(1000);
    const restoredBlob = await getImageBlob('img-1');
    expect(new Uint8Array(await restoredBlob!.arrayBuffer())).toEqual(PNG_BYTES);
  });

  it('重复导入按 id 跳过、绝不覆盖现有数据（Review Focus 3）', async () => {
    await createEntry({ content: '原始内容', createdAt: 1000 });
    const payload = await exportBackupPayload();
    const existing = (await listEntries())[0];
    await updateEntry(existing.id, { content: '用户后来修改的内容' });

    const result = await importBackupPayload(JSON.parse(JSON.stringify(payload)));
    expect(result.addedEntries).toBe(0);
    expect(result.skippedEntries).toBe(1);
    const stored = await db.entries.get(existing.id);
    expect(stored?.content).toBe('用户后来修改的内容');
  });

  it('混合导入：新增写入、已存在跳过，图片同样按 id 去重', async () => {
    await seedImage('img-dup');
    const kept = await createEntry({ content: '保留 #日常', imageIds: ['img-dup'], createdAt: 1 });
    const payload = await exportBackupPayload();
    const fresh: JournalEntry = {
      id: 'brand-new',
      content: '新条目',
      imageIds: [],
      tags: [],
      pinned: false,
      createdAt: 3000,
      updatedAt: 3000,
    };
    payload.entries.push(fresh);
    payload.images.push({ ...payload.images[0], id: 'img-new' });
    const result = await importBackupPayload(JSON.parse(JSON.stringify(payload)));
    expect(result).toEqual({
      addedEntries: 1,
      skippedEntries: 1,
      addedImages: 1,
      skippedImages: 1,
    });
    expect((await db.entries.get(kept.id))?.content).toBe('保留 #日常');
    expect(await db.entries.get('brand-new')).toBeDefined();
    expect(await getImageBlob('img-new')).toBeDefined();
  });

  it('导入时丢弃不安全歌曲链接、按正文重算标签', async () => {
    const payload = validPayload();
    payload.entries[0].content = '真实 #正文标签';
    payload.entries[0].tags = ['伪造标签'];
    payload.entries[0].song = { title: '歌', url: 'javascript:alert(1)' };
    const result = await importBackupPayload(payload);
    expect(result.addedEntries).toBe(1);
    const stored = await db.entries.get('e1');
    expect(stored?.song?.url).toBeUndefined();
    expect(stored?.tags).toEqual(['正文标签']);
  });

  it('非法结构整体拒绝且不产生部分写入（Review Focus 3）', async () => {
    await createEntry({ content: '既有数据' });
    const before = await db.entries.count();

    const badPayloads: unknown[] = [
      null,
      'not json object',
      [],
      { ...validPayload(), version: 2 },
      { ...validPayload(), version: '1' },
      { ...validPayload(), exportedAt: 'yesterday' },
      { ...validPayload(), entries: 'nope' },
      { ...validPayload(), images: null },
      mutated((p) => delete (p.entries[0] as unknown as Record<string, unknown>).id),
      mutated((p) => (p.entries[0].content = 42 as unknown as string)),
      mutated((p) => (p.entries[0].mood = 'angry' as unknown as JournalEntry['mood'])),
      mutated((p) => (p.entries[0].song = { title: 123 as unknown as string })),
      mutated((p) => (p.entries[0].song = { title: '  ' })),
      mutated((p) => (p.entries[0].imageIds = 'img' as unknown as string[])),
      mutated((p) => (p.entries[0].imageIds = ['a', 'b', 'c', 'd', 'e'])),
      mutated((p) => delete (p.entries[0] as unknown as Record<string, unknown>).tags),
      mutated((p) => (p.entries[0].pinned = 'yes' as unknown as boolean)),
      mutated((p) => (p.entries[0].createdAt = 'x' as unknown as number)),
      mutated((p) => (p.entries[0].updatedAt = NaN)),
      // 正文、歌曲、图片全空的条目属于非法 schema
      mutated((p) => {
        p.entries[0].content = '   ';
        p.entries[0].imageIds = [];
      }),
      mutated((p) =>
        p.images.push({ id: 'i1', mimeType: 'text/html', width: 1, height: 1, dataUrl: 'data:text/html;base64,PGI+' }),
      ),
      mutated((p) =>
        p.images.push({ id: 'i1', mimeType: 'image/png', width: 1, height: 1, dataUrl: 'data:image/png;base64,!!!' }),
      ),
      mutated((p) =>
        p.images.push({ id: 'i1', mimeType: 'image/jpeg', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' }),
      ),
      mutated((p) =>
        p.images.push({ id: 'i1', mimeType: 'image/png', width: 0, height: 1, dataUrl: 'data:image/png;base64,AA==' }),
      ),
    ];
    for (const bad of badPayloads) {
      await expect(importBackupPayload(bad)).rejects.toThrow('备份文件格式不正确');
    }
    expect(await db.entries.count()).toBe(before);
    expect(await db.images.count()).toBe(0);
  });
});

describe('markdown export', () => {
  it('包含日期分组、时间、心情、正文、歌曲与图片占位；空正文歌曲条目可导出', async () => {
    await seedImage('img-md');
    const pinned = await createEntry({
      content: '重要的一句话',
      mood: 'tender',
      createdAt: new Date(2026, 11, 20, 8, 30).getTime(),
    });
    await toggleEntryPin(pinned.id);
    await createEntry({
      content: '今天散步了 #日常',
      mood: 'calm',
      imageIds: ['img-md'],
      createdAt: new Date(2026, 11, 24, 16, 42).getTime(),
    });
    await createEntry({
      content: '',
      song: { title: '夜曲', artist: '周杰伦', url: 'https://music.example.com/s' },
      createdAt: new Date(2026, 11, 24, 9, 5).getTime(),
    });
    const md = exportEntriesToMarkdown(await listEntries());
    expect(md).toContain('# Side B · B面');
    expect(md).toContain('## 置顶');
    expect(md).toContain('12月20日 · 08:30 · 治愈 · 置顶');
    expect(md).toContain('## 2026年12月24日');
    expect(md).toContain('### 16:42 · 平静');
    expect(md).toContain('今天散步了 #日常');
    expect(md).toContain('♪ 夜曲 - 周杰伦（https://music.example.com/s）');
    expect(md).toContain('🖼 图片 1 张');
    expect(md).toContain('### 09:05');
    expect(md).toContain('#日常');
  });
});

describe('image helpers', () => {
  it('blobToDataUrl / dataUrlToBlob 往返字节一致', async () => {
    const blob = new Blob([PNG_BYTES], { type: 'image/png' });
    const dataUrl = await blobToDataUrl(blob);
    expect(dataUrl.startsWith('data:image/png;base64,')).toBe(true);
    const restored = dataUrlToBlob(dataUrl);
    expect(restored.type).toBe('image/png');
    expect(new Uint8Array(await restored.arrayBuffer())).toEqual(PNG_BYTES);
  });

  it('dataUrlToBlob 拒绝非图片与非法 dataUrl（Review Focus 2/3）', () => {
    expect(() => dataUrlToBlob('data:text/html;base64,PGI+')).toThrow();
    expect(() => dataUrlToBlob('data:image/png;base64,!!!')).toThrow();
    expect(() => dataUrlToBlob('https://a.com/x.png')).toThrow();
    expect(() => dataUrlToBlob('')).toThrow();
  });

  it('compressImageFile 拒绝非图片文件（浏览器解码前的类型校验）', async () => {
    const txt = new File(['hello'], 'note.txt', { type: 'text/plain' });
    await expect(compressImageFile(txt)).rejects.toThrow('不支持的图片格式');
  });
});

// —— 测试辅助：构造合法备份 payload 及其变体 ——

function validPayload(): BackupPayload {
  return {
    version: 1,
    exportedAt: 1700000000000,
    entries: [
      {
        id: 'e1',
        content: '合法内容',
        imageIds: [],
        tags: [],
        pinned: false,
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
    images: [],
  };
}

function mutated(fn: (payload: BackupPayload) => void): BackupPayload {
  const payload = validPayload();
  fn(payload);
  return payload;
}
