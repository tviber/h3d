export interface LossSample {
  time: number;
  q: number;
  dq: number;
  targetQ: number;
  targetDq: number;
  activation: number[];
}
export const LOSS_SCALES = {
  pose: Math.PI / 2,
  velocity: 3,
  activation: 1,
  activationRate: 10,
};
export const LOSS_WEIGHTS = {
  pose: 1,
  velocity: 0.05,
  activation: 0.001,
  smoothness: 0.0001,
};
/** Time-integrated dimensionless errors; independent of trajectory sample frequency. */
export function motionLoss(samples: readonly LossSample[]) {
  if (samples.length < 2) throw new Error('loss requires two or more samples');
  let pose = 0,
    velocity = 0,
    activation = 0,
    smoothness = 0,
    maxError = 0;
  const count = samples[0].activation.length;
  if (!count) throw new Error('loss requires activations');
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    if (
      ![s.time, s.q, s.dq, s.targetQ, s.targetDq, ...s.activation].every(
        Number.isFinite,
      ) ||
      s.activation.length !== count ||
      s.activation.some((a) => a < 0 || a > 1)
    )
      throw new Error('invalid loss sample');
    maxError = Math.max(maxError, Math.abs(s.q - s.targetQ));
    if (!i) continue;
    const p = samples[i - 1],
      dt = s.time - p.time;
    if (!(dt > 0)) throw new Error('loss times must increase');
    pose +=
      (dt *
        (((s.q - s.targetQ) / LOSS_SCALES.pose) ** 2 +
          ((p.q - p.targetQ) / LOSS_SCALES.pose) ** 2)) /
      2;
    velocity +=
      (dt *
        (((s.dq - s.targetDq) / LOSS_SCALES.velocity) ** 2 +
          ((p.dq - p.targetDq) / LOSS_SCALES.velocity) ** 2)) /
      2;
    activation +=
      (dt *
        s.activation.reduce(
          (sum, a, j) => sum + (a * a + p.activation[j] ** 2) / 2,
          0,
        )) /
      count;
    smoothness +=
      (dt *
        s.activation.reduce(
          (sum, a, j) =>
            sum +
            ((a - p.activation[j]) / dt / LOSS_SCALES.activationRate) ** 2,
          0,
        )) /
      count;
  }
  const duration = samples.at(-1)!.time - samples[0].time;
  pose /= duration;
  velocity /= duration;
  activation /= duration;
  smoothness /= duration;
  return {
    pose,
    velocity,
    activation,
    smoothness,
    total:
      pose +
      LOSS_WEIGHTS.velocity * velocity +
      LOSS_WEIGHTS.activation * activation +
      LOSS_WEIGHTS.smoothness * smoothness,
    maxErrorRad: maxError,
    rmseDeg: Math.sqrt(pose) * 90,
  };
}
