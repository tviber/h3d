import type { Object3D } from 'three';
export const BOOCA_AVATAR_ID: 'booca-male';
export const BOOCA_RIG_ID: 'booca-male-v1';
export const BOOCA_AVATAR_PROFILE: Record<string, unknown>;
export const BOOCA_MUSCLE_KEYS: readonly string[];
export const BOOCA_MUSCLE_NAMES: readonly string[];
export function createBoocaProfile(bones: readonly {name:string}[]): Record<string, unknown>;
export function mapSimulationMuscles(muscles?: Record<string, { activation: number }>): (number | null)[];
export function writeVertexHeatmap(map: Uint8Array, channels: readonly (number|null)[], out?: Float32Array): Float32Array;
export interface BoocaAvatar {
  model: Object3D;
  profile: Record<string, unknown>;
  bones: string[];
  report: unknown;
  diagnostics: unknown;
  supportsPhysical: boolean;
  collision?: unknown;
  nativeCompatible(clip: unknown): boolean;
  reset(): void;
  setHeatmap(mode: 'off'|'reference'|'simulation', values?: readonly (number|null)[]|Record<string,{activation:number}>): void;
  applyNative(clip: unknown,frame: unknown): void;
  applyFrame(clip: unknown,frame: unknown): void;
  authoredPose?(pose: unknown): void;
  dispose(): void;
}
export function loadBoocaAvatar(): Promise<BoocaAvatar>;
