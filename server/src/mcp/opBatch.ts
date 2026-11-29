/**
 * The op loop every batch edit of the Pixel Office MCP runs (edit_layout,
 * edit_characters, edit_directories): ops applied in order, the first one
 * `refuse`d stops the batch with its index and reason.
 */

/** A refusal of the op being applied. */
class OpRefused extends Error {}

/** Refuse the op being applied: `runOps` ends the batch with `reason`. */
export function refuse(reason: string): never {
  throw new OpRefused(reason);
}

/** Apply each op in order; the first refusal, or null when every op applied. */
export function runOps<Op>(
  ops: readonly Op[],
  apply: (op: Op, index: number) => void,
): { ok: false; index: number; reason: string } | null {
  for (let index = 0; index < ops.length; index++) {
    try {
      apply(ops[index], index);
    } catch (err) {
      if (err instanceof OpRefused) return { ok: false, index, reason: err.message };
      throw err;
    }
  }
  return null;
}
