export type ContractCase = readonly [name: string, fn: () => void | Promise<void>];

/**
 * Runs related assertions as named subcases inside one contract test, reporting every failing
 * subcase together instead of stopping at the first.
 */
export async function runCases(cases: readonly ContractCase[]): Promise<void> {
  const failures: string[] = [];
  for (const [name, fn] of cases) {
    try {
      await fn();
    } catch (err) {
      failures.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (failures.length > 0) {
    throw new Error(`${failures.length} contract case(s) failed:\n- ${failures.join("\n- ")}`);
  }
}
