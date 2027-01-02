// Planar, fixed-hand capture model; neither motion capture nor a biological neural simulation.
const RAD = Math.PI / 180;
const DEG = 1 / RAD;
const DT = 1 / 240;
const STEPS = 6 / DT;
const RECORD_STRIDE = 4;
const clamp = (value, limit) => Math.max(-limit, Math.min(limit, value));

export const HANDSTAND_MODEL = Object.freeze({
  gravity: 9.81,
  proximalMass: 42, distalMass: 30,
  proximalLength: 0.90, distalLength: 0.90, shoulderDistance: 0.58,
  proximalCom: 0.45, distalCom: 0.43,
  proximalInertia: 3, distalInertia: 2.1,
  wristLimit: 70, hipLimit: 110,
  duration: 6, step: DT, sampleRate: 60,
  captureAngleDeg: 40, distalCaptureAngleDeg: 50, hipCaptureAngleDeg: 65,
  settleWindow: 0.5, settleCom: 0.03,
  settleAngleDeg: 2, settleDistalAngleDeg: 4,
  settleVelocityDegS: 5, settleDistalVelocityDegS: 7,
  maxInputAngleDeg: 30, maxInputVelocityDegS: 90,
});

// LQR gain obtained from the upward linearization with
// Q = diag(5000,1000,100,20), R = I and state [q, h, dq, dh] in radians.
// Both feedback controllers use exactly these gains and actuator limits.
// The delay parameters are educational choices, NOT human neural response times.
const GAIN = [
  [1171.26, 272.69, 396.29, 108.5],
  [146.35, 234.58, 69.79, 48.35],
];
export const HANDSTAND_CONTROLLERS = Object.freeze({
  novice: Object.freeze({ startDelay: 0.2, observationDelay: 0.06 }),
  expert: Object.freeze({ startDelay: 0.02, observationDelay: 0.02 }),
});
const M = HANDSTAND_MODEL;
const mass = M.proximalMass + M.distalMass;
const d = M.distalInertia + M.distalMass * M.distalCom ** 2;
const a0 = M.proximalInertia + M.proximalMass * M.proximalCom ** 2 +
  d + M.distalMass * M.proximalLength ** 2;
const coupling = M.distalMass * M.proximalLength * M.distalCom;
const gravityProximal = M.gravity * (M.proximalMass * M.proximalCom + M.distalMass * M.proximalLength);
const gravityDistal = M.gravity * M.distalMass * M.distalCom;
const stableSteps = Math.round(M.settleWindow / DT);

function inputOf({ angleDeg = 6, angularVelocityDegS = 0 } = {}) {
  if (!Number.isFinite(angleDeg) || Math.abs(angleDeg) > M.maxInputAngleDeg ||
      !Number.isFinite(angularVelocityDegS) || Math.abs(angularVelocityDegS) > M.maxInputVelocityDegS) {
    throw new RangeError("Handstand initial state outside supported input limits");
  }
  return { angleDeg, angularVelocityDegS };
}

function coordinates(q, h) {
  const distal = q + h;
  const sx = Math.sin(q), sy = Math.cos(q);
  const dx = Math.sin(distal), dy = Math.cos(distal);
  const hipX = M.proximalLength * sx, hipY = M.proximalLength * sy;
  return {
    shoulderX: M.shoulderDistance * sx, shoulderY: M.shoulderDistance * sy,
    hipX, hipY,
    footX: hipX + M.distalLength * dx,
    footY: hipY + M.distalLength * dy,
    comX: (M.proximalMass * M.proximalCom * sx + M.distalMass * (hipX + M.distalCom * dx)) / mass,
    comY: (M.proximalMass * M.proximalCom * sy + M.distalMass * (hipY + M.distalCom * dy)) / mass,
  };
}

function control(controller, states, step) {
  if (controller === "passive") return [0, 0];
  const c = HANDSTAND_CONTROLLERS[controller];
  if (step < Math.round(c.startDelay / DT)) return [0, 0];
  const observed = states[Math.max(0, step - Math.round(c.observationDelay / DT))];
  return GAIN.map(row => -row.reduce((sum, gain, i) => sum + gain * observed[i], 0));
}

// Euler-Lagrange dynamics with relative hip angle h; positive q tilts right.
// M(q) q'' + C(q,q') + G(q) = tau; semi-implicit Euler velocity update.
function advance(state, wrist, hip) {
  const [q, h, v, u] = state;
  const cos = Math.cos(h), sin = Math.sin(h);
  const a = a0 + 2 * coupling * cos, b = d + coupling * cos;
  const f1 = wrist + coupling * sin * (2 * v * u + u * u) +
    gravityProximal * Math.sin(q) + gravityDistal * Math.sin(q + h);
  const f2 = hip - coupling * sin * v * v + gravityDistal * Math.sin(q + h);
  const det = a * d - b * b;
  const nv = v + DT * (d * f1 - b * f2) / det;
  const nu = u + DT * (a * f2 - b * f1) / det;
  return [q + DT * nv, h + DT * nu, nv, nu];
}

