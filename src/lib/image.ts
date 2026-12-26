export const MAX_IMAGES_PER_ENTRY = 4;
export const DEFAULT_MAX_DIMENSION = 1600;
export const DEFAULT_IMAGE_QUALITY = 0.82;

const SUPPORTED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
]);

export function isSupportedImageFile(file: File): boolean {
  return SUPPORTED_IMAGE_TYPES.has(file.type);
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * 客户端压缩：长边上限 maxDim（默认 1600），优先 WebP、回退 JPEG，质量 0.82。
 * 仅在浏览器环境可用（Canvas / createImageBitmap）。
 */
export async function compressImageFile(
  file: File,
  maxDim: number = DEFAULT_MAX_DIMENSION,
  quality: number = DEFAULT_IMAGE_QUALITY,
): Promise<{ blob: Blob; width: number; height: number; mimeType: string }> {
  if (!isSupportedImageFile(file)) {
    throw new Error(`不支持的图片格式：${file.type || '未知'}`);
  }
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('无法创建画布上下文');
    ctx.drawImage(bitmap, 0, 0, width, height);
    let blob = await canvasToBlob(canvas, 'image/webp', quality);
    if (!blob || blob.type !== 'image/webp') {
      blob = (await canvasToBlob(canvas, 'image/jpeg', quality)) ?? blob;
    }
    if (!blob) throw new Error('图片压缩失败');
    return { blob, width, height, mimeType: blob.type || 'image/jpeg' };
  } finally {
    bitmap.close();
  }
}

/** Blob → dataURL（分块 btoa，浏览器与 Node 通用，不依赖 FileReader） */
export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  const mime = blob.type || 'application/octet-stream';
  return `data:${mime};base64,${btoa(binary)}`;
}

const DATA_URL_PATTERN = /^data:([^;,]+);base64,([A-Za-z0-9+/]*)={0,2}$/;

/** 严格校验的图片 dataUrl → Blob；非法格式或非图片 mime 一律抛错 */
export function dataUrlToBlob(dataUrl: string): Blob {
  const match = DATA_URL_PATTERN.exec(dataUrl);
  if (!match) throw new Error('非法的 dataUrl 格式');
  const mimeType = match[1];
  if (!mimeType.startsWith('image/')) {
    throw new Error(`仅支持图片 dataUrl，收到：${mimeType}`);
  }
  let binary: string;
  try {
    binary = atob(match[2]);
  } catch {
    throw new Error('非法的 base64 数据');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}
