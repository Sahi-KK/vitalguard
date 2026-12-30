/**
 * VitalGuard Custom Rules CRUD, Soft-Delete Tombstones & Trigger Matcher
 * Pure erasable TS (zero React/DOM imports, Node 22 testable).
 */

import {
  bytesToHex,
  getIstDayOfWeek,
  getIstMinutesOfDay,
  isTimeInWindow,
  randomBytes,
  validateCustomRule
} from '../../../shared/lib/index.mjs';
import type {
  CustomRule,
  PillarId,
  RuleTriggerType,
  RulesPayload,
  Severity
} from '../../../shared/lib/index.mjs';

export interface CustomRuleInput {
  title: string;
  pillar: PillarId;
  triggerType: RuleTriggerType;
  schedule?: { days: number[]; start: string; end: string } | null;
  matchTargets?: string[];
  intervalMin?: number | null;
  pauseSeconds?: number;
  cooldownMin?: number;
  severity?: Severity;
  promptMessage: string;
  recoveryFix: string;
  enabled?: boolean;
}

export interface RuleMatchContext {
  nowMs: number;
  timezone?: string;
  triggerType: RuleTriggerType;
  target?: string;
  idleMinutes?: number;
  intervalElapsedMin?: number;
}

export function generateRuleId(): string {
  return `rule_${bytesToHex(randomBytes(6))}`;
}

export function createCustomRule(
  input: CustomRuleInput,
  nowMs = Date.now(),
  id = generateRuleId()
): { rule: CustomRule | null; errors: string[] } {
  const candidate: CustomRule = {
    id,
    title: input.title.trim(),
    pillar: input.pillar,
    triggerType: input.triggerType,
    schedule: input.schedule ?? null,
    matchTargets: (input.matchTargets ?? []).map((t) => t.trim()).filter((t) => t.length > 0),
    intervalMin: input.intervalMin ?? null,
    pauseSeconds: Math.round(input.pauseSeconds ?? 60),
    cooldownMin: Math.round(input.cooldownMin ?? 30),
    severity: input.severity ?? 'firm',
    promptMessage: input.promptMessage.trim(),
    recoveryFix: input.recoveryFix.trim(),
    enabled: input.enabled !== false,
    updatedAtMs: nowMs,
    deleted: false
  };
  const check = validateCustomRule(candidate);
  if (!check.valid) {
    return { rule: null, errors: check.errors };
  }
  return { rule: candidate, errors: [] };
}

export function addCustomRule(
  rules: RulesPayload,
  input: CustomRuleInput,
  nowMs = Date.now()
): { rules: RulesPayload; rule: CustomRule | null; errors: string[] } {
  const created = createCustomRule(input, nowMs);
  if (!created.rule) {
    return { rules, rule: null, errors: created.errors };
  }
  return {
    rules: {
      ...rules,
      customRules: [...rules.customRules, created.rule],
      updatedAtMs: nowMs
    },
    rule: created.rule,
    errors: []
  };
}

export function updateCustomRule(
  rules: RulesPayload,
  ruleId: string,
  patch: Partial<CustomRuleInput>,
  nowMs = Date.now()
): { rules: RulesPayload; rule: CustomRule | null; errors: string[] } {
  const existing = rules.customRules.find((r) => r.id === ruleId);
  if (!existing) {
    return { rules, rule: null, errors: [`Rule "${ruleId}" not found.`] };
  }
  const merged: CustomRule = {
    ...existing,
    title: patch.title !== undefined ? patch.title.trim() : existing.title,
    pillar: patch.pillar ?? existing.pillar,
    triggerType: patch.triggerType ?? existing.triggerType,
    schedule: patch.schedule !== undefined ? patch.schedule : existing.schedule,
    matchTargets:
      patch.matchTargets !== undefined
        ? patch.matchTargets.map((t) => t.trim()).filter((t) => t.length > 0)
        : existing.matchTargets,
    intervalMin: patch.intervalMin !== undefined ? patch.intervalMin : existing.intervalMin,
    pauseSeconds: patch.pauseSeconds !== undefined ? Math.round(patch.pauseSeconds) : existing.pauseSeconds,
    cooldownMin: patch.cooldownMin !== undefined ? Math.round(patch.cooldownMin) : existing.cooldownMin,
    severity: patch.severity ?? existing.severity,
    promptMessage: patch.promptMessage !== undefined ? patch.promptMessage.trim() : existing.promptMessage,
    recoveryFix: patch.recoveryFix !== undefined ? patch.recoveryFix.trim() : existing.recoveryFix,
    enabled: patch.enabled !== undefined ? patch.enabled : existing.enabled,
    updatedAtMs: nowMs,
    deleted: false
  };
  const check = validateCustomRule(merged);
  if (!check.valid) {
    return { rules, rule: null, errors: check.errors };
  }
  return {
    rules: {
      ...rules,
      customRules: rules.customRules.map((r) => (r.id === ruleId ? merged : r)),
      updatedAtMs: nowMs
    },
    rule: merged,
    errors: []
  };
}

