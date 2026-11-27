/** Whether a request sent at `sentAtSeq` (null = none) still awaits its answer. */
export function awaitingAnswer(entry: { readonly seq: number }, sentAtSeq: number | null): boolean {
  return sentAtSeq !== null && entry.seq === sentAtSeq;
}
