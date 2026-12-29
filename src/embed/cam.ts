// The 3D camera as the embed's `cam` parameter (SPEC.md §2.11): azimuth and elevation in degrees, zoom as a factor of
// the data's framing. Azimuth 0 looks along component 2 (1 to the right, 3 up), growing counter-clockwise seen from
// above, so the default 30 is the app's turntable at yaw −60°; elevation is the angle above the 1–2 plane. Zoom 1 shows
// all the data, 2 is twice as close. The camera's target (Shift + drag) is not part of it.
// Pure: tested by scripts/test-embed.mjs.
import type { CameraState } from '../lib/plot/camera3d';

export type Cam = { az: number; el: number; zoom: number };

export const CAM_DEFAULT: Readonly<Cam> = Object.freeze({ az: 30, el: 20, zoom: 1 });
/** elevation within ±88° (the turntable stops short of the poles: camera3d's PITCH_MAX is 88.8°) */
export const EL_MAX = 88;
/** zoom from a fifth of the framing to 20 times closer (inside camera3d's DIST_MIN/DIST_MAX at any frame shape) */
export const ZOOM_MIN = 0.2;
export const ZOOM_MAX = 20;
/** the keyboard's steps: the arrows turn by this many degrees, + and − zoom by this factor */
export const KEY_DEG = 15;
export const KEY_ZOOM = 1.25;
/** the intro turn (SPEC §2.11): 180° of azimuth onto the starting camera over 3 s, ease-out */
export const INTRO_DEG = 180;
export const INTRO_MS = 3000;

/** Whether the intro turn plays when a 3D plot first draws: on unless `intro=0`; not under reduced motion or in a
 *  hidden tab (the no-WebGL fallback has no 3D plot to turn). */
export function introPlays(intro: string | undefined, reducedMotion: boolean, hidden: boolean): boolean {
  return intro !== '0' && !reducedMotion && !hidden;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const DEG = Math.PI / 180;

/** Azimuth into [−180, 180). */
export const wrapAz = (a: number) => {
  const w = ((((a + 180) % 360) + 360) % 360) - 180;
  return Object.is(w, -0) ? 0 : w;
};

/** Clamped into the camera's limits, rounded as written (degrees to 0.1, zoom to 0.01). */
export function clampCam(c: Cam): Cam {
  const r1 = (v: number) => Math.round(v * 10) / 10 || 0;
  return { az: r1(wrapAz(c.az)), el: r1(clamp(c.el, -EL_MAX, EL_MAX)), zoom: Math.round(clamp(c.zoom, ZOOM_MIN, ZOOM_MAX) * 100) / 100 };
}

/** `az,el,zoom`: three plain decimal numbers (no exponent, no NaN or Infinity), each 12 characters at most; clamped. */
export function parseCam(v: string): Cam | null {
  const m = /^(-?\d{1,6}(?:\.\d{1,4})?),(-?\d{1,6}(?:\.\d{1,4})?),(\d{1,6}(?:\.\d{1,4})?)$/.exec(v.replace(/\s+/g, ''));
  if (!m) return null;
  const [az, el, zoom] = [+m[1], +m[2], +m[3]];
  if (![az, el, zoom].every(Number.isFinite) || zoom <= 0) return null;
  return clampCam({ az, el, zoom });
}

export const fmtCam = (c: Cam): string => {
  const k = clampCam(c);
  return `${k.az},${k.el},${k.zoom}`;
};

export const sameCam = (a: Cam, b: Cam) => fmtCam(a) === fmtCam(b);

/** The renderer's camera for `c`, given the distance at which the data fits (`fit`, zoom 1), aimed at `target`. */
export function toCamera(c: Cam, fit: number, target: [number, number, number] = [0, 0, 0]): CameraState {
  const k = clampCam(c);
  return { yaw: (k.az - 90) * DEG, pitch: k.el * DEG, dist: fit / k.zoom, target: [target[0], target[1], target[2]] };
}

/** `cam` of the renderer's camera (unrounded; fmtCam rounds it). */
export function fromCamera(s: CameraState, fit: number): Cam {
  return { az: wrapAz(s.yaw / DEG + 90), el: s.pitch / DEG, zoom: fit > 0 && s.dist > 0 ? fit / s.dist : 1 };
}

/** A key on the focused 3D plot: the arrows turn by KEY_DEG as a drag that way would (→ turns the front to the right,
 *  ↑ tips it up), + and − zoom, 0 resets; null for any other key. */
export function keyStep(c: Cam, key: string): Cam | 'reset' | null {
  switch (key) {
    case 'ArrowLeft':
      return clampCam({ ...c, az: c.az + KEY_DEG });
    case 'ArrowRight':
      return clampCam({ ...c, az: c.az - KEY_DEG });
    case 'ArrowUp':
      return clampCam({ ...c, el: c.el - KEY_DEG });
    case 'ArrowDown':
      return clampCam({ ...c, el: c.el + KEY_DEG });
    case '+':
    case '=':
      return clampCam({ ...c, zoom: c.zoom * KEY_ZOOM });
    case '-':
    case '_':
    case '\u2212':
      return clampCam({ ...c, zoom: c.zoom / KEY_ZOOM });
    case '0':
      return 'reset';
    default:
      return null;
  }
}
