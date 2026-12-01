import { describe, expect, it } from 'vitest';
import { resolveView } from './router';

describe('resolveView', () => {
  it('view hashes select the view; default is ringkasan', () => {
    expect(resolveView('#/peta', null)).toBe('peta');
    expect(resolveView('#/data', 'peta')).toBe('data');
    expect(resolveView('', null)).toBe('ringkasan');
    expect(resolveView('#/entah', 'peta')).toBe('ringkasan');
  });
  it('overlay hashes keep the current view underneath', () => {
    expect(resolveView('#/metode', 'peta')).toBe('peta');
    expect(resolveView('#/tentang', 'data')).toBe('data');
    expect(resolveView('#/keterbatasan', null)).toBe('ringkasan');
  });
});
