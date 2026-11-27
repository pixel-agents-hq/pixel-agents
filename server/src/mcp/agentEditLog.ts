/**
 * What the layout and the Character edits of the Pixel Office MCP keep alike:
 * the editing lock (the offices holding unsaved changes, which refuse agents'
 * edits and undo), the bounded undo history, and the undo status told to
 * every office only when it changed.
 */

export interface AgentEditLog<Entry> {
  /** Whether any office holds unsaved changes (agents' edits and undo wait). */
  locked(): boolean;
  /** An office's unsaved state, as it reported it. */
  setEditing(client: object, dirty: boolean): void;
  /** An office closed: its unsaved state goes with it. */
  clientGone(client: object): void;
  /** Keep a committed edit, the oldest dropped past the depth. */
  push(entry: Entry): void;
  /** The newest edit kept. */
  top(): Entry | undefined;
  /** Drop the newest edit (it was undone). */
  pop(): void;
  /** The edits kept, oldest first. */
  entries(): readonly Entry[];
  /** Tell every office the status, when it changed; always, with `extra` added. */
  announce(extra?: Record<string, unknown>): void;
}

export function createAgentEditLog<Entry>(opts: {
  /** The most edits kept. */
  depth: number;
  /** What an undo would revert now. */
  status(): object;
  broadcast(message: Record<string, unknown>): void;
}): AgentEditLog<Entry> {
  const dirtyClients = new Set<object>();
  const history: Entry[] = [];
  let lastStatus = '';

  return {
    locked: () => dirtyClients.size > 0,
    setEditing(client, dirty) {
      if (dirty) dirtyClients.add(client);
      else dirtyClients.delete(client);
    },
    clientGone(client) {
      dirtyClients.delete(client);
    },
    push(entry) {
      history.push(entry);
      if (history.length > opts.depth) history.shift();
    },
    top: () => history[history.length - 1],
    pop() {
      history.pop();
    },
    entries: () => history,
    announce(extra) {
      const message = opts.status();
      const key = JSON.stringify(message);
      if (key === lastStatus && !extra) return;
      lastStatus = key;
      opts.broadcast(extra ? { ...message, ...extra } : { ...message });
    },
  };
}
