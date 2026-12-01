export type SwipeIntent = 'pending' | 'horizontal' | 'vertical';

// Finger jitter on a tap reaches 10-15 px; a smaller slop turns it into a swipe that steals the pointer from the applet.
export const SWIPE_INTENT_SLOP = 16;

export type PageStride = (fromId: string, toId: string) => number;

function resolveStride(stride: number | PageStride, fromId: string, toId: string) {
  return typeof stride === 'function' ? stride(fromId, toId) : stride;
}

/** Signed distance in px from `fromIndex` to `toIndex` along adjacent page strides. */
export function pageDistance(
  order: readonly string[],
  fromIndex: number,
  toIndex: number,
  stride: number | PageStride,
) {
  if (fromIndex === toIndex || fromIndex < 0 || toIndex < 0) {
    return 0;
  }
  const step = toIndex > fromIndex ? 1 : -1;
  let total = 0;
  for (let i = fromIndex; i !== toIndex; i += step) {
    const a = order[i];
    const b = order[i + step];
    if (a !== undefined && b !== undefined) {
      total += step * resolveStride(stride, a, b);
    }
  }
  return total;
}

export function pageSwipeIntent(dx: number, dy: number): SwipeIntent {
  if (
    !Number.isFinite(dx) ||
    !Number.isFinite(dy) ||
    Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_INTENT_SLOP
  ) {
    return 'pending';
  }
  return Math.abs(dx) >= 1.25 * Math.abs(dy) ? 'horizontal' : 'vertical';
}

function pageSwipeThreshold(width: number) {
  return Number.isFinite(width) && width > 0 ? Math.min(120, Math.max(48, width * 0.18)) : Infinity;
}

export function pageSwipe(dx: number, width: number, index: number, count: number) {
  const rest = { offset: 0, side: 0, neighborIndex: index, targetIndex: index };
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(dx) || count <= 1 || dx === 0) {
    return rest;
  }
  const side = dx < 0 ? 1 : -1;
  const neighborIndex = index + side;
  if (neighborIndex < 0 || neighborIndex >= count) {
    const limit = Math.min(96, width * 0.15);
    return { ...rest, offset: (limit * dx) / (limit + Math.abs(dx)) };
  }
  return {
    offset: Math.max(-width, Math.min(width, dx)),
    side,
    neighborIndex,
    targetIndex: Math.abs(dx) >= pageSwipeThreshold(width) ? neighborIndex : index,
  };
}

/** Width of the swipe step in the direction of `dx` from `index`. */
export function swipeStepWidth(
  order: readonly string[],
  index: number,
  stride: number | PageStride,
  dx: number,
) {
  const current = order[index];
  if (current === undefined) {
    return typeof stride === 'number' ? stride : 0;
  }
  const neighbor = dx < 0 ? order[index + 1] : dx > 0 ? order[index - 1] : undefined;
  return resolveStride(stride, current, neighbor ?? current);
}

export type PagerFrame = { id: string; offset: number; active: boolean; mediaVisible: boolean };

/** The page at rest plus its neighbours parked one stride to either side. */
export function restingFrames(
  order: readonly string[],
  pageId: string,
  stride: number | PageStride,
) {
  const index = order.indexOf(pageId);
  const frames: PagerFrame[] = [{ id: pageId, offset: 0, active: true, mediaVisible: true }];
  if (index > 0) {
    const prev = order[index - 1];
    frames.unshift({
      id: prev,
      offset: -resolveStride(stride, prev, pageId),
      active: false,
      mediaVisible: false,
    });
  }
  if (index >= 0 && index + 1 < order.length) {
    const next = order[index + 1];
    frames.push({
      id: next,
      offset: resolveStride(stride, pageId, next),
      active: false,
      mediaVisible: false,
    });
  }
  return frames;
}

/**
 * The source page following the pointer, with the neighbour on the side it moves towards. The other neighbour
 * stays parked: dropping it would unmount the page, and it would mount again blank when swiped in.
 */
export function swipeFrames(
  order: readonly string[],
  index: number,
  stride: number | PageStride,
  dx: number,
) {
  const width = swipeStepWidth(order, index, stride, dx);
  const { offset, side, neighborIndex } = pageSwipe(dx, width, index, order.length);
  const frames = restingFrames(order, order[index], stride).map((frame) => ({
    ...frame,
    offset: frame.offset + offset,
    mediaVisible: frame.mediaVisible || (side !== 0 && frame.id === order[neighborIndex]),
  }));
  return { frames, side };
}