function frameOf(step, state, wristTorque, hipTorque, points) {
  const [q, h, v, u] = state;
  return {
    t: step * DT,
    angleDeg: q * DEG, hipDeg: h * DEG,
    angularVelocityDegS: v * DEG, hipVelocityDegS: u * DEG,
    wristTorque, hipTorque, ...points,
  };
}

function run(input, controller, recordFrames) {
  if (!Object.hasOwn(HANDSTAND_CONTROLLERS, controller) && controller !== "passive")
    throw new RangeError("Unknown handstand controller");
  const states = [[input.angleDeg * RAD, 0, input.angularVelocityDegS * RAD, 0]];
  const frames = [];
  let peakAngleDeg = 0, peakHipDeg = 0, saturated = 0, intervals = 0;
  let stableSince = null, reason = "not-settled", finalStep = STEPS;
  for (let step = 0; step <= STEPS; step++) {
    const state = states[step];
    if (!state.every(Number.isFinite)) throw new RangeError("Non-finite handstand state");
    const [q, h, v, u] = state;
    const points = coordinates(q, h);
    const qDeg = q * DEG, hDeg = h * DEG, distalDeg = (q + h) * DEG;
    peakAngleDeg = Math.max(peakAngleDeg, Math.abs(qDeg));
    peakHipDeg = Math.max(peakHipDeg, Math.abs(hDeg));
    const failed = Math.abs(qDeg) > M.captureAngleDeg ||
      Math.abs(distalDeg) > M.distalCaptureAngleDeg || Math.abs(hDeg) > M.hipCaptureAngleDeg;
    const settled = Math.abs(points.comX) <= M.settleCom &&
      Math.abs(qDeg) <= M.settleAngleDeg && Math.abs(distalDeg) <= M.settleDistalAngleDeg &&
      Math.abs(v * DEG) <= M.settleVelocityDegS && Math.abs((v + u) * DEG) <= M.settleDistalVelocityDegS;
    stableSince = settled ? (stableSince ?? step) : null;

    const raw = control(controller, states, step);
    const wrist = clamp(raw[0], M.wristLimit), hip = clamp(raw[1], M.hipLimit);
    if (recordFrames && (step % RECORD_STRIDE === 0 || failed || step === STEPS))
      frames.push(frameOf(step, state, wrist, hip, points));

    if (failed) {
      reason = "out-of-range";
      finalStep = step;
      break;
    }
    if (step === STEPS) {
      if (stableSince !== null && step - stableSince >= stableSteps) reason = "settled";
      break;
    }
    if (Math.abs(raw[0]) > M.wristLimit || Math.abs(raw[1]) > M.hipLimit) saturated++;
    intervals++;
    states.push(advance(state, wrist, hip));
  }
  const success = reason === "settled";
  return {
    input, controller, success, reason, duration: finalStep * DT, frames,
    summary: {
      settleTime: success ? stableSince * DT : null,
      peakAngleDeg, peakHipDeg, saturationRatio: intervals ? saturated / intervals : 0,
    },
  };
}

export function simulateHandstand(options = {}) {
  return run(inputOf(options), options.controller ?? "expert", true);
}

export const DEFAULT_HANDSTAND_ANGLES = Object.freeze(Array.from({length: 9}, (_, i) => -12 + 3 * i));
export const DEFAULT_HANDSTAND_VELOCITIES = Object.freeze(Array.from({length: 7}, (_, i) => -45 + 15 * i));

export function scanHandstand({ angles = DEFAULT_HANDSTAND_ANGLES, velocities = DEFAULT_HANDSTAND_VELOCITIES } = {}) {
  if (!Array.isArray(angles) || !Array.isArray(velocities) || !angles.length || !velocities.length ||
      angles.length * velocities.length > 1000)
    throw new RangeError("Invalid handstand scan grid");
  const axes = { angles: [...angles], velocities: [...velocities] };
  if (axes.angles.some(a => !Number.isFinite(a) || Math.abs(a) > M.maxInputAngleDeg) ||
      axes.velocities.some(v => !Number.isFinite(v) || Math.abs(v) > M.maxInputVelocityDegS))
    throw new RangeError("Handstand scan axis outside supported input limits");
  const cells = [], counts = { novice: 0, expert: 0, total: angles.length * velocities.length };
  for (const angleDeg of axes.angles) {
    for (const angularVelocityDegS of axes.velocities) {
      const input = inputOf({ angleDeg, angularVelocityDegS });
      const novice = run(input, "novice", false).success;
      const expert = run(input, "expert", false).success;
      cells.push({ ...input, novice, expert });
      counts.novice += Number(novice);
      counts.expert += Number(expert);
    }
  }
  return { ...axes, cells, counts };
}
