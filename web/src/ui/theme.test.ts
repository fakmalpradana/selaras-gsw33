import { describe, expect, it } from 'vitest';
import { parseMode, resolveTheme } from './theme';

describe('theme', () => {
  it('auto follows the OS preference; a stored pick wins', () => {
    expect(resolveTheme('auto', true)).toBe('malam');
    expect(resolveTheme('auto', false)).toBe('siang');
    expect(resolveTheme('siang', true)).toBe('siang');
    expect(resolveTheme('malam', false)).toBe('malam');
  });
  it('unknown stored value falls back to auto', () => {
    expect(parseMode('malam')).toBe('malam');
    expect(parseMode('x')).toBe('auto');
    expect(parseMode(null)).toBe('auto');
  });
});
