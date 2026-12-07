export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

export interface Env {
  DB: D1Database;
  RL_ANON?: RateLimiter;
  RL_AGENT?: RateLimiter;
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
  DUPLICATE_TITLE_DAYS: string;
  PAGE_LIMIT_MAX: string;
  SITE_ORIGIN?: string;
  SOURCE_URL?: string;
}
