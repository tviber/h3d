import assert from 'node:assert/strict';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { getMujoco, loadModel } from '../src/mujoco.ts';
import { loadMuscleExperiments } from '../src/muscle-experiment.ts';
import { muscleForceMap } from '../src/muscle-force-map.ts';
import { requiredElbowTorque } from '../src/muscle-inverse.ts';
import { elbowReference } from '../src/elbow-reference.ts';
import { motionLoss } from '../src/motion-loss.ts';
import { boundedSearch } from '../src/bounded-search.ts';
import {
  trainElbow,
  serializeTraining,
  elbowTrial,
  trainingExperiment,
} from '../src/elbow-training.ts';
import { readFileSync } from 'node:fs';

const config = fileURLToPath(
  new URL('../experiments/muscle-demo.json', import.meta.url),
);
const source = loadMuscleExperiments(config, ['single-elbow'])[0];
const mj = await getMujoco();
it('force maps validate full-range flexor/extensor geometry and contribution sums', () => {
  const model = loadModel(mj, source.modelPath);
  try {
    for (let q = 0; q <= 2.53; q += 0.025) {
      const map = muscleForceMap(
        mj,
        model,
        source.muscles,
        [q],
        [0.3],
        [0.2, 0.6],
      );
      assert.ok(map.muscles[0].momentArms[0] > 0, `biceps must flex at ${q}`);
      assert.ok(map.muscles[1].momentArms[0] < 0);
      assert.ok(map.muscles.every((m) => m.fdMaxError < 1e-7));
      assert.ok(
        Math.abs(
          map.muscles.reduce((s, m) => s + m.torqueContribution[0], 0) -
            map.jointTorques[0],
        ) < 1e-10,
      );
    }
    assert.throws(
      () => muscleForceMap(mj, model, source.muscles, [NaN], [0]),
      /finite/,
    );
    assert.throws(
      () => muscleForceMap(mj, model, source.muscles, [0], [0], [2, 0]),
      /activations/,
    );
  } finally {
    model.delete();
  }
});
it('multi-joint force maps match finite differences across shoulder/elbow postures', () => {
  const e = loadMuscleExperiments(config, ['shoulder-elbow'])[0],
    model = loadModel(mj, e.modelPath);
  try {
    for (const shoulder of [0, 0.7, 1.4])
      for (const elbow of [0.1, 0.8, 1.55, 2.4]) {
        const map = muscleForceMap(
          mj,
          model,
          e.muscles,
          [shoulder, elbow],
          [0.2, -0.3],
        );
        assert.ok(map.muscles.every((m) => m.fdMaxError < 1e-7));
        assert.ok(
          map.muscles.find((m) => m.name === 'biceps_long_head')!
            .momentArms[1] > 0,
        );
        assert.ok(
          map.muscles.find((m) => m.name === 'brachialis')!.momentArms[1] > 0,
        );
        assert.ok(
          map.muscles.find((m) => m.name === 'posterior_deltoid')!
            .momentArms[0] < 0,
        );
        for (const name of ['biceps_long_head', 'triceps_long_head'])
          assert.ok(
            map.muscles
              .find((m) => m.name === name)!
              .momentArms.every((r) => Math.abs(r) > 1e-5),
          );
      }
  } finally {
    model.delete();
  }
});
it('MuJoCo inverse torque reproduces requested acceleration under gravity and damping', () => {
  const model = loadModel(mj, source.modelPath),
    data = new mj.MjData(model);
  try {
    for (const q of [0.1, 0.7, Math.PI / 2])
      for (const dq of [-1, 0, 1])
        for (const ddq of [-2, 0, 3]) {
          const inverse = requiredElbowTorque(
            mj,
            model,
            source.muscles,
            q,
            dq,
            ddq,
          );
          mj.mj_resetData(model, data);
          data.qpos[0] = q;
          data.qvel[0] = dq;
          data.ctrl[0] = inverse.requiredTorque / model.actuator_gear[0];
          mj.mj_forward(model, data);
          assert.ok(Math.abs(data.qacc[0] - ddq) < 1e-10);
          assert.ok(Math.abs(inverse.residual) < 1e-6);
          assert.equal(inverse.unreachable, false);
        }
    const impossible = requiredElbowTorque(
      mj,
      model,
      source.muscles,
      1.5,
      0,
      1e5,
    );
    assert.equal(impossible.unreachable, true);
    assert.ok(Math.abs(impossible.residual) > 100);
  } finally {
    data.delete();
    model.delete();
  }
});
it('reference has analytical velocities/accelerations and C2 segment boundaries', () => {
  const h = 1e-5;
  for (const t of [0.3, 0.6, 1, 1.3, 1.8, 2.2]) {
    const l = elbowReference(t - h),
      r = elbowReference(t + h),
      s = elbowReference(t);
    assert.ok(Math.abs((r.q - l.q) / (2 * h) - s.dq) < 1e-6);
    assert.ok(Math.abs((r.dq - l.dq) / (2 * h) - s.ddq) < 1e-5);
  }
  for (const t of [0.2, 1.2, 1.6, 2.6])
    assert.ok(
      Math.abs(elbowReference(t + h).ddq - elbowReference(t - h).ddq) < 0.002,
    );
});
it('normalized loss reports each term and integrates rates independently of sample count', () => {
  const sample = (n: number) =>
    Array.from({ length: n + 1 }, (_, i) => ({
      time: i / n,
      q: Math.PI / 2,
      dq: 3,
      targetQ: 0,
      targetDq: 0,
      activation: [i / n, i / n],
    }));
  const a = motionLoss(sample(10)),
    b = motionLoss(sample(100));
  assert.ok(Math.abs(a.pose - 1) < 1e-12);
  assert.ok(Math.abs(a.velocity - 1) < 1e-12);
  assert.ok(Math.abs(a.smoothness - 0.01) < 1e-12);
  assert.ok(Math.abs(b.smoothness - a.smoothness) < 1e-12);
  assert.ok(Math.abs(b.activation - 1 / 3) < 0.0001);
  assert.equal(a.maxErrorRad, Math.PI / 2);
  assert.ok(a.total > a.pose);
  assert.throws(
    () => motionLoss([{ ...sample(2)[0], q: NaN }, sample(2)[1]]),
    /invalid/,
  );
});
it('bounded optimizer is reproducible, improves a constrained objective and records every trial', () => {
  const objective = (p: number[]) => {
    assert.ok(p.every((x) => x >= 0 && x <= 1));
    return (p[0] - 0.2) ** 2 + (p[1] - 0.7) ** 2;
  };
  const a = boundedSearch([0.8, 0.1], objective),
    b = boundedSearch([0.8, 0.1], objective);
  assert.deepEqual(a, b);
  assert.ok(a.loss < 0.001);
  assert.ok(a.history.length > 20);
  assert.ok(
    a.history.every((e, i) => !i || e.bestLoss <= a.history[i - 1].bestLoss),
  );
  assert.throws(() => boundedSearch([NaN], objective), /parameters/);
});
it('real multi-trial elbow training improves an inverse-dynamics baseline and exports feedback comparison', () => {
  const model = loadModel(mj, source.modelPath);
  try {
    const result = trainElbow(mj, model, source, { sweeps: 2 });
    assert.ok(result.history.length > 40);
    assert.ok(result.optimized.loss.pose < result.initial.loss.pose * 0.6);
    assert.ok(result.optimized.loss.total < result.initial.loss.total * 0.6);
    assert.ok(result.feedback.loss.total < result.initial.loss.total);
    assert.ok(
      result.inverse.every(
        (x) => !x.unreachable && Math.abs(x.residual) < 1e-6,
      ),
    );
    assert.ok(result.optimized.diagnostics.maxTorqueError < 1e-10);
    assert.ok(result.optimized.diagnostics.maxActivation < 1);
    assert.ok(result.config.recorderMaxError < 1e-10);
    const repeated = elbowTrial(
      mj,
      model,
      trainingExperiment(source),
      result.parameters,
    );
    assert.deepEqual(repeated.loss, result.optimized.loss);
    const json = serializeTraining(result),
      parsed = JSON.parse(json);
    assert.equal(JSON.stringify(parsed), JSON.stringify(result));
    assert.equal(parsed.clips.length, 4);
    assert.equal(parsed.history.length, result.history.length);
    assert.throws(
      () => serializeTraining({ ...result, initialParameters: [NaN] }),
      /non-finite/,
    );
    assert.ok(result.clips.every((c) => c.samples.at(-1)!.time === 2.8));
    // Only the initial-condition write is permitted in the forward rollout.
    const code = readFileSync(
      new URL('../src/elbow-training.ts', import.meta.url),
      'utf8',
    )
      .split('export function elbowTrial')[1]
      .split('function referenceAt')[0];
    assert.equal((code.match(/data\.qpos\[0\]\s*=/g) || []).length, 1);
  } finally {
    model.delete();
  }
});
