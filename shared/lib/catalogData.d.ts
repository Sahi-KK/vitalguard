export const CATALOG: {
  schemaVersion: 1;
  catalogVersion: string;
  locale: string;
  currency: string;
  anchors: Record<string, any>;
  notificationActions: Array<{ id: string; label: string; description: string }>;
  pillars: Array<Record<string, any>>;
  swaps: Array<Record<string, any>>;
  workouts: Array<Record<string, any>>;
  skincare: { disclaimer: string; profiles: Record<string, any> };
  hairCare: Record<string, any>;
  oralHygiene: Record<string, any>;
  sleepPhone: Record<string, any>;
  stressFocus: Record<string, any>;
  recoveryFixes: Record<string, any>;
  monitoredDefaults: {
    domains: string[];
    optionalQuickCommerceDomains: string[];
    androidPackages: string[];
    optionalAndroidPackages: string[];
    macosCurfewBundles: string[];
  };
  coachTemplates: Record<string, any>;
};
