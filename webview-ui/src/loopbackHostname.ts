/** Whether a page's hostname is this machine's loopback: the browser and the
 *  server share a disk, so a sent file may already be where the agent can
 *  read it. (Through a proxy name, the browser is somewhere else.) */
export function isLoopbackHostname(hostname: string): boolean {
  return ['localhost', '127.0.0.1', '[::1]', '::1'].includes(hostname.toLowerCase());
}
