// Only idempotent SELECT reads are retried. A failed write stays indeterminate;
// the caller resumes through the immutable link ledger with a new output file.
export function retryingRouteReads(db, { delay = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  async function read(operation) {
    for (let attempt = 0; ; attempt++) {
      try { return await operation(); }
      catch (error) {
        if (attempt >= 2 || !/Network connection lost|fetch failed|ECONNRESET|ETIMEDOUT/i.test(String(error?.message))) throw error;
        await delay(250 * 2 ** attempt);
      }
    }
  }
  function wrap(statement, sql) {
    const select = /^\s*SELECT\b/i.test(sql);
    return {
      bind(...values) { return wrap(statement.bind(...values), sql); },
      first() { return select ? read(() => statement.first()) : statement.first(); },
      all() { return select ? read(() => statement.all()) : statement.all(); },
      run() { return statement.run(); },
    };
  }
  return { prepare(sql) { return wrap(db.prepare(sql), sql); } };
}
