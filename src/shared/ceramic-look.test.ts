import { describe, it, expect } from 'vitest';
import { contactGeometry, roundedBox } from './ceramic-look';

describe('ceramic rounded boxes', () => {
  it('reuses one geometry per size and maps texture by world size, so long walls keep even grain', () => {
    expect(roundedBox(3, .5, 1)).toBe(roundedBox(3, .5, 1));
    const geometry = roundedBox(3, .5, 1), uv = geometry.getAttribute('uv');
    let spanU = 0;
    for (let i = 0; i < uv.count; i++) spanU = Math.max(spanU, Math.abs(uv.getX(i)));
    expect(spanU).toBeCloseTo(1.5, 1); // Half of the 3-unit width, not the 0–1 of a stretched texture.
    expect(geometry.userData.shared).toBe(true);
  });
  it('keeps a contact shadow\'s soft edge the same width on a long wall as on a small piece', () => {
    const p = contactGeometry(15, 1, .2).getAttribute('position');
    const xs = Array.from({ length: p.count }, (_, i) => p.getX(i));
    expect(Math.max(...xs)).toBeCloseTo(7.7); // 7.5 half-length + .2 edge, not a blur that grows with length.
  });
});
