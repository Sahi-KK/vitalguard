import type { PillarId, QuietHourWindow, Severity, CustomRule } from './schemas.d.ts';

export const DEFAULT_ALLOW_YOUTUBE_PATHS: readonly string[];

export interface ClassifierRules {
  anchors?: {
    wake?: string;
    eatStart?: string;
    eatEnd?: string;
    windDown?: string;
    timezone?: string;
  };
  monitoredDomains?: string[];
  enableQuickCommerce?: boolean;
  allowInstagramDirect?: boolean;
  educationalAllowlist?: string[];
  allowlistExceptions?: string[];
  quietHours?: QuietHourWindow[];
  customRules?: CustomRule[];
}

export interface ClassificationResult {
  matched: boolean;
  category: string | null;
  pillar: PillarId | null;
  templateId: string | null;
  severity: Severity | null;
  pauseSeconds: number;
  reason: string;
  swapTags: string[];
  curfewActive: boolean;
  lateNightLock: boolean;
  inQuietHours: boolean;
  allowlisted: boolean;
  matchedRuleId: string | null;
  hostname: string | null;
}

export function normalizeHostname(hostname: string): string;
export function classifyUrl(urlString: string, nowMs?: number, rules?: ClassifierRules): ClassificationResult;
