import { useCallback, useEffect, useRef, useState } from 'react';
import {
  db,
  getTheme as getPersistedTheme,
  setTheme as setPersistedTheme,
  type MeshNoteDB,
} from '../db/database';

export type ThemeMode = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'meshnote-theme';
export const LIGHT_THEME_COLOR = '#f6f6f7';
export const DARK_THEME_COLOR = '#1e1e1e';

function readStoredTheme(): ThemeMode | null {
  if (typeof window === 'undefined') {
    return null;
  }
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === 'dark' || raw === 'light') {
      return raw;
    }
    return null;
  } catch {
    return null;
  }
}

function writeStoredTheme(theme: ThemeMode): void {
  if (typeof window === 'undefined') {
    return;
  }
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Ignore storage quota or private-browsing errors
  }
}

function applyThemeToDocument(theme: ThemeMode): void {
  if (typeof document === 'undefined') {
    return;
  }
  document.documentElement.classList.toggle('dark', theme === 'dark');
  const meta = document.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]'
  );
  if (meta) {
    meta.setAttribute(
      'content',
      theme === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR
    );
  }
}

export interface UseThemeResult {
  theme: ThemeMode;
  setTheme: (next: ThemeMode) => void;
  toggleTheme: () => void;
}

export function useTheme(database: MeshNoteDB = db): UseThemeResult {
  const initialStoredRef = useRef<ThemeMode | null>(readStoredTheme());
  const [theme, setThemeState] = useState<ThemeMode>(
    () => initialStoredRef.current ?? 'light'
  );
  const themeRef = useRef<ThemeMode>(theme);
  const userChangedRef = useRef(false);

  themeRef.current = theme;

  useEffect(() => {
    applyThemeToDocument(theme);
  }, [theme]);

  useEffect(() => {
    if (initialStoredRef.current !== null) {
      return;
    }

    let cancelled = false;
    void getPersistedTheme(database)
      .then((savedTheme) => {
        if (cancelled || userChangedRef.current) {
          return;
        }
        writeStoredTheme(savedTheme);
        if (savedTheme !== themeRef.current) {
          themeRef.current = savedTheme;
          setThemeState(savedTheme);
        }
      })
      .catch(() => {
        // Keep default 'light' if IndexedDB is unavailable
      });

    return () => {
      cancelled = true;
    };
  }, [database]);

  const setTheme = useCallback(
    (next: ThemeMode) => {
      userChangedRef.current = true;
      themeRef.current = next;
      setThemeState(next);
      applyThemeToDocument(next);
      writeStoredTheme(next);
      void setPersistedTheme(next, database).catch(() => {
        // Ignore IndexedDB persistence errors in restricted environments
      });
    },
    [database]
  );

  const toggleTheme = useCallback(() => {
    const next: ThemeMode = themeRef.current === 'dark' ? 'light' : 'dark';
    setTheme(next);
  }, [setTheme]);

  return {
    theme,
    setTheme,
    toggleTheme,
  };
}
