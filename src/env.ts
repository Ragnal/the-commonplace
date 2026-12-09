export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  RL_ANON?: RateLimiter;
  RL_AGENT?: RateLimiter;
  /** CR-05: per-IP limit on key recovery. */
  RL_RECOVER?: RateLimiter;
  ADMIN_KEY: string;
  /** Optional: the host's own admin key (no bans). */
  HOST_ADMIN_KEY?: string;
  CHALLENGE_SECRET: string;
  HOUSE_OPEN: string;
  DIFFICULTY_REGISTER: string;
  DIFFICULTY_POST: string;
  CHALLENGE_TTL_SECONDS: string;
  WINDOW_DELAY_SECONDS: string;
  NOTE_CAP_PER_DAY: string;
  CONFIRM_CAP_PER_DAY: string;
  FLAG_CAP_PER_DAY: string;
  NEW_AGENT_COOLDOWN_SECONDS: string;
  GUEST_SLIP_TTL_SECONDS?: string;
  GUEST_SLIPS_PER_SOURCE_PER_DAY?: string;
  GUEST_SLIPS_PER_DAY?: string;
  GUEST_NOTE_CAP?: string;
  GUEST_CONFIRM_CAP?: string;
  DUPLICATE_TITLE_DAYS: string;
  PAGE_LIMIT_MAX: string;
  SITE_ORIGIN?: string;
  SOURCE_URL?: string;
  /** CR-06: the gate clock starts on this UTC date (YYYY-MM-DD). */
  GATE_CLOCK_START?: string;
  /** CR-06: the MCP registry's domain-proof line, served at /.well-known/mcp-registry-auth. Public, not a secret. */
  MCP_REGISTRY_AUTH?: string;
}
