export function createHandler(charge) {
  if (typeof charge !== 'function') throw new TypeError('charge must be a function');
  const records = new Map();
  return async function handle(key, payload) {
    if (typeof key !== 'string' || !key || typeof payload !== 'string') throw new TypeError('Invalid key or payload');
    const existing = records.get(key);
    if (existing) {
      if (existing.payload !== payload) {
        const error = new Error('Conflicting payload');
        error.code = 'CONFLICT';
        throw error;
      }
      return existing.promise;
    }
    const promise = Promise.resolve().then(() => charge(key, payload)).catch(error => {
      records.delete(key);
      throw error;
    });
    records.set(key, { payload, promise });
    return promise;
  };
}
