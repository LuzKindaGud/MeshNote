import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { getTheme, MeshNoteDB, setTheme as setDbTheme } from '../../db/database';
import {
  DARK_THEME_COLOR,
  LIGHT_THEME_COLOR,
  THEME_STORAGE_KEY,
  useTheme,
} from '../useTheme';

const createdDbs: MeshNoteDB[] = [];

function createTestDb(): MeshNoteDB {
  const testDb = new MeshNoteDB(`theme-hook-test-${crypto.randomUUID()}`);
  createdDbs.push(testDb);
  return testDb;
}

describe('useTheme', () => {
  let metaThemeColor: HTMLMetaElement;

  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.classList.remove('dark');
    document.head
      .querySelectorAll('meta[name="theme-color"]')
      .forEach((el) => el.remove());

    metaThemeColor = document.createElement('meta');
    metaThemeColor.setAttribute('name', 'theme-color');
    metaThemeColor.setAttribute('content', LIGHT_THEME_COLOR);
    document.head.appendChild(metaThemeColor);
  });

  afterEach(async () => {
    window.localStorage.clear();
    document.documentElement.classList.remove('dark');
    metaThemeColor.remove();

    while (createdDbs.length > 0) {
      const testDb = createdDbs.pop();
      if (testDb) {
        await testDb.delete();
      }
    }
  });

  it('defaults to light mode when storage and IndexedDB are empty', async () => {
    const testDb = createTestDb();
    const { result } = renderHook(() => useTheme(testDb));

    expect(result.current.theme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(metaThemeColor.getAttribute('content')).toBe(LIGHT_THEME_COLOR);

    await waitFor(() => {
      expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    });
  });

  it('toggles between dark and light and persists to DOM, localStorage, and IndexedDB', async () => {
    const testDb = createTestDb();
    const { result } = renderHook(() => useTheme(testDb));

    act(() => {
      result.current.toggleTheme();
    });

    expect(result.current.theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(metaThemeColor.getAttribute('content')).toBe(DARK_THEME_COLOR);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');

    await waitFor(async () => {
      expect(await getTheme(testDb)).toBe('dark');
    });

    act(() => {
      result.current.setTheme('light');
    });

    expect(result.current.theme).toBe('light');
    expect(document.documentElement.classList.contains('dark')).toBe(false);
    expect(metaThemeColor.getAttribute('content')).toBe(LIGHT_THEME_COLOR);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');

    await waitFor(async () => {
      expect(await getTheme(testDb)).toBe('light');
    });
  });

  it('hydrates synchronously from localStorage when dark is stored', () => {
    const testDb = createTestDb();
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');

    const { result } = renderHook(() => useTheme(testDb));

    expect(result.current.theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(metaThemeColor.getAttribute('content')).toBe(DARK_THEME_COLOR);
  });

  it('syncs from IndexedDB when localStorage is empty and mirrors back to localStorage', async () => {
    const testDb = createTestDb();
    await setDbTheme('dark', testDb);

    const { result } = renderHook(() => useTheme(testDb));

    await waitFor(() => {
      expect(result.current.theme).toBe('dark');
    });

    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(metaThemeColor.getAttribute('content')).toBe(DARK_THEME_COLOR);
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('prioritizes explicit localStorage value over IndexedDB', async () => {
    const testDb = createTestDb();
    await setDbTheme('dark', testDb);
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');

    const { result } = renderHook(() => useTheme(testDb));

    expect(result.current.theme).toBe('light');
    await waitFor(() => {
      expect(result.current.theme).toBe('light');
    });
    expect(document.documentElement.classList.contains('dark')).toBe(false);
  });
});
