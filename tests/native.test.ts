import { describe, expect, it, vi } from 'vitest';
import {
  THEME_STATUS_COLORS,
  hapticImpact,
  isNativeApp,
  registerAndroidBackButton,
  syncNativeStatusBar,
} from '../src/lib/native';

describe('native bridge (web fallback safety)', () => {
  it('reports non-native in Node/Web test environment', () => {
    expect(isNativeApp()).toBe(false);
  });

  it('exposes exact Side B oat-linen and obsidian status bar colors', () => {
    expect(THEME_STATUS_COLORS.light).toBe('#F3ECE1');
    expect(THEME_STATUS_COLORS.dark).toBe('#11100F');
  });

  it('hapticImpact safely calls navigator.vibrate on web when available', () => {
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', { vibrate });
    hapticImpact('light');
    hapticImpact('medium');
    hapticImpact('heavy');
    expect(vibrate).toHaveBeenNthCalledWith(1, 7);
    expect(vibrate).toHaveBeenNthCalledWith(2, 11);
    expect(vibrate).toHaveBeenNthCalledWith(3, 16);
    vi.unstubAllGlobals();
  });

  it('syncNativeStatusBar and registerAndroidBackButton no-op cleanly outside native shell', async () => {
    await expect(syncNativeStatusBar('light')).resolves.toBeUndefined();
    await expect(syncNativeStatusBar('dark')).resolves.toBeUndefined();
    const unsub = registerAndroidBackButton(() => false);
    expect(typeof unsub).toBe('function');
    expect(() => unsub()).not.toThrow();
  });
});
