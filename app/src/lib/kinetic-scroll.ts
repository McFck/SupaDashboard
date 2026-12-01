// Drag, flick and wheel scrolling for one viewport, painted as a transform: momentum after a flick, a rubber
// band past the ends and spring glides. Native overflow scrolling felt dead on the dashboard's touch screen.
// `y` below is the position along the scroll axis, which is horizontal for the lyrics offset ruler.

type Host = {
  /** The user grabbed, flicked or wheeled the content. */
  onInput(): void;
  /** Motion the user started has come to rest. */
  onRest(): void;
  /** A new position was painted. */
  onMove?(position: number): void;
};
type Options = {
  axis?: 'x' | 'y';
  /** Px a press must travel before the scroll captures the pointer, so a tap reaches the button under it. 0 captures at once. */
  dragThreshold?: number;
  /** Px the content rests on a multiple of; each wheel notch moves one. 0 rests anywhere. */
  snap?: number;
};
type Sample = { t: number; y: number };
/** Analytical motions, so every frame is one transform write and no layout read. */
type Motion =
  | { kind: 'idle' }
  | { kind: 'press'; pointerId: number; along: number; across: number; t: number }
  | {
      kind: 'drag';
      pointerId: number;
      fromY: number;
      fromPointer: number;
      /** The last pointer position taken, along the axis. */
      pointer: number;
      samples: Sample[];
    }
  | { kind: 'decay'; y0: number; v0: number; t0: number }
  | { kind: 'wheel'; target: number; x0: number; t0: number }
  | {
      kind: 'spring';
      target: number;
      x0: number;
      v0: number;
      t0: number;
      w: number;
      user: boolean;
    };

/** Momentum kept per ms (iOS's normal deceleration rate). */
const DECAY = 0.998;
const LN_DECAY = Math.log(DECAY);
/** Below this (px/ms) a flick or a spring has stopped. */
const REST_SPEED = 0.02;
/** Release velocity is measured over this much of the drag's end (ms). */
const SAMPLE_MS = 80;
/** A pointer step longer than this share of the viewport, within GLITCH_MS of the last one, is dropped. */
const GLITCH_SHARE = 1 / 3;
const GLITCH_MS = 50;
/** Fastest fling (px/ms); real flicks stay below it, a bad sample must not throw the content to an end. */
const MAX_SPEED = 6;
/** Spring stiffness (1/ms) of critically damped glides: settle back from the band, follow a line. */
const BOUNCE_W = 0.022;
const GLIDE_W = 0.011;
/** Time constant (ms) of the wheel's ease-out: a third of a notch lands on the next frame, all of it in ~200 ms. */
const WHEEL_TAU = 40;
/** Px per wheel "line" in line mode, as Chromium scrolls on Windows. */
const LINE_PX = 40;

/** iOS's rubber band: overshoot `distance` past an end shows as this, never more than `size`. */
const rubber = (distance: number, size: number) => size * (1 - 1 / ((distance * 0.55) / size + 1));

export class KineticScroll {
  readonly #viewport: HTMLElement;
  readonly #content: HTMLElement;
  readonly #host: Host;
  readonly #observer: ResizeObserver;
  readonly #horizontal: boolean;
  readonly #dragThreshold: number;
  readonly #snap: number;
  #motion: Motion = { kind: 'idle' };
  #y = 0;
  #max = 0;
  #height = 0;
  #frame = 0;

