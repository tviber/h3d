export type ReferenceVec3=[number,number,number];
export type ReferenceQuat=[number,number,number,number];
export interface ReferenceProp {id:string;kind:string;visible?:[number,number];height?:number;radius?:number;length?:number}
export interface ReferencePropPose {position:ReferenceVec3;rotation:ReferenceQuat}
export interface ReferenceFrame {time:number;root:ReferenceVec3;rotations:ReferenceQuat[];props?:ReferencePropPose[];referenceMuscles?:number[]}
export interface ReferencePhase {name:string;start:number;end:number;label?:string}
export interface ReferenceProvenance {kind:'booca-reference'|'manual';source:string;license:string;author?:string;revision?:string;parentSource?:string;method?:string}
export interface ReferenceMuscles {phase:string;values:number[];measuredGroups?:string[];partlyBackedGroups?:string[]}
export interface ReferenceMotion {schemaVersion:'h3d.reference-motion.v1';id:string;name:string;duration:number;loop:boolean;avatarId:'booca-male';rigId:'booca-male-v1';bones:string[];frames:ReferenceFrame[];phases:ReferencePhase[];provenance:ReferenceProvenance;props?:ReferenceProp[];referenceMuscles?:ReferenceMuscles[];referenceMuscleSource?:string}
export const REFERENCE_SCHEMA:'h3d.reference-motion.v1';
export const BOOCA_RIG_ID:'booca-male-v1';
export const BOOCA_AVATAR_ID:'booca-male';
export const BOOCA_BASE_URL:string;
export const BOOCA_BONES:readonly string[];
export const BOOCA_MUSCLE_GROUPS:string[];
export function validateReferenceMotion(value:unknown):ReferenceMotion;
export function sampleReferenceMotion(clip:ReferenceMotion,seconds:number):ReferenceFrame;
export function slerpReferenceQuaternion(a:ReferenceQuat,b:ReferenceQuat,t:number):ReferenceQuat;
export function loadBundledReferences():Promise<ReferenceMotion[]>;
