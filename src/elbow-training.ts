import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { advanceActivations } from './motor-control.ts';
import { createMuscleSystem, evaluateMuscles } from './muscle-model.ts';
import { muscleForceMap } from './muscle-force-map.ts';
import { requiredElbowTorque } from './muscle-inverse.ts';
import { elbowReference, ELBOW_DURATION } from './elbow-reference.ts';
import {
  motionLoss,
  LOSS_SCALES,
  LOSS_WEIGHTS,
  type LossSample,
} from './motion-loss.ts';
import { boundedSearch, type SearchEntry } from './bounded-search.ts';
import { simulateMuscleExperiment } from './muscle-simulate.ts';
import { toMotionClip, type MotionClip } from './motion-clip.ts';
import type { MuscleExperiment } from './muscle-experiment.ts';
import type { MjModel, Mujoco } from './mujoco.ts';

export const CONTROL_TIMES = [
  0, 0.2, 0.45, 0.7, 0.95, 1.2, 1.4, 1.6, 1.85, 2.1, 2.35, 2.6, 2.8,
];
/** 26 bounded excitation knots, C1 interpolation; no state feedback in optimized trials. */
export function excitationAt(
  parameters: readonly number[],
  time: number,
): Float64Array {
  if (parameters.length !== CONTROL_TIMES.length * 2)
    throw new Error('expected 26 excitation knots');
  let i = 0;
  while (i < CONTROL_TIMES.length - 2 && time > CONTROL_TIMES[i + 1]) i++;
  const u = Math.max(
      0,
      Math.min(
        1,
        (time - CONTROL_TIMES[i]) / (CONTROL_TIMES[i + 1] - CONTROL_TIMES[i]),
      ),
    ),
    h = u * u * (3 - 2 * u);
  return Float64Array.from(
    [0, 1],
    (m) => parameters[2 * i + m] * (1 - h) + parameters[2 * (i + 1) + m] * h,
  );
}
export function trainingExperiment(source: MuscleExperiment): MuscleExperiment {
  if (source.rig.kind !== 'elbow' || source.muscles.length !== 2)
    throw new Error('single elbow with two muscles required');
  return {
    ...source,
    id: 'elbow-training',
    label: '单肘训练 · 伸直 / 90° 保持 / 返回',
    duration: ELBOW_DURATION,
    initialPoseRad: { elbow_flex: 0 },
    feedback: undefined,
    controllers: source.muscles.map((m) => ({
      muscle: m.name,
      baseline: 0,
      pulses: [],
    })),
    phases: [
      { label: '准备', start: 0, end: 0.2 },
      { label: '屈肘', start: 0.2, end: 1.2 },
      { label: '保持', start: 1.2, end: 1.6 },
      { label: '返回', start: 1.6, end: 2.6 },
      { label: '结束', start: 2.6, end: 2.8 },
    ],
  };
}

