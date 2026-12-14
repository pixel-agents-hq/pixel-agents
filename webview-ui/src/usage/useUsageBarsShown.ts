import { useEffect } from 'react';

import { useCliSignIn } from '../signIn/useCliSignIn.js';
import type { UsageBridge } from './useUsageBridge.js';

/**
 * Whether the office draws the usage bars: the bridge is on and the account
 * has plan limits. An account with no plan limits (an API account) has
 * nothing for the bars to show: asked once, when the bars are on.
 */
export function useUsageBarsShown(usage: UsageBridge): boolean {
  const plan = useCliSignIn(usage.status?.installed ? usage.status.providerId : undefined);
  const { check } = plan;
  useEffect(() => {
    check();
  }, [check]);
  return usage.status?.installed === true && plan.status?.planLimits !== false;
}
