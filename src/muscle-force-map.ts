import {
  createMuscleSystem,
  evaluateMuscles,
  type MuscleDefinition,
} from './muscle-model.ts';
import type { MjModel, Mujoco } from './mujoco.ts';

/** Independent analysis state; never mutates a running simulation. All values use SI units. */
export function muscleForceMap(
  mj: Mujoco,
  model: MjModel,
  definitions: readonly MuscleDefinition[],
  q: readonly number[],
  dq: readonly number[],
  activations: readonly number[] = definitions.map(() => 0),
) {
  if (
    q.length !== model.nq ||
    dq.length !== model.nv ||
    ![...q, ...dq, ...activations].every(Number.isFinite)
  )
    throw new Error('finite q/dq with model dimensions required');
  if (
    activations.length !== definitions.length ||
    activations.some((a) => a < 0 || a > 1)
  )
    throw new Error('activations must match muscles and lie in [0,1]');
  const data = new mj.MjData(model);
  try {
    data.qpos.set(q);
    data.qvel.set(dq);
    mj.mj_forward(model, data);
    const system = createMuscleSystem(mj, model, definitions);
    const current = evaluateMuscles(system, data, activations);
    const full = evaluateMuscles(
      system,
      data,
      definitions.map(() => 1),
    );
    const relaxed = evaluateMuscles(
      system,
      data,
      definitions.map(() => 0),
    );
    // Numerical perturbations in generalized velocity coordinates also support quaternion joints.
    const h = 1e-6,
      qBuffer = new mj.DoubleBuffer(model.nq),
      direction = new Array<number>(model.nv).fill(0);
    const finiteDifference = definitions.map(() => new Array<number>(model.nv));
    try {
      for (let dof = 0; dof < model.nv; dof++) {
        direction.fill(0);
        direction[dof] = 1;
        qBuffer.GetView().set(q);
        mj.mj_integratePos(model, qBuffer, direction, h);
        data.qpos.set(qBuffer.GetView());
        mj.mj_forward(model, data);
        const plus = system.tendonIds.map((id) => data.ten_length[id]);
        qBuffer.GetView().set(q);
        mj.mj_integratePos(model, qBuffer, direction, -h);
        data.qpos.set(qBuffer.GetView());
        mj.mj_forward(model, data);
        system.tendonIds.forEach((id, i) => {
          finiteDifference[i][dof] = -(plus[i] - data.ten_length[id]) / (2 * h);
        });
      }
    } finally {
      qBuffer.delete();
    }
    return {
      q: [...q],
      dq: [...dq],
      jointTorques: Array.from(current.jointTorques),
      muscles: current.states.map((s, i) => ({
        name: s.name,
        tendonLength: s.tendonLength,
        tendonVelocity: s.tendonVelocity,
        activation: s.activation,
        saturated: s.activation >= 0.999,
        force: s.force,
        momentArms: Array.from(s.momentArms),
        finiteDifference: finiteDifference[i],
        direction: Array.from(s.momentArms, (r) =>
          Math.abs(r) < 1e-10 ? 0 : Math.sign(r),
        ),
        torqueContribution: Array.from(s.momentArms, (r) => r * s.force),
        passiveTorque: Array.from(
          s.momentArms,
          (r) => r * relaxed.states[i].force,
        ),
        activeTorqueCapacity: Array.from(
          s.momentArms,
          (r) => r * full.states[i].activeForce,
        ),
        fdMaxError: Math.max(
          ...s.momentArms.map((r, j) => Math.abs(r - finiteDifference[i][j])),
        ),
      })),
    };
  } finally {
    data.delete();
  }
}
