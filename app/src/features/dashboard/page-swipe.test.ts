import { describe, expect, it } from 'vitest';
import { pageDistance, pageSwipe, restingFrames, swipeFrames } from './page-swipe';

describe('page swipe intent', () => {
  it('moves at most one page and respects page bounds', () => {
    expect(pageSwipe(-700, 800, 0, 4).targetIndex).toBe(1);
    expect(pageSwipe(700, 800, 3, 4).targetIndex).toBe(2);
    expect(pageSwipe(-500, 800, 3, 4).targetIndex).toBe(3);
    expect(pageSwipe(-500, 800, 1, 1).targetIndex).toBe(1);
    expect(pageSwipe(-500, NaN, 1, 4).targetIndex).toBe(1);
  });

  it('keeps the preview neighbor and release target together through reversal and overshoot', () => {
    for (const [dx, neighborIndex, offset] of [
      [-80, 2, -80],
      [150, 0, 150],
      [1200, 0, 800],
      [-1200, 2, -800],
    ]) {
      const swipe = pageSwipe(dx, 800, 1, 3);
      expect(swipe.neighborIndex).toBe(neighborIndex);
      expect(swipe.offset).toBe(offset);
      if (Math.abs(dx) >= 120) {
        expect(swipe.targetIndex).toBe(swipe.neighborIndex);
      }
    }
  });

  it('uses narrower deck-to-deck stride and full viewport stride across applet boundaries', () => {
    const order = ['casual', 'web', 'subway'];
    const stride = (a: string, b: string) => (a === 'subway' || b === 'subway' ? 1000 : 700);
    const rest = restingFrames(order, 'web', stride);
    expect(rest.map((f) => [f.id, f.offset])).toEqual([
      ['casual', -700],
      ['web', 0],
      ['subway', 1000],
    ]);
    // Overshoot toward deck clamps at deckWidth; overshoot toward applet clamps at viewport width.
    const toDeck = swipeFrames(order, 1, stride, 900).frames;
    expect(toDeck.map((f) => [f.id, f.offset])).toEqual([
      ['casual', 0],
      ['web', 700],
      ['subway', 1700],
    ]);
    const toApplet = swipeFrames(order, 1, stride, -1200).frames;
    expect(toApplet.map((f) => [f.id, f.offset])).toEqual([
      ['casual', -1700],
      ['web', -1000],
      ['subway', 0],
    ]);
    expect(pageDistance(order, 2, 0, stride)).toBe(-1700);
    expect(pageDistance(order, 0, 2, stride)).toBe(1700);
  });
});