  constructor(viewport: HTMLElement, content: HTMLElement, host: Host, options: Options = {}) {
    this.#horizontal = options.axis === 'x';
    this.#dragThreshold = options.dragThreshold ?? 0;
    this.#snap = options.snap ?? 0;
    this.#viewport = viewport;
    this.#content = content;
    this.#host = host;
    content.style.willChange = 'transform';
    this.#observer = new ResizeObserver(this.#measure);
    this.#observer.observe(viewport);
    this.#observer.observe(content);
    this.#measure();
    viewport.addEventListener('pointerdown', this.#down);
    viewport.addEventListener('pointermove', this.#move);
    viewport.addEventListener('pointerup', this.#up);
    viewport.addEventListener('pointercancel', this.#cancel);
    viewport.addEventListener('lostpointercapture', this.#lostCapture);
    viewport.addEventListener('wheel', this.#wheel, { passive: false });
  }

  /** Viewport length along the axis in px, as last measured. */
  get size() {
    return this.#height;
  }

  /** Scrolls so `top` is at the viewport's top edge, gliding or at once. */
  scrollTo(top: number, smooth: boolean) {
    const target = this.#clamp(top);
    if (smooth) {
      this.#spring(target, GLIDE_W, false);
    } else {
      this.#motion = { kind: 'idle' };
      this.#paint(target);
    }
  }

  destroy() {
    cancelAnimationFrame(this.#frame);
    this.#observer.disconnect();
    this.#content.style.willChange = '';
    this.#viewport.removeEventListener('pointerdown', this.#down);
    this.#viewport.removeEventListener('pointermove', this.#move);
    this.#viewport.removeEventListener('pointerup', this.#up);
    this.#viewport.removeEventListener('pointercancel', this.#cancel);
    this.#viewport.removeEventListener('lostpointercapture', this.#lostCapture);
    this.#viewport.removeEventListener('wheel', this.#wheel);
  }

  #measure = () => {
    this.#height = this.#horizontal ? this.#viewport.clientWidth : this.#viewport.clientHeight;
    const length = this.#horizontal ? this.#content.offsetWidth : this.#content.offsetHeight;
    this.#max = Math.max(0, length - this.#height);
    if (this.#motion.kind === 'idle' && this.#clamp(this.#y) !== this.#y) {
      this.#paint(this.#clamp(this.#y));
    }
  };

  #clamp = (y: number) => Math.min(this.#max, Math.max(0, y));

  #snapped = (y: number) => (this.#snap ? Math.round(y / this.#snap) * this.#snap : y);

  #pointer = (event: PointerEvent) => (this.#horizontal ? event.clientX : event.clientY);

  #band(y: number) {
    if (y < 0) {
      return -rubber(-y, this.#height);
    }
    return y > this.#max ? this.#max + rubber(y - this.#max, this.#height) : y;
  }

  #paint(y: number) {
    this.#y = y;
    this.#content.style.transform = this.#horizontal
      ? `translate3d(${-y}px, 0, 0)`
      : `translate3d(0, ${-y}px, 0)`;
    this.#host.onMove?.(y);
  }

  #down = (event: PointerEvent) => {
    const motion = this.#motion;
    if (!event.isPrimary || event.button !== 0) {
      return;
    }
    // Injected touch (spacedesk) can report a second finger mid-drag; the one still held keeps the scroll.
    if (motion.kind === 'drag' && this.#viewport.hasPointerCapture(motion.pointerId)) {
      return;
    }
    // A touch on moving content catches it where it is, as native scrolling does.
    cancelAnimationFrame(this.#frame);
    const now = performance.now();
    const along = this.#pointer(event);
    if (this.#dragThreshold) {
      if (motion.kind === 'decay' || motion.kind === 'spring' || motion.kind === 'wheel') {
        this.#viewport.setPointerCapture(event.pointerId);
      }
      this.#motion = {
        kind: 'press',
        pointerId: event.pointerId,
        along,
        across: this.#cross(event),
        t: now,
      };
    } else {
      this.#motion = this.#beginDrag(event.pointerId, along, now);
    }
    this.#host.onInput();
  };

  #cross = (event: PointerEvent) => (this.#horizontal ? event.clientY : event.clientX);

  #beginDrag(pointerId: number, along: number, t: number): Extract<Motion, { kind: 'drag' }> {
    this.#viewport.setPointerCapture(pointerId);
    return {
      kind: 'drag',
      pointerId,
      fromY: this.#y,
      fromPointer: along,
      pointer: along,
      samples: [{ t, y: this.#y }],
    };
  }

  #move = (event: PointerEvent) => {
    let motion = this.#motion;
    if (motion.kind === 'press' && motion.pointerId === event.pointerId) {
      // Without capture, a mouse released outside the viewport never sends its pointerup here.
      if (event.buttons === 0) {
        this.#release(event, false);
        return;
      }
      const along = Math.abs(this.#pointer(event) - motion.along);
      const across = Math.abs(this.#cross(event) - motion.across);
      if (Math.max(along, across) < this.#dragThreshold) {
        return;
      }
      if (along < across) {
        this.#viewport.setPointerCapture(event.pointerId);
        this.scrollTo(this.#y, false);
        this.#host.onRest();
        return;
      }
      const current = this.#pointer(event);
      const now = performance.now();
      const delta = current - motion.along;
      // Strip the drag threshold so crossing it starts from the current pose instead of jumping by the threshold.
      const origin = motion.along + Math.sign(delta) * this.#dragThreshold;
      const startTime = current === origin ? now : Math.max(motion.t, now - 16);
      motion = this.#beginDrag(event.pointerId, origin, startTime);
      this.#motion = motion;
      if (current === origin) {
        return;
      }
    }
    if (motion.kind !== 'drag' || motion.pointerId !== event.pointerId) {
      return;
    }
    const pointer = this.#pointer(event);
    const now = performance.now();
    const last = motion.samples[motion.samples.length - 1];
    // A stray far-off report: no finger crosses a third of the view that fast. A real jump is taken once it holds.
    if (
      Math.abs(pointer - motion.pointer) > this.#height * GLITCH_SHARE &&
      now - last.t < GLITCH_MS
    ) {
      return;
    }
    motion.pointer = pointer;
    const y = this.#band(motion.fromY + motion.fromPointer - pointer);
    motion.samples.push({ t: now, y });
    while (motion.samples.length > 2 && now - motion.samples[0].t > SAMPLE_MS) {
      motion.samples.shift();
    }
    // Painted right away: pointer events already arrive once per frame, so this lands on the next one.
    this.#paint(y);
  };

  #up = (event: PointerEvent) => this.#release(event, true);

  /** A cancelled or stolen pointer settles where it is; flinging on it threw the lyrics to an end. */
  #cancel = (event: PointerEvent) => this.#release(event, false);

  #lostCapture = (event: PointerEvent) => {
    if (event.target === this.#viewport) {
      this.#cancel(event);
    }
  };

  #release(event: PointerEvent, fling: boolean) {
    const motion = this.#motion;
    if (motion.kind === 'press' && motion.pointerId === event.pointerId) {
      // A tap that caught an overscrolled band lets it spring back instead of jumping.
      if (this.#clamp(this.#y) === this.#y) {
        this.scrollTo(this.#y, false);
        this.#host.onRest();
      } else {
        this.#spring(this.#clamp(this.#y), BOUNCE_W, true, 0);
      }
      return;
    }
    if (motion.kind !== 'drag' || motion.pointerId !== event.pointerId) {
      return;
    }
    const last = motion.samples.at(-1) ?? { t: 0, y: this.#y };
    const first = motion.samples[0];
    const now = performance.now();
    // A finger that stopped before lifting throws nothing.
    const thrown =
      !fling || now - last.t > 80 || last.t === first.t
        ? 0
        : (last.y - first.y) / (last.t - first.t);
    const v = Math.max(-MAX_SPEED, Math.min(MAX_SPEED, thrown));
    cancelAnimationFrame(this.#frame);
    this.#paint(last.y);
    if (this.#clamp(last.y) !== last.y) {
      this.#spring(this.#clamp(last.y), BOUNCE_W, true, v);
    } else if (Math.abs(v) > REST_SPEED) {
      this.#motion = { kind: 'decay', y0: last.y, v0: v, t0: this.#frameTime() };
      this.#frame = requestAnimationFrame(this.#step);
    } else if (this.#snapped(last.y) !== last.y) {
      this.#spring(this.#snapped(last.y), BOUNCE_W, true, 0);
    } else {
      this.#motion = { kind: 'idle' };
      this.#host.onRest();
    }
  }

  #frameTime() {
    const frame = document.timeline?.currentTime;
    return typeof frame === 'number' ? frame : performance.now();
  }

  #wheel = (event: WheelEvent) => {
    if (event.ctrlKey || this.#max === 0) {
      return;
    }
    event.preventDefault();
    const scale = event.deltaMode === 1 ? LINE_PX : event.deltaMode === 2 ? this.#height : 1;
    const motion = this.#motion;
    const from = motion.kind === 'wheel' ? motion.target : this.#y;
    const delta = (this.#horizontal && event.deltaX) || event.deltaY;
    // A snapping scale moves one step per notch however far the notch scrolls, so a wheel is a fine control.
    const target = this.#clamp(
      this.#snap ? this.#snapped(from) + Math.sign(delta) * this.#snap : from + delta * scale,
    );
    this.#host.onInput();
    // An ease-out, not a spring: it moves at full speed on the first frame, as native smooth scrolling does. It
    // starts at the last frame's time, so the next frame shows a full frame of progress.
    this.#motion = { kind: 'wheel', target, x0: this.#y - target, t0: this.#frameTime() };
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(this.#step);
  };

  /** Starts a critically damped spring from the current pose, keeping its speed unless one is given. */
  #spring(target: number, w: number, user: boolean, v0 = this.#velocity()) {
    this.#motion = {
      kind: 'spring',
      target,
      x0: this.#y - target,
      v0,
      t0: this.#frameTime(),
      w,
      user,
    };
    cancelAnimationFrame(this.#frame);
    this.#frame = requestAnimationFrame(this.#step);
  }

  #velocity() {
    const motion = this.#motion;
    const t = Math.max(0, this.#frameTime() - ('t0' in motion ? motion.t0 : 0));
    if (motion.kind === 'decay') {
      return motion.v0 * DECAY ** t;
    }
    if (motion.kind === 'spring') {
      const { x0, v0, w } = motion;
      return (v0 - w * (v0 + w * x0) * t) * Math.exp(-w * t);
    }
    if (motion.kind === 'wheel') {
      return (-motion.x0 / WHEEL_TAU) * Math.exp(-t / WHEEL_TAU);
    }
    return 0;
  }

  #step = (now: number) => {
    const motion = this.#motion;
    const t = Math.max(0, now - ('t0' in motion ? motion.t0 : now));
    if (motion.kind === 'decay') {
      const v = motion.v0 * DECAY ** t;
      const y = motion.y0 + (motion.v0 * (DECAY ** t - 1)) / LN_DECAY;
      this.#paint(y);
      if (this.#clamp(y) !== y) {
        // Hitting an end turns what is left of the flick into an overshoot of at most an eighth of the view.
        const cap = (this.#height / 8) * BOUNCE_W * Math.E;
        this.#spring(this.#clamp(y), BOUNCE_W, true, Math.max(-cap, Math.min(cap, v)));
        return;
      }
      if (Math.abs(v) < REST_SPEED) {
        // What is left of the flick (y - v / ln DECAY) glides onto the nearest step.
        if (this.#snap) {
          this.#spring(this.#snapped(y - v / LN_DECAY), BOUNCE_W, true, v);
        } else {
          this.#rest(true);
        }
        return;
      }
    } else if (motion.kind === 'spring') {
      const { target, x0, v0, w } = motion;
      const decay = Math.exp(-w * t);
      const x = (x0 + (v0 + w * x0) * t) * decay;
      const v = (v0 - w * (v0 + w * x0) * t) * decay;
      this.#paint(target + x);
      if (Math.abs(x) < 0.5 && Math.abs(v) < REST_SPEED) {
        this.#paint(target);
        this.#rest(motion.user);
        return;
      }
    } else if (motion.kind === 'wheel') {
      const x = motion.x0 * Math.exp(-t / WHEEL_TAU);
      if (Math.abs(x) < 0.5) {
        this.#paint(motion.target);
        this.#rest(true);
        return;
      }
      this.#paint(motion.target + x);
    } else {
      return;
    }
    this.#frame = requestAnimationFrame(this.#step);
  };

  #rest(user: boolean) {
    this.#motion = { kind: 'idle' };
    if (user) {
      this.#host.onRest();
    }
  }
}
