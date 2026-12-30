export function splitBudget(total, weights) {
  if (!Number.isSafeInteger(total) || total < 0 || !Array.isArray(weights) || weights.length === 0) throw new RangeError('Invalid budget or weights');
  const values = [];
  for (let i = 0; i < weights.length; i++) {
    if (!Object.hasOwn(weights, i) || !Number.isInteger(weights[i]) || weights[i] <= 0) throw new RangeError('Invalid weight');
    values.push(BigInt(weights[i]));
  }
  const sum = values.reduce((a, b) => a + b, 0n);
  const budget = BigInt(total);
  const shares = values.map((weight, index) => {
    const product = budget * weight;
    return { index, quotient: product / sum, remainder: product % sum };
  });
  const remaining = Number(budget - shares.reduce((a, share) => a + share.quotient, 0n));
  const ranked = [...shares].sort((a, b) => a.remainder === b.remainder ? a.index - b.index : a.remainder > b.remainder ? -1 : 1);
  for (let i = 0; i < remaining; i++) ranked[i].quotient++;
  return shares.map(share => Number(share.quotient));
}
