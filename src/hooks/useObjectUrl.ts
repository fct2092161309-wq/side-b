import { useEffect, useState } from 'react';
import { getImageBlob } from '../lib/db';

/**
 * Blob → Object URL，变更或卸载时立即 revoke，避免内存泄漏（Review Focus 4）。
 */
export function useObjectUrl(blob: Blob | null | undefined): string | undefined {
  const [url, setUrl] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (!blob) {
      setUrl(undefined);
      return;
    }
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);

  return url;
}

/** 按 images 表 id 加载 Blob 并生成 Object URL；id 变更时丢弃过期响应。 */
export function useStoredImageUrl(imageId: string | undefined): string | undefined {
  const [blob, setBlob] = useState<Blob | null>(null);

  useEffect(() => {
    if (!imageId) {
      setBlob(null);
      return;
    }
    let cancelled = false;
    getImageBlob(imageId)
      .then((loaded) => {
        if (!cancelled) setBlob(loaded ?? null);
      })
      .catch(() => {
        if (!cancelled) setBlob(null);
      });
    return () => {
      cancelled = true;
    };
  }, [imageId]);

  return useObjectUrl(blob);
}