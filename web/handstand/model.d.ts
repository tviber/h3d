export type Controller = "novice" | "expert" | "passive";
export interface HandstandInput { angleDeg: number; angularVelocityDegS: number; }
export interface HandstandFrame {
  t: number;
  angleDeg: number;
  hipDeg: number;
  angularVelocityDegS: number;
  hipVelocityDegS: number;
  wristTorque: number;
  hipTorque: number;
  comX: number;
  comY: number;
  shoulderX: number;
  shoulderY: number;
  hipX: number;
  hipY: number;
  footX: number;
  footY: number;
}
export interface HandstandResult {
  input: HandstandInput;
  controller: Controller;
  success: boolean;
  reason: "settled" | "out-of-range" | "not-settled";
  duration: number;
  frames: HandstandFrame[];
  summary: { settleTime: number | null; peakAngleDeg: number; peakHipDeg: number; saturationRatio: number };
}
export interface HandstandScan {
  angles: number[];
  velocities: number[];
  cells: (HandstandInput & { novice: boolean; expert: boolean })[];
  counts: { novice: number; expert: number; total: number };
}
export const HANDSTAND_MODEL: Readonly<{
  gravity: number;
  proximalMass: number; distalMass: number;
  proximalLength: number; distalLength: number; shoulderDistance: number;
  proximalCom: number; distalCom: number;
  proximalInertia: number; distalInertia: number;
  wristLimit: number; hipLimit: number;
  duration: number; step: number; sampleRate: number;
  captureAngleDeg: number; distalCaptureAngleDeg: number; hipCaptureAngleDeg: number;
  settleWindow: number; settleCom: number;
  settleAngleDeg: number; settleDistalAngleDeg: number;
  settleVelocityDegS: number; settleDistalVelocityDegS: number;
  maxInputAngleDeg: number; maxInputVelocityDegS: number;
}>;
export const HANDSTAND_CONTROLLERS: Readonly<Record<"novice" | "expert", Readonly<{startDelay: number; observationDelay: number}>>>;
export const DEFAULT_HANDSTAND_ANGLES: readonly number[];
export const DEFAULT_HANDSTAND_VELOCITIES: readonly number[];
export function simulateHandstand(options?: Partial<HandstandInput> & {controller?: Controller}): HandstandResult;
export function scanHandstand(options?: {angles?: readonly number[]; velocities?: readonly number[]}): HandstandScan;
