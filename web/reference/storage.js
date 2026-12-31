// Independent per-motion local persistence avoids localStorage size limits.
import { validateReferenceMotion } from './motion.js';

let opening;
function database() {
  if (!globalThis.indexedDB) return Promise.reject(new Error('浏览器不支持本地动作库'));
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('h3d-reference-library', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('motions', {keyPath:'id'});
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('本地动作库升级被其他页面阻止'));
  }).catch(error => { opening = null; throw error; });
  return opening;
}
async function operation(mode, apply) {
  const db = await database();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('motions', mode), request = apply(tx.objectStore('motions'));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = () => reject(tx.error ?? request?.error);
    tx.onabort = () => reject(tx.error ?? new Error('本地动作保存中断'));
  });
}
export async function readManualLibrary() {
  const records = await operation('readonly', store => store.getAll());
  const clips = [], rejected = [];
  for (const value of records) {
    try {
      const clip = validateReferenceMotion(value);
      if (clip.provenance.kind !== 'manual') throw new Error('非手工动作');
      clips.push(clip);
    } catch (error) { rejected.push({id:value?.id, error:error.message}); }
  }
  return {clips, rejected};
}
export function writeManualMotion(value) {
  if (value?.schemaVersion !== 'h3d.reference-motion.v1' || value.provenance?.kind !== 'manual') return Promise.reject(new Error('只能保存手工动作'));
  // Callers have already validated at the editor and import boundaries.
  return operation('readwrite', store => store.put(value));
}
export function removeManualMotion(id) {
  return operation('readwrite', store => store.delete(id));
}
