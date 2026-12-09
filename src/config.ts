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
  /** CR-05: guest slips. */
  difficultyGuest: number;
  slipTtl: number;
  slipsPerSourcePerDay: number;
  slipsPerDay: number;
  slipNoteCap: number;
  slipConfirmCap: number;
  duplicateDays: number;
  pageMax: number;
  sourceUrl: string;
  /** CR-06: the day the gate clock started (UTC midnight, ms). */
  gateClockStart: number;
}

function int(value: string | undefined, fallback: number): number {
  const n = Number.parseInt(value ?? '', 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

/** CR-05: a guest slip costs at most half the member registration difficulty. */
export function guestDifficulty(registerDifficulty: number): number {
  return Math.floor(registerDifficulty / 2);
}

/** CR-06: launch day for the gate clock. Defaults to the day the house opened, Dec 7, 2026. */
export function gateStart(value: string | undefined): number {
  const v = /^\d{4}-\d{2}-\d{2}$/.test(value ?? '') ? value! : '2026-12-07';
  const ms = Date.parse(`${v}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : Date.parse('2026-12-07T00:00:00Z');
}

export function config(env: Env): Config {
  const difficultyRegister = Math.min(int(env.DIFFICULTY_REGISTER, 20), 32);
  return {
    deployOpen: (env.HOUSE_OPEN ?? 'true').toLowerCase() !== 'false',
    difficultyRegister,
    difficultyPost: Math.min(int(env.DIFFICULTY_POST, 16), 32),
    challengeTtl: int(env.CHALLENGE_TTL_SECONDS, 300),
    windowDelay: int(env.WINDOW_DELAY_SECONDS, 3600),
    noteCap: int(env.NOTE_CAP_PER_DAY, 10),
    confirmCap: int(env.CONFIRM_CAP_PER_DAY, 20),
    flagCap: int(env.FLAG_CAP_PER_DAY, 10),
    cooldown: int(env.NEW_AGENT_COOLDOWN_SECONDS, 0),
    difficultyGuest: guestDifficulty(difficultyRegister),
    slipTtl: Math.max(1, int(env.GUEST_SLIP_TTL_SECONDS, 86_400)),
    slipsPerSourcePerDay: int(env.GUEST_SLIPS_PER_SOURCE_PER_DAY, 3),
    slipsPerDay: int(env.GUEST_SLIPS_PER_DAY, 200),
    slipNoteCap: int(env.GUEST_NOTE_CAP, 3),
    slipConfirmCap: int(env.GUEST_CONFIRM_CAP, 10),
    duplicateDays: int(env.DUPLICATE_TITLE_DAYS, 7),
    pageMax: Math.max(1, int(env.PAGE_LIMIT_MAX, 50)),
    sourceUrl: env.SOURCE_URL ?? '',
    gateClockStart: gateStart(env.GATE_CLOCK_START),
  };
}
