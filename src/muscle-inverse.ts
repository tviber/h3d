import {
  createMuscleSystem,
  evaluateMuscles,
  type MuscleDefinition,
} from './muscle-model.ts';
import { solveMuscleActivations } from './motor-control.ts';
import type { MjModel, Mujoco } from './mujoco.ts';

/** Isolated contact-free 1-DOF inverse dynamics. qfrc_inverse includes damping and gravity.
 * No external loads are applied in this experiment; contact models are deliberately rejected. */
export function requiredElbowTorque(
  mj: Mujoco,
  model: MjModel,
  definitions: readonly MuscleDefinition[],
  q: number,
  dq: number,
  ddq: number,
) {
  if (
    model.nv !== 1 ||
    model.nq !== 1 ||
    model.nu !== 1 ||
    model.njnt !== 1 ||
    model.jnt_type[0] !== mj.mjtJoint.mjJNT_HINGE.value
  )
    throw new Error('inverse experiment requires the single hinge elbow model');
  if (!(model.opt.disableflags & mj.mjtDisableBit.mjDSBL_CONTACT.value))
    throw new Error('contact must be disabled for elbow inverse dynamics');
  if (![q, dq, ddq].every(Number.isFinite))
    throw new Error('reference state must be finite');
  const data = new mj.MjData(model);
  try {
    mj.mj_resetData(model, data);
    data.qpos[0] = q;
    data.qvel[0] = dq;
    mj.mj_forward(model, data);
    if (data.ncon)
      throw new Error(
        'contact inverse dynamics is outside the single-elbow contract',
      );
    data.qacc[0] = ddq;
    mj.mj_inverse(model, data);
    const requiredTorque = data.qfrc_inverse[0];
    const system = createMuscleSystem(mj, model, definitions);
    const passive = evaluateMuscles(
      system,
      data,
      definitions.map(() => 0),
    );
    const full = evaluateMuscles(
      system,
      data,
      definitions.map(() => 1),
    );
    const activations = solveMuscleActivations({
      targetTorques: [requiredTorque],
      passiveTorques: passive.jointTorques,
      muscleBasis: full.states.map((s) => ({
        momentArms: s.momentArms,
        activeForce: s.activeForce,
      })),
      baseline: definitions.map(() => 0),
      dofs: [0],
      regularization: 1e-8,
      iterations: 60,
    });
    const recruited = evaluateMuscles(system, data, activations)
      .jointTorques[0];
    const capacity = full.states.map((s) => s.momentArms[0] * s.activeForce);
    const minTorque =
      passive.jointTorques[0] +
      capacity.reduce((s, x) => s + Math.min(0, x), 0);
    const maxTorque =
      passive.jointTorques[0] +
      capacity.reduce((s, x) => s + Math.max(0, x), 0);
    return {
      q,
      dq,
      ddq,
      requiredTorque,
      activations: Array.from(activations),
      recruitedTorque: recruited,
      residual: requiredTorque - recruited,
      minTorque,
      maxTorque,
      unreachable:
        requiredTorque < minTorque - 1e-4 ||
        requiredTorque > maxTorque + 1e-4 ||
        Math.abs(requiredTorque) > Math.abs(model.actuator_gear[0]),
    };
  } finally {
    data.delete();
  }
}
