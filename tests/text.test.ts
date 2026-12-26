import { describe, expect, it } from 'vitest';
import { extractTags, normalizeExternalUrl, tokenizeContent } from '../src/lib/text';

describe('extractTags', () => {
  it('提取中英文标签并去重（不含 #）', () => {
    expect(extractTags('#日常，#日常 去 #walk2 和#散步。')).toEqual(['日常', 'walk2', '散步']);
  });

  it('URL 锚点绝不会被提取为标签（Review Focus 1）', () => {
    expect(extractTags('看 https://a.com/x#sec 很好')).toEqual([]);
    expect(extractTags('http://example.com/page#section')).toEqual([]);
    expect(extractTags('#日常 https://e.com/p#anchor #散步 https://e.com/p#anchor')).toEqual([
      '日常',
      '散步',
    ]);
  });

  it('空内容与无标签内容返回空数组', () => {
    expect(extractTags('')).toEqual([]);
    expect(extractTags('今天没有标签')).toEqual([]);
    expect(extractTags('孤立的 # 和 C#')).toEqual([]);
  });
});

describe('normalizeExternalUrl', () => {
  it('允许 http/https 绝对链接', () => {
    expect(normalizeExternalUrl('https://a.com/x#sec')).toBe('https://a.com/x#sec');
    expect(normalizeExternalUrl(' http://music.163.com/song?id=1 ')).toBe(
      'http://music.163.com/song?id=1',
    );
  });

  it('拒绝非 http(s) 协议与非法输入（Review Focus 2）', () => {
    expect(normalizeExternalUrl('javascript:alert(1)')).toBeUndefined();
    expect(normalizeExternalUrl('data:text/html,<script>alert(1)</script>')).toBeUndefined();
    expect(normalizeExternalUrl('ftp://a.com/file')).toBeUndefined();
    expect(normalizeExternalUrl('file:///C:/x')).toBeUndefined();
    expect(normalizeExternalUrl('example.com/x')).toBeUndefined();
    expect(normalizeExternalUrl('')).toBeUndefined();
    expect(normalizeExternalUrl('   ')).toBeUndefined();
    expect(normalizeExternalUrl(undefined)).toBeUndefined();
  });
});

describe('tokenizeContent', () => {
  it('切分 text / link / tag，锚点留在链接内', () => {
    const tokens = tokenizeContent('看 https://a.com/x#sec 和 #日常 吧');
    expect(tokens).toEqual([
      { type: 'text', value: '看 ' },
      { type: 'link', value: 'https://a.com/x#sec', href: 'https://a.com/x#sec' },
      { type: 'text', value: ' 和 ' },
      { type: 'tag', value: '日常' },
      { type: 'text', value: ' 吧' },
    ]);
  });

  it('javascript: / data: 文本只作为纯文本，不产生 link（Review Focus 2）', () => {
    const tokens = tokenizeContent('点 javascript:alert(1) 或 data:text/html,xx');
    expect(tokens.every((t) => t.type === 'text')).toBe(true);
    expect(tokens.map((t) => t.value).join('')).toBe('点 javascript:alert(1) 或 data:text/html,xx');
  });

  it('URL 不吞掉后续中文正文与 ASCII 尾随标点', () => {
    const tokens = tokenizeContent('访问https://a.com/x。之后 (https://b.com/y) 结束');
    expect(tokens).toEqual([
      { type: 'text', value: '访问' },
      { type: 'link', value: 'https://a.com/x', href: 'https://a.com/x' },
      { type: 'text', value: '。之后 (' },
      { type: 'link', value: 'https://b.com/y', href: 'https://b.com/y' },
      { type: 'text', value: ') 结束' },
    ]);
  });

  it('空内容返回空数组，纯文本原样保留', () => {
    expect(tokenizeContent('')).toEqual([]);
    expect(tokenizeContent('普通一句话')).toEqual([{ type: 'text', value: '普通一句话' }]);
  });
});
