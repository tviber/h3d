import {
  simulateHandstand, scanHandstand, HANDSTAND_CONTROLLERS, HANDSTAND_MODEL,
} from '../../web/handstand/model.js';

// Fixed storyboard inputs. If the model changes their outcomes, stop rather than
// silently narrate a success that the latest simulator no longer produces.
const cases = [[6, 0], [9, -15], [3, 15]].map(([angle, velocity]) => {
  const input = { angleDeg: angle, angularVelocityDegS: velocity };
  return {
    angle, velocity,
    novice: simulateHandstand({ ...input, controller: 'novice' }),
    expert: simulateHandstand({ ...input, controller: 'expert' }),
  };
});
if (cases.some((c, i) => c.novice.success || c.expert.success !== (i < 2))) {
  throw new Error('Storyboard results changed. Review the examples before rendering.');
}
const scan = scanHandstand();
const grid = {
  ...scan,
  cells: scan.cells.map(c => ({
    angle: c.angleDeg, velocity: c.angularVelocityDegS,
    novice: c.novice, expert: c.expert,
  })),
};
console.log(JSON.stringify({
  cases, grid, controllers: HANDSTAND_CONTROLLERS, model: HANDSTAND_MODEL,
}));
