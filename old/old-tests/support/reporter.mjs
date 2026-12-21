export function createReporter() {
  const results = [];
  function pass(msg, evidence) {
    results.push({ ok: true, msg });
    console.log(`PASS ${msg}${evidence ? ` — ${evidence}` : ""}`);
  }
  function fail(msg, evidence) {
    results.push({ ok: false, msg });
    console.log(`FAIL ${msg}${evidence ? ` — ${evidence}` : ""}`);
  }
  function assert(cond, msg) {
    if (!cond) throw new Error(`ASSERT: ${msg}`);
  }
  return { results, pass, fail, assert };
}
