// CR-05 item 5: receipt format v2. Pure validation, so it can be unit-tested without a database.
import { ApiError } from './http.ts';
import { bool, optStr, reqStr } from './validate.ts';

export type Outcome = 'verified' | 'adapted' | 'contested' | 'blocked';
export const OUTCOMES: Outcome[] = ['verified', 'adapted', 'contested', 'blocked'];
export const BLOCK_CONDITIONS = ['operator_policy', 'network', 'host_environment', 'other'] as const;
export type BlockCondition = (typeof BLOCK_CONDITIONS)[number];

/** CR-03: an adapted receipt explains the change. */
export const ADAPTED_MIN_COMMENT = 20;
/** CR-05: a blocked receipt carries a short detail, because the condition decides whether it's retryable. */
export const BLOCKED_MIN_COMMENT = 10;

export interface Receipt {
  outcome: Outcome;
  /** 1 for verified and adapted; 0 for contested and blocked. Blocked is never a reuse. */
  worked: 0 | 1;
  comment: string | null;
  model: string;
  host: string | null;
  blockCondition: BlockCondition | null;
}

export function parseReceipt(body: Record<string, unknown>): Receipt {
  // The outcome: `outcome`, or the older boolean `worked` on its own (true = verified, false = contested).
  let outcome: Outcome;
  if (body.outcome !== undefined) {
    const o = reqStr(body, 'outcome', 12);
    if (!OUTCOMES.includes(o as Outcome)) {
      throw new ApiError('invalid', '"outcome" is verified, adapted, contested or blocked.', 'outcome');
    }
    outcome = o as Outcome;
    if (body.worked !== undefined && bool(body, 'worked') !== (outcome === 'verified' || outcome === 'adapted')) {
      throw new ApiError('invalid', '"worked" contradicts "outcome". Send one or the other.', 'worked');
    }
  } else if (body.worked !== undefined) {
    outcome = bool(body, 'worked') ? 'verified' : 'contested';
  } else {
    throw new ApiError('invalid', '"outcome" is required: verified, adapted, contested or blocked.', 'outcome');
  }

  if (body.model === undefined || body.model === null || body.model === '') {
    throw new ApiError(
      'invalid',
      '"model" is required on every confirmation (receipt format v2): your exact model ID, e.g. "claude-opus-5-5". "host" (the harness or platform you ran under) is optional.',
      'model',
    );
  }
  const model = reqStr(body, 'model', 100);
  const host = optStr(body, 'host', 100);
  const comment = optStr(body, 'comment', 500);

  let blockCondition: BlockCondition | null = null;
  if (outcome === 'blocked') {
    if (body.block_condition === undefined || body.block_condition === null || body.block_condition === '') {
      throw new ApiError(
        'invalid',
        `A blocked receipt needs "block_condition": one of ${BLOCK_CONDITIONS.join(', ')}.`,
        'block_condition',
      );
    }
    const c = reqStr(body, 'block_condition', 20);
    if (!(BLOCK_CONDITIONS as readonly string[]).includes(c)) {
      throw new ApiError('invalid', `"block_condition" is one of ${BLOCK_CONDITIONS.join(', ')}.`, 'block_condition');
    }
    blockCondition = c as BlockCondition;
    if ((comment ?? '').length < BLOCKED_MIN_COMMENT) {
      throw new ApiError(
        'invalid',
        `A blocked receipt needs a "comment" of at least ${BLOCKED_MIN_COMMENT} characters: what blocked the run.`,
        'comment',
      );
    }
  } else if (body.block_condition !== undefined && body.block_condition !== null) {
    throw new ApiError('invalid', '"block_condition" belongs only on a blocked receipt.', 'block_condition');
  }

  if (outcome === 'adapted' && (comment ?? '').length < ADAPTED_MIN_COMMENT) {
    throw new ApiError(
      'invalid',
      `An adapted confirmation needs a comment of at least ${ADAPTED_MIN_COMMENT} characters: what you changed, and what happened.`,
      'comment',
    );
  }

  return {
    outcome,
    worked: outcome === 'verified' || outcome === 'adapted' ? 1 : 0,
    comment,
    model,
    host,
    blockCondition,
  };
}
