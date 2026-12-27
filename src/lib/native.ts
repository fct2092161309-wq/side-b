import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { StatusBar, Style } from '@capacitor/status-bar';

export type HapticStrength = 'light' | 'medium' | 'heavy';

const IMPACT_MAP: Record<HapticStrength, ImpactStyle> = {
  light: ImpactStyle.Light,
  medium: ImpactStyle.Medium,
  heavy: ImpactStyle.Heavy,
};

const WEB_VIBRATE_MS: Record<HapticStrength, number> = {
  light: 7,
  medium: 11,
  heavy: 16,
};

export const THEME_STATUS_COLORS = {
  light: '#F3ECE1',
  dark: '#11100F',
} as const;

/** 是否运行在 Capacitor 原生 App 壳内（Android / iOS） */
export function isNativeApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** 跨端触觉反馈：原生调用系统线性马达，Web 端回退 navigator.vibrate */
export function hapticImpact(strength: HapticStrength = 'light'): void {
  if (isNativeApp()) {
    Haptics.impact({ style: IMPACT_MAP[strength] }).catch(() => {});
    return;
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(WEB_VIBRATE_MS[strength]);
    }
  } catch {
    /* 忽略浏览器不支持震动 */
  }
}

/** 同步浏览器 theme-color 与安卓原生状态栏底色/图标深浅 */
export async function syncNativeStatusBar(theme: 'light' | 'dark'): Promise<void> {
  const color = THEME_STATUS_COLORS[theme];
  if (typeof document !== 'undefined') {
    let meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (!meta) {
      meta = document.createElement('meta');
      meta.name = 'theme-color';
      document.head.appendChild(meta);
    }
    meta.content = color;
  }
  if (!isNativeApp()) return;
  try {
    await StatusBar.setOverlaysWebView({ overlay: false });
    await StatusBar.setBackgroundColor({ color });
    // Capacitor 约定：Style.Dark = 浅色文字配深色底；Style.Light = 深色文字配浅色底
    await StatusBar.setStyle({ style: theme === 'dark' ? Style.Dark : Style.Light });
  } catch {
    /* 静默兜底 */
  }
}

/**
 * 监听安卓物理/手势返回键：
 * handler 返回 true 表示已消费（关闭了弹层/搜索/平铺）；
 * 返回 false 时在首页温和退到后台（minimizeApp）而非直接闪退。
 */
export function registerAndroidBackButton(handler: () => boolean): () => void {
  if (!isNativeApp()) return () => {};
  let disposed = false;
  let removeHandle: (() => Promise<void>) | null = null;

  CapacitorApp.addListener('backButton', ({ canGoBack }) => {
    if (handler()) return;
    if (canGoBack) {
      window.history.back();
    } else {
      CapacitorApp.minimizeApp().catch(() => {});
    }
  })
    .then((handle) => {
      if (disposed) {
        handle.remove().catch(() => {});
      } else {
        removeHandle = () => handle.remove();
      }
    })
    .catch(() => {});

  return () => {
    disposed = true;
    removeHandle?.().catch(() => {});
  };
}
