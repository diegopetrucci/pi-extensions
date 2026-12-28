// Larger delays overflow Node timers and can fire almost immediately.
export const MAX_NODE_TIMER_DELAY_MS = 2_147_483_647;
export const MAX_NODE_TIMER_DELAY_SECONDS = MAX_NODE_TIMER_DELAY_MS / 1000;
