import type {ReferenceFrame,ReferenceMotion,ReferenceQuat,ReferenceVec3} from './motion.js';
export interface ReferenceRig {rigId:string;avatarId?:string;bones:{name:string;parent:number;translation:ReferenceVec3;rotation?:ReferenceQuat;scale?:ReferenceVec3}[]}
export interface ReferenceSupport {bone:number|string;start:number;end:number;maxDrift?:number}
export interface QualityOptions {rig?:ReferenceRig;jumpDegrees?:number;loopDegrees?:number;rootJumpMeters?:number;verticalLoopTolerance?:number;supports?:ReferenceSupport[];angleLimits?:{joint:string;min:number;max:number}[]}
export interface QualityIssue {type:'shape'|'jump'|'loop'|'support'|'angle';severity:'warning'|'error';message:string;time?:number;bone?:string;value?:number;unit?:'deg'|'m'}
export interface ReferenceMeasurements {frames:number;duration:number;rootRanges:Record<'x'|'y'|'z',[number,number]|null>;maxBoneAngularSpeed:number;perBone:{bone:string;maxStepDegrees:number;maxDegreesPerSecond:number;maxFromStartDegrees:number}[];geometryAngles:Record<string,[number,number]|null>}
export function quaternionDistance(a:ReferenceQuat,b:ReferenceQuat):number;
export function nativeWorldPositions(clip:ReferenceMotion,frame:ReferenceFrame,rig:ReferenceRig):ReferenceVec3[];
export function measureReference(value:unknown,options?:Pick<QualityOptions,'rig'>):ReferenceMeasurements;
export function checkReference(value:unknown,options?:QualityOptions):{issues:QualityIssue[];measures:ReferenceMeasurements|null;limitations:string[]};
export function compareReference(a:unknown,b:unknown,options?:{rig?:ReferenceRig;samples?:number}):{samples:number;fraction:number[];perBone:{bone:string;rmsDegrees:number;maxDegrees:number}[];jointAngles:Record<string,{a:(number|null)[];b:(number|null)[];rmsDegrees:number|null;maxDegrees:number|null}>;rootDisplacementRmsMeters:number;limitations:string[]};
