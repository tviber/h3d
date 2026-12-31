import type {ReferenceMotion,ReferenceMuscles,ReferenceVec3,ReferenceQuat} from '../web/reference/motion.js';
export const BOOCA_REVISION:string;
export function decodeBoocaClip(input:ArrayBuffer|ArrayBufferView,bones:readonly string[],metadata:{id:string;name:string;source:string;license:string;labels?:string[];referenceMuscles?:ReferenceMuscles[];referenceMuscleSource?:string}):ReferenceMotion;
export function extractBoocaRig(input:ArrayBuffer|ArrayBufferView):{rigId:'booca-male-v1';avatarId:'booca-male';bones:{name:string;parent:number;translation:ReferenceVec3;rotation:ReferenceQuat;scale:ReferenceVec3}[];vertexCount:number;source:string;sha256:string};
