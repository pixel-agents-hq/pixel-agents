/** Check if a process is alive by sending signal 0 (no-op, just checks existence). */
export function isProcessRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
