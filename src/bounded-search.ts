export interface SearchEntry {
  trial: number;
  sweep: number;
  candidateLoss: number;
  bestLoss: number;
  accepted: boolean;
}
/** Deterministic bounded coordinate search; each candidate invokes a complete independent trial. */
export function boundedSearch(
  initial: readonly number[],
  objective: (parameters: number[]) => number,
  options: {
    sweeps?: number;
    step?: number;
    onTrial?: (entry: SearchEntry) => void;
  } = {},
) {
  if (
    !initial.length ||
    !initial.every((x) => Number.isFinite(x) && x >= 0 && x <= 1)
  )
    throw new Error('search parameters must lie in [0,1]');
  const sweeps = options.sweeps ?? 12;
  if (!Number.isInteger(sweeps) || sweeps < 0 || sweeps > 100)
    throw new Error('sweeps must be an integer in [0,100]');
  let step = options.step ?? 0.08;
  if (!(step > 0 && step <= 1)) throw new Error('step must be in (0,1]');
  let parameters = [...initial],
    loss = objective(parameters),
    trial = 0;
  if (!Number.isFinite(loss))
    throw new Error('initial objective must be finite');
  const history: SearchEntry[] = [
    { trial: 0, sweep: 0, candidateLoss: loss, bestLoss: loss, accepted: true },
  ];
  for (let sweep = 1; sweep <= sweeps; sweep++) {
    let improved = false;
    for (let j = 0; j < parameters.length; j++)
      for (const sign of [-1, 1]) {
        const candidate = [...parameters];
        candidate[j] = Math.min(1, Math.max(0, candidate[j] + sign * step));
        if (candidate[j] === parameters[j]) continue;
        const candidateLoss = objective(candidate);
        if (!Number.isFinite(candidateLoss))
          throw new Error('objective must be finite');
        const accepted = candidateLoss < loss;
        if (accepted) {
          parameters = candidate;
          loss = candidateLoss;
          improved = true;
        }
        const entry = {
          trial: ++trial,
          sweep,
          candidateLoss,
          bestLoss: loss,
          accepted,
        };
        history.push(entry);
        options.onTrial?.(entry);
      }
    if (!improved) step *= 0.5;
  }
  return { parameters, loss, history };
}