/** Fast objective rollouts use the same force model, actuator and activation integration as the recorder. */
export function elbowTrial(
  mj: Mujoco,
  model: MjModel,
  experiment: MuscleExperiment,
  parameters: readonly number[],
) {
  if (
    model.nq !== 1 ||
    model.nv !== 1 ||
    model.nu !== 1 ||
    parameters.some((p) => !Number.isFinite(p) || p < 0 || p > 1)
  )
    throw new Error('invalid elbow trial');
  const data = new mj.MjData(model),
    system = createMuscleSystem(mj, model, experiment.muscles);
  const activation = new Float64Array(2),
    samples: (LossSample & {
      requestedTorque: number;
      appliedTorque: number;
    })[] = [];
  const dt = model.opt.timestep,
    steps = Math.round(experiment.duration / dt),
    gear = model.actuator_gear[0];
  let maxTorqueError = 0,
    limitViolation = 0,
    saturationSteps = 0,
    maxActivation = 0;
  try {
    mj.mj_resetData(model, data); // All MuJoCo state, including warm start, controls and forces.
    data.qpos[0] = experiment.initialPoseRad.elbow_flex; // Initial condition only, before integration.
    for (let k = 0; k <= steps; k++) {
      const time = k * dt;
      if (Math.abs(data.time - time) > 1e-8)
        throw new Error('MuJoCo time reset or integration discontinuity');
      mj.mj_forward(model, data);
      const result = evaluateMuscles(system, data, activation);
      data.ctrl[0] = result.jointTorques[0] / gear;
      mj.mj_forward(model, data);
      maxTorqueError = Math.max(
        maxTorqueError,
        Math.abs(data.qfrc_actuator[0] - result.jointTorques[0]),
      );
      limitViolation = Math.max(
        limitViolation,
        model.jnt_range[0] - data.qpos[0],
        data.qpos[0] - model.jnt_range[1],
      );
      if (activation.some((a) => a >= 0.999)) saturationSteps++;
      maxActivation = Math.max(maxActivation, ...activation);
      if (
        !Number.isFinite(data.qpos[0]) ||
        !Number.isFinite(data.qvel[0]) ||
        Math.abs(data.qvel[0]) > 100 ||
        !result.states.every((s) => Number.isFinite(s.force))
      )
        throw new Error('divergent trial');
      const ref = elbowReference(time);
      samples.push({
        time,
        q: data.qpos[0],
        dq: data.qvel[0],
        targetQ: ref.q,
        targetDq: ref.dq,
        activation: Array.from(activation),
        requestedTorque: result.jointTorques[0],
        appliedTorque: data.qfrc_actuator[0],
      });
      if (k === steps) break;
      const target = excitationAt(parameters, time);
      mj.mj_step(model, data); // No position writes inside the rollout.
      activation.set(
        advanceActivations(
          activation,
          target,
          experiment.controllers,
          experiment.muscles,
          dt,
        ),
      );
    }
    return {
      loss: motionLoss(samples),
      samples,
      diagnostics: {
        maxTorqueError,
        limitViolationRad: Math.max(0, limitViolation),
        saturationFraction: saturationSteps / (steps + 1),
        maxActivation,
      },
    };
  } finally {
    data.delete();
  }
}
function referenceAt(time: number) {
  const r = elbowReference(time);
  return { positions: { elbow_flex: r.q }, velocities: { elbow_flex: r.dq } };
}
function recordingTrial(
  recording: ReturnType<typeof simulateMuscleExperiment>,
) {
  const samples = Array.from(recording.times, (time, k) => {
    const r = elbowReference(time);
    return {
      time,
      q: recording.jointColumns.get('angle_elbow_flex')![k],
      dq: recording.jointColumns.get('velocity_elbow_flex')![k],
      targetQ: r.q,
      targetDq: r.dq,
      requestedTorque: recording.jointColumns.get(
        'requested_torque_elbow_flex',
      )![k],
      appliedTorque: recording.jointColumns.get('torque_elbow_flex')![k],
      activation: recording.muscles.map(
        (m) => recording.muscleColumns.get(`activation_${m}`)![k],
      ),
    };
  });
  return { loss: motionLoss(samples), samples };
}
function referenceClip(
  mj: Mujoco,
  model: MjModel,
  template: MotionClip,
): MotionClip {
  const clip = structuredClone(template);
  clip.id = 'training-reference';
  clip.label = 'Reference · 目标动作（运动学）';
  clip.provenance = {
    kind: 'reference',
    method: 'C2 minimum jerk; forward kinematics only',
  };
  clip.rig.muscles = [];
  const data = new mj.MjData(model);
  try {
    for (const sample of clip.samples) {
      const r = elbowReference(sample.time);
      data.qpos[0] = r.q;
      data.qvel[0] = r.dq;
      mj.mj_forward(model, data);
      sample.joints = { elbow_flex: { angle: r.q, velocity: r.dq } };
      sample.muscles = {};
      sample.tendonPaths = {};
      for (const [name, alias] of [
        ['shoulder', 'rightShoulder'],
        ['elbow', 'rightElbow'],
        ['wrist', 'rightWrist'],
        ['hand', 'rightHand'],
      ]) {
        const id = mj.mj_name2id(model, mj.mjtObj.mjOBJ_SITE.value, name);
        const p = Array.from(data.site_xpos.slice(3 * id, 3 * id + 3)) as [
          number,
          number,
          number,
        ];
        sample.positions[name] = p;
        sample.positions[alias] = p;
      }
      sample.bodies = Object.fromEntries(
        (clip.rig.bodies ?? []).map((b) => [
          b.name,
          {
            position: Array.from(data.xpos.slice(3 * b.id, 3 * b.id + 3)) as [
              number,
              number,
              number,
            ],
            quaternion: Array.from(
              data.xquat.slice(4 * b.id, 4 * b.id + 4),
            ) as [number, number, number, number],
          },
        ]),
      );
      sample.com = [
        data.subtree_com[0],
        data.subtree_com[1],
        data.subtree_com[2],
      ];
      sample.regionalPower = { 'lower-body': 0, trunk: 0, 'upper-body': 0 };
    }
  } finally {
    data.delete();
  }
  return clip;
}
export function trainElbow(
  mj: Mujoco,
  model: MjModel,
  source: MuscleExperiment,
  options: { sweeps?: number; onTrial?: (entry: SearchEntry) => void } = {},
) {
  const experiment = trainingExperiment(source);
  const inverse = Array.from({ length: 281 }, (_, k) => {
    const time = k / 100,
      r = elbowReference(time);
    return {
      time,
      ...requiredElbowTorque(mj, model, experiment.muscles, r.q, r.dq, r.ddq),
    };
  });
  const initialParameters = CONTROL_TIMES.flatMap((t) => {
    const r = elbowReference(t);
    return requiredElbowTorque(mj, model, experiment.muscles, r.q, r.dq, r.ddq)
      .activations;
  });
  const initial = elbowTrial(mj, model, experiment, initialParameters);
  const search = boundedSearch(
    initialParameters,
    (p) => elbowTrial(mj, model, experiment, p).loss.total,
    options,
  );
  const optimized = elbowTrial(mj, model, experiment, search.parameters);
  const record = (p: number[], id: string, label: string) => {
    const e = { ...experiment, id, label };
    return toMotionClip(
      e,
      simulateMuscleExperiment(mj, model, e, {
        excitationAt: (t) => excitationAt(p, t),
      }),
    );
  };
  const initialClip = record(
    initialParameters,
    'training-initial',
    'Initial · 逆动力学初始控制',
  );
  const optimizedClip = record(
    search.parameters,
    'training-optimized',
    'Optimized · 肌肉正向动力学',
  );
  // Existing feedback recruitment/control law, using the same C2 reference and original shoulder-elbow gains.
  const feedbackExperiment = {
    ...experiment,
    id: 'training-feedback',
    label: 'Feedback · 现有反馈控制',
    feedback: {
      type: 'trajectory' as const,
      keyframes: [
        { time: 0, joints: { elbow_flex: 0 } },
        { time: 2.8, joints: { elbow_flex: 0 } },
      ],
      gains: { elbow_flex: { kp: 32, kd: 8 } },
      effortRegularization: 0.1,
    },
  };
  const feedbackRecording = simulateMuscleExperiment(
    mj,
    model,
    feedbackExperiment,
    { referenceAt },
  );
  const feedback = recordingTrial(feedbackRecording);
  // Recorder is a separately instrumented path; detect drift from objective trials.
  const recorderError = Math.max(
    ...optimizedClip.samples.map((s) =>
      Math.abs(
        s.joints.elbow_flex.angle -
          optimized.samples[Math.round(s.time / model.opt.timestep)].q,
      ),
    ),
  );
  if (recorderError > 1e-9)
    throw new Error(`objective / recorder mismatch: ${recorderError}`);
  const downsample = <T extends { samples: LossSample[] }>(trial: T) => ({
    ...trial,
    samples: trial.samples
      .filter((_, i) => i % 10 === 0 || i === trial.samples.length - 1)
      .map((s) => ({
        ...s,
        forceMap: muscleForceMap(
          mj,
          model,
          experiment.muscles,
          [s.q],
          [s.dq],
          s.activation,
        ),
      })),
  });
  return {
    schemaVersion: 'h3d.training.v1' as const,
    experiment: 'single-elbow',
    config: {
      algorithm: 'deterministic bounded coordinate search',
      seed: null,
      sweeps: options.sweeps ?? 12,
      initialSearchStep: 0.08,
      searchStepReduction: 'halve after a sweep with no improvement',
      timestep: model.opt.timestep,
      duration: experiment.duration,
      initialQ: 0,
      initialDq: 0,
      initialActivations: [0, 0],
      controlTimes: CONTROL_TIMES,
      parameterBounds: [0, 1],
      muscles: experiment.muscles,
      lossScales: LOSS_SCALES,
      lossWeights: LOSS_WEIGHTS,
      gravity: Array.from(model.opt.gravity),
      modelSha256: createHash('sha256')
        .update(readFileSync(experiment.modelPath))
        .digest('hex'),
      feedbackGains: { kp: 32, kd: 8 },
      recorderMaxError: recorderError,
    },
    initialParameters,
    parameters: search.parameters,
    history: search.history,
    inverse,
    forceMaps: [0, 0.4, 0.8, 1.2, Math.PI / 2, 2, 2.5].map((q) =>
      muscleForceMap(mj, model, experiment.muscles, [q], [0], [0.5, 0.5]),
    ),
    initial: downsample(initial),
    optimized: downsample(optimized),
    feedback: downsample(feedback),
    clips: [
      referenceClip(mj, model, optimizedClip),
      initialClip,
      optimizedClip,
      toMotionClip(feedbackExperiment, feedbackRecording),
    ],
    status:
      optimized.loss.pose < initial.loss.pose * 0.8
        ? 'improved'
        : 'no-clear-improvement',
    limitations: [
      'Reduced 1-DOF model, uncalibrated geometry and Hill parameters',
      'Rigid tendon, no pennation, fatigue or electromechanical delay',
      'Feedforward excitation knots do not guarantee robustness to perturbations',
      'Inverse dynamics assumes contact-free elbow with gravity and damping, no external load',
    ],
  };
}
export type ElbowTrainingResult = ReturnType<typeof trainElbow>;
export function serializeTraining(result: ElbowTrainingResult): string {
  return (
    JSON.stringify(result, (_key, value) => {
      if (typeof value === 'number' && !Number.isFinite(value))
        throw new Error('non-finite training data');
      return value;
    }) + '\n'
  );
}
