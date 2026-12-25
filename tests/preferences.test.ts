import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadPreferences, savePreferences } from '../src/state/preferences';

describe('preferences', () => {
  let stored: string | null;
  beforeEach(() => {
    stored = null;
    vi.stubGlobal('localStorage', {
      getItem: () => stored,
      setItem: (_: string, value: string) => (stored = value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('come back as saved', () => {
    expect(loadPreferences()).toEqual({});
    savePreferences({ container: 'webm', quality: 'very-low' });
    expect(loadPreferences()).toEqual({ container: 'webm', quality: 'very-low' });
  });
  it('ignore anything invalid', () => {
    stored = '{"container":"avi","quality":"low"}';
    expect(loadPreferences()).toEqual({ quality: 'low' });
    for (stored of ['null', '{', '3', '{"container":"toString"}']) expect(loadPreferences()).toEqual({});
  });
  it('do without storage when it is blocked', () => {
    const blocked = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: blocked, setItem: blocked });
    expect(() => savePreferences({ container: 'mp4', quality: 'high' })).not.toThrow();
    expect(loadPreferences()).toEqual({});
  });
});
