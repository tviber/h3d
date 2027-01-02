import assert from 'node:assert/strict';
import test from 'node:test';
import { simulateHandstand, scanHandstand, HANDSTAND_MODEL as m } from '../web/handstand/model.js';

const approx = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('same handstand initial state and limits; fast feedback captures while delayed feedback exceeds capture region', () => {
  const input = {angleDeg: 6, angularVelocityDegS: 0};
  const novice = simulateHandstand({...input, controller:'novice'});
  const expert = simulateHandstand({...input, controller:'expert'});
  const passive = simulateHandstand({...input, controller:'passive'});
  assert.deepEqual(novice.frames[0], expert.frames[0]);
  assert.deepEqual(passive.frames[0], expert.frames[0]);
  assert.equal(novice.reason, 'out-of-range');
  assert.equal(expert.reason, 'settled');
  assert.equal(passive.reason, 'out-of-range');
  assert.ok(passive.frames.every(f => f.wristTorque === 0 && f.hipTorque === 0));
  assert.equal(expert.duration, m.duration);
  assert.equal(novice.summary.settleTime, null);
  assert.ok(expert.summary.settleTime !== null && expert.summary.settleTime <= m.duration - m.settleWindow);
  for (const r of [novice,expert,passive]) {
    assert.deepEqual(r, simulateHandstand({...input, controller:r.controller}));
    assert.equal(r.frames.at(-1)?.t, r.duration);
    assert.ok(r.frames.every((f,i)=>i===0 || f.t > r.frames[i-1].t));
    for (const f of r.frames) {
      assert.ok(Object.values(f).every(Number.isFinite));
      assert.ok(Math.abs(f.wristTorque) <= m.wristLimit);
      assert.ok(Math.abs(f.hipTorque) <= m.hipLimit);
      approx(Math.hypot(f.hipX, f.hipY), m.proximalLength);
      approx(Math.hypot(f.footX-f.hipX, f.footY-f.hipY), m.distalLength);
    }
  }
  for (const f of expert.frames.filter(f=>f.t >= m.duration-m.settleWindow)) {
    assert.ok(Math.abs(f.comX) <= m.settleCom);
    assert.ok(Math.abs(f.angleDeg) <= m.settleAngleDeg);
    assert.ok(Math.abs(f.angleDeg+f.hipDeg) <= m.settleDistalAngleDeg);
    assert.ok(Math.abs(f.angularVelocityDegS) <= m.settleVelocityDegS);
    assert.ok(Math.abs(f.angularVelocityDegS+f.hipVelocityDegS) <= m.settleDistalVelocityDegS);
  }
});

test('capture grid agrees with individual runs, exposes failures and mirrors the symmetric plant', () => {
  const grid = scanHandstand();
  assert.equal(grid.cells.length, grid.angles.length*grid.velocities.length);
  assert.equal(grid.counts.total, grid.cells.length);
  for (const cell of grid.cells) {
    const input = {angleDeg:cell.angleDeg,angularVelocityDegS:cell.angularVelocityDegS};
    for (const controller of ['novice','expert'] as const) {
      assert.equal(cell[controller],simulateHandstand({...input,controller}).success);
      const mirror = grid.cells.find(c=>c.angleDeg===-cell.angleDeg && c.angularVelocityDegS===-cell.angularVelocityDegS);
      assert.equal(cell[controller], mirror?.[controller]);
    }
  }
  for (const controller of ['novice','expert'] as const) {
    assert.equal(grid.counts[controller], grid.cells.filter(c=>c[controller]).length);
    assert.ok(grid.counts[controller]>0 && grid.counts[controller]<grid.counts.total);
    const left=simulateHandstand({angleDeg:-9,angularVelocityDegS:15,controller});
    const right=simulateHandstand({angleDeg:9,angularVelocityDegS:-15,controller});
    assert.equal(left.frames.length,right.frames.length);
    assert.equal(left.reason,right.reason);
    for (let i=0;i<left.frames.length;i++) {
      approx(left.frames[i].comX,-right.frames[i].comX);
      approx(left.frames[i].comY,right.frames[i].comY);
      approx(left.frames[i].wristTorque,-right.frames[i].wristTorque);
    }
  }
  assert.ok(grid.counts.expert>grid.counts.novice);
  assert.throws(()=>simulateHandstand({angleDeg:Infinity}));
  assert.throws(()=>simulateHandstand({angularVelocityDegS:91}));
  assert.throws(()=>scanHandstand({angles:[NaN],velocities:[0]}));
  assert.throws(()=>scanHandstand({angles:[],velocities:[0]}));
  assert.throws(()=>scanHandstand({angles:new Array<number>(2),velocities:[0]}));
});
