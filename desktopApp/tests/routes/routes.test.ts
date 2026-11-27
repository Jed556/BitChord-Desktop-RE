import { describe, expect, it } from 'vitest';
import { parseRoute } from '@/routes/index';
describe('desktop hash routes', () => {
  it('starts at Home and keeps search query parameters', () => {
    expect(parseRoute('').path).toBe('/home');
    expect(parseRoute('#/search?q=moon%20river').query.get('q')).toBe('moon river');
  });
  it('decodes ids and tolerates malformed escape sequences', () => {
    expect(parseRoute('#/album/hello%2Fworld').id).toBe('hello/world');
    expect(parseRoute('#/playlist/%broken').id).toBe('%broken');
  });
});
