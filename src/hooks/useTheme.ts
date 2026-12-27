import { useCallback, useEffect, useState } from 'react';
import { hapticImpact, syncNativeStatusBar } from '../lib/native';

export type Theme = 'light' | 'dark';

const STORAGE_KEY = 'mark-theme';

function currentTheme(): Theme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light';
}

function applyTheme(theme: Theme): void {
  const root = document.documentElement;
  root.classList.toggle('dark', theme === 'dark');
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
}

function hasStoredPreference(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

/**
 * 主题状态与 html.dark / mark-theme 同步：首屏由 index.html 内联脚本应用，
 * 首次访问跟随系统偏好（并监听系统切换），手动切换后记住选择。
 */
export function useTheme(): { theme: Theme; toggleTheme: () => void } {
  const [theme, setTheme] = useState<Theme>(currentTheme);

  const toggleTheme = useCallback(() => {
    hapticImpact('light');
    const next: Theme = currentTheme() === 'dark' ? 'light' : 'dark';
    applyTheme(next);
    try {
      localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* localStorage 不可用时仅本次会话生效 */
    }
    setTheme(next);
  }, []);

  useEffect(() => {
    void syncNativeStatusBar(theme);
  }, [theme]);

  useEffect(() => {
    if (hasStoredPreference()) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent): void => {
      const next: Theme = event.matches ? 'dark' : 'light';
      applyTheme(next);
      setTheme(next);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return { theme, toggleTheme };
}
