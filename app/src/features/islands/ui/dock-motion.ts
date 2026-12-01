// Composited dock entrance. The final footprint is reserved before the animation starts.
import { cubicOut } from 'svelte/easing';
import { prefersReducedMotion } from 'svelte/motion';
import type { TransitionConfig } from 'svelte/transition';
import type { IslandEdge } from '../model';

const DURATION = 160;

function edgeSign(edge: IslandEdge): { x: number; y: number } {
  if (edge === 'left') {
    return { x: -1, y: 0 };
  }
  if (edge === 'right') {
    return { x: 1, y: 0 };
  }
  if (edge === 'top') {
    return { x: 0, y: -1 };
  }
  return { x: 0, y: 1 };
}

/** Enters from the dock edge without recalculating the workspace geometry on every frame. */
export function dockSlide(_node: Element, { edge }: { edge: IslandEdge }): TransitionConfig {
  if (prefersReducedMotion.current) {
    return { duration: 0 };
  }
  const sign = edgeSign(edge);
  return {
    duration: DURATION,
    easing: cubicOut,
    css: (t, u) =>
      `opacity: ${t}; transform: translate3d(${sign.x * u * 12}px, ${sign.y * u * 12}px, 0);`,
  };
}
