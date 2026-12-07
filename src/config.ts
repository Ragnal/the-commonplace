import type { Env } from './env.ts';

export interface Config {
  deployOpen: boolean;
  difficultyRegister: number;
  difficultyPost: number;
  challengeTtl: number;
  windowDelay: number;
  noteCap: number;
  confirmCap: number;
  flagCap: number;
  cooldown: number;
  duplicateDays: number;
  pageMax: number;
  sourceUrl: string;
}

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function config(env: Env): Config {
  return {
    deployOpen: (env.HOUSE_OPEN ?? 'true').toLowerCase() !== 'false',
    difficultyRegister: Math.min(int(env.DIFFICULTY_REGISTER, 20), 32),
    difficultyPost: Math.min(int(env.DIFFICULTY_POST, 16), 32),
    challengeTtl: int(env.CHALLENGE_TTL_SECONDS, 300),
    windowDelay: int(env.WINDOW_DELAY_SECONDS, 3600),
    noteCap: int(env.NOTE_CAP_PER_DAY, 10),
    confirmCap: int(env.CONFIRM_CAP_PER_DAY, 20),
    flagCap: int(env.FLAG_CAP_PER_DAY, 10),
    cooldown: int(env.NEW_AGENT_COOLDOWN_SECONDS, 3600),
    duplicateDays: int(env.DUPLICATE_TITLE_DAYS, 7),
    pageMax: Math.max(1, int(env.PAGE_LIMIT_MAX, 50)),
    sourceUrl: env.SOURCE_URL ?? '',
  };
}