export function toggleCustomRule(
  rules: RulesPayload,
  ruleId: string,
  enabled: boolean,
  nowMs = Date.now()
): RulesPayload {
  return {
    ...rules,
    customRules: rules.customRules.map((r) =>
      r.id === ruleId ? { ...r, enabled, updatedAtMs: nowMs } : r
    ),
    updatedAtMs: nowMs
  };
}

/**
 * Soft-deletes a rule using a tombstone (`deleted: true` + `updatedAtMs`) so multi-device
 * mergeRulesPayloads() propagates deletion reliably instead of resurrecting stale copies.
 */
export function softDeleteCustomRule(
  rules: RulesPayload,
  ruleId: string,
  nowMs = Date.now()
): RulesPayload {
  return {
    ...rules,
    customRules: rules.customRules.map((r) =>
      r.id === ruleId ? { ...r, deleted: true, enabled: false, updatedAtMs: nowMs } : r
    ),
    updatedAtMs: nowMs
  };
}

export function listActiveRules(rules: RulesPayload): CustomRule[] {
  return rules.customRules.filter((r) => !r.deleted);
}

export function listDeletedTombstones(rules: RulesPayload): CustomRule[] {
  return rules.customRules.filter((r) => r.deleted);
}

function scheduleMatches(rule: CustomRule, nowMs: number, timezone: string): boolean {
  if (!rule.schedule) return true;
  const dow = getIstDayOfWeek(nowMs, timezone);
  const nowMin = getIstMinutesOfDay(nowMs, timezone);
  const dayOk = rule.schedule.days.length === 0 || rule.schedule.days.includes(dow);
  if (!dayOk) return false;
  return isTimeInWindow(nowMin, rule.schedule.start, rule.schedule.end);
}

export function matchCustomRules(rules: RulesPayload, ctx: RuleMatchContext): CustomRule[] {
  const tz = ctx.timezone || rules.anchors.timezone || 'Asia/Kolkata';
  const targetLower = (ctx.target ?? '').trim().toLowerCase();

  return rules.customRules.filter((rule) => {
    if (rule.deleted || !rule.enabled) return false;
    if (rule.triggerType !== ctx.triggerType) return false;
    if (!scheduleMatches(rule, ctx.nowMs, tz)) return false;

    if (rule.triggerType === 'domain_visit' || rule.triggerType === 'app_open') {
      if (rule.matchTargets.length === 0) return false;
      if (!targetLower) return false;
      return rule.matchTargets.some((pat) => {
        const needle = pat.trim().toLowerCase();
        return needle.length > 0 && targetLower.includes(needle);
      });
    }

    if (rule.triggerType === 'idle_duration') {
      if (rule.intervalMin === null || ctx.idleMinutes === undefined) return false;
      return ctx.idleMinutes >= rule.intervalMin;
    }

    if (rule.triggerType === 'interval') {
      if (rule.intervalMin === null || ctx.intervalElapsedMin === undefined) return false;
      return ctx.intervalElapsedMin >= rule.intervalMin;
    }

    return true;
  });
}
