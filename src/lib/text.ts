export type ContentToken =
  | { type: 'text'; value: string }
  | { type: 'link'; value: string; href: string }
  | { type: 'tag'; value: string };

// URL 只吃 ASCII URL 合法字符，避免把后续中文正文/标点吞进链接
const URL_PATTERN = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&()*+,;=%]+/g;
const TAG_PATTERN = /#([\p{L}\p{N}_][\p{L}\p{N}_-]*)/gu;
const URL_TRAILING_PUNCT = /[.,;:!?)\]}#]+$/;

/**
 * 仅允许 http/https 的绝对外链；javascript:、data: 等一律拒绝（返回 undefined）。
 */
export function normalizeExternalUrl(raw?: string): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

/**
 * 提取去重标签（不含 #）。先整体移除 URL，保证 `https://a.com/x#sec`
 * 的锚点绝不会被误判为 #标签（Review Focus 1）。
 */
export function extractTags(content: string): string[] {
  const withoutUrls = content.replace(URL_PATTERN, ' ');
  const seen = new Set<string>();
  for (const match of withoutUrls.matchAll(TAG_PATTERN)) {
    seen.add(match[1]);
  }
  return [...seen];
}

/**
 * 把正文切成 text / link / tag 序列。URL 优先匹配（锚点随 URL 整体消费），
 * 非 http(s)  schemes 不匹配 URL 模式，只会作为纯文本呈现（Review Focus 2）。
 */
export function tokenizeContent(content: string): ContentToken[] {
  if (!content) return [];
  const combined = new RegExp(`${URL_PATTERN.source}|${TAG_PATTERN.source}`, 'gu');
  const tokens: ContentToken[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = combined.exec(content)) !== null) {
    const raw = match[0];
    if (match.index > cursor) {
      tokens.push({ type: 'text', value: content.slice(cursor, match.index) });
    }
    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      const value = raw.replace(URL_TRAILING_PUNCT, '');
      const href = normalizeExternalUrl(value);
      if (href) {
        tokens.push({ type: 'link', value, href });
      } else {
        tokens.push({ type: 'text', value });
      }
      cursor = match.index + value.length;
      combined.lastIndex = cursor;
    } else {
      tokens.push({ type: 'tag', value: match[1] });
      cursor = match.index + raw.length;
    }
  }
  if (cursor < content.length) {
    tokens.push({ type: 'text', value: content.slice(cursor) });
  }
  return tokens;
}
