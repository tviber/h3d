/** C2 minimum-jerk reference: extension -> 90 degrees -> hold -> extension. */
export const ELBOW_DURATION = 2.8;
export function elbowReference(time: number): {
  q: number;
  dq: number;
  ddq: number;
} {
  let start: number, span: number, a: number, b: number;
  if (time < 0.2) return { q: 0, dq: 0, ddq: 0 };
  if (time < 1.2) {
    start = 0.2;
    span = 1;
    a = 0;
    b = Math.PI / 2;
  } else if (time < 1.6) return { q: Math.PI / 2, dq: 0, ddq: 0 };
  else if (time < 2.6) {
    start = 1.6;
    span = 1;
    a = Math.PI / 2;
    b = 0;
  } else return { q: 0, dq: 0, ddq: 0 };
  const u = (time - start) / span,
    delta = b - a;
  return {
    q: a + delta * (10 * u ** 3 - 15 * u ** 4 + 6 * u ** 5),
    dq: (delta * (30 * u ** 2 - 60 * u ** 3 + 30 * u ** 4)) / span,
    ddq: (delta * (60 * u - 180 * u ** 2 + 120 * u ** 3)) / span ** 2,
  };
}
