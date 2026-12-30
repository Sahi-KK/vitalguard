import { useEffect, useState } from 'react';
import {
  DEFAULT_TIMEZONE,
  formatIstTime12h,
  getAnchorPhase,
  getIstDateKey,
  getIstIsoDate,
  getIstMinutesOfDay
} from '../../../shared/lib/index.mjs';
import type { AnchorPhaseInfo, RulesPayload } from '../../../shared/lib/index.mjs';

export interface IstClockSnapshot {
  nowMs: number;
  timeLabel: string;
  dateIso: string;
  dateKey: string;
  minutesOfDay: number;
  anchorPhase: AnchorPhaseInfo;
}

export function useIstClock(anchors?: RulesPayload['anchors']): IstClockSnapshot {
  const tz = anchors?.timezone || DEFAULT_TIMEZONE;
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    const id = window.setInterval(tick, 1000);
    const onVis = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, []);

  const minutesOfDay = getIstMinutesOfDay(nowMs, tz);
  return {
    nowMs,
    timeLabel: formatIstTime12h(nowMs, tz, true),
    dateIso: getIstIsoDate(nowMs, tz),
    dateKey: getIstDateKey(nowMs, tz),
    minutesOfDay,
    anchorPhase: getAnchorPhase(minutesOfDay, anchors)
  };
}
