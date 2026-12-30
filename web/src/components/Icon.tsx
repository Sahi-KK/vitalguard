import type { SVGProps } from 'react';

export type IconName =
  | 'today'
  | 'pillars'
  | 'routines'
  | 'workout'
  | 'rules'
  | 'settings'
  | 'lock'
  | 'water'
  | 'shield'
  | 'pause'
  | 'breath'
  | 'meal'
  | 'quiet'
  | 'hand'
  | 'eye'
  | 'check'
  | 'close'
  | 'plus'
  | 'moon'
  | 'sun'
  | 'sync'
  | 'alert'
  | 'play'
  | 'skip'
  | 'back'
  | 'trash'
  | 'download'
  | 'upload'
  | 'key';

interface IconProps extends SVGProps<SVGSVGElement> {
  name: IconName;
  size?: number;
}

export function Icon({ name, size = 20, className, ...rest }: IconProps) {
  const common: SVGProps<SVGSVGElement> = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.8,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    className,
    ...rest
  };

  switch (name) {
    case 'today':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="8" />
          <path d="M12 8v4l2.5 2.5" />
        </svg>
      );
    case 'pillars':
      return (
        <svg {...common}>
          <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
          <rect x="13.5" y="4" width="6.5" height="6.5" rx="1.5" />
          <rect x="4" y="13.5" width="6.5" height="6.5" rx="1.5" />
          <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1.5" />
        </svg>
      );
    case 'routines':
      return (
        <svg {...common}>
          <path d="M12 3c3.5 3.8 5.5 7 5.5 10a5.5 5.5 0 0 1-11 0C6.5 10 8.5 6.8 12 3z" />
          <path d="M9.5 14a3 3 0 0 0 3 2.5" />
        </svg>
      );
    case 'workout':
      return (
        <svg {...common}>
          <path d="M6 7v10M18 7v10M3 9.5v5M21 9.5v5M6 12h12" />
        </svg>
      );
    case 'rules':
      return (
        <svg {...common}>
          <path d="M4 7h10M18 7h2M4 12h4M12 12h8M4 17h12" />
          <circle cx="16" cy="7" r="2" />
          <circle cx="10" cy="12" r="2" />
          <circle cx="18" cy="17" r="2" />
        </svg>
      );
    case 'settings':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.6 1.6 0 0 0 1.8.3h.1a1.6 1.6 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0-.3 1.8v.1a1.6 1.6 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" />
        </svg>
      );
    case 'lock':
      return (
        <svg {...common}>
          <rect x="5" y="11" width="14" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
      );
    case 'water':
      return (
        <svg {...common}>
          <path d="M12 3s6.5 6.8 6.5 11.2a6.5 6.5 0 1 1-13 0C5.5 9.8 12 3 12 3z" />
        </svg>
      );
    case 'shield':
      return (
        <svg {...common}>
          <path d="M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6l7-3z" />
          <path d="M9.5 12l2 2 3.5-3.5" />
        </svg>
      );
    case 'pause':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="9" />
          <path d="M10 9v6M14 9v6" />
        </svg>
      );
    case 'breath':
      return (
        <svg {...common}>
          <path d="M3 10h9a2.5 2.5 0 1 0-2.5-2.5" />
          <path d="M3 14h13a2.5 2.5 0 1 1-2.5 2.5" />
          <path d="M3 18h6" />
        </svg>
      );
    case 'meal':
      return (
        <svg {...common}>
          <path d="M4 12h16a8 8 0 0 1-16 0z" />
          <path d="M7 8c0-1.2 1-1.2 1-2.4M12 8c0-1.2 1-1.2 1-2.4M17 8c0-1.2 1-1.2 1-2.4" />
        </svg>
      );
    case 'quiet':
      return (
        <svg {...common}>
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
          <path d="M3 3l18 18" />
        </svg>
      );
    case 'hand':
      return (
        <svg {...common}>
          <path d="M7 11V6a1.5 1.5 0 0 1 3 0v4M10 10V4.5a1.5 1.5 0 0 1 3 0V10M13 10V5.5a1.5 1.5 0 0 1 3 0V12M16 11a1.5 1.5 0 0 1 3 0v3a6 6 0 0 1-6 6h-1.5a5 5 0 0 1-4.5-2.8L4.5 12a1.5 1.5 0 0 1 2.5-1.5L7 11" />
        </svg>
      );
    case 'eye':
      return (
        <svg {...common}>
          <path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z" />
          <circle cx="12" cy="12" r="2.8" />
        </svg>
      );
    case 'check':
      return (
        <svg {...common}>
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      );
    case 'close':
      return (
        <svg {...common}>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      );
    case 'plus':
      return (
        <svg {...common}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case 'moon':
      return (
        <svg {...common}>
          <path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z" />
        </svg>
      );
    case 'sun':
      return (
        <svg {...common}>
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        </svg>
      );
    case 'sync':
      return (
        <svg {...common}>
          <path d="M20 11a8 8 0 0 0-14.3-4.9L4 8" />
          <path d="M4 3v5h5" />
          <path d="M4 13a8 8 0 0 0 14.3 4.9L20 16" />
          <path d="M15 16h5v5" />
        </svg>
      );
    case 'alert':
      return (
        <svg {...common}>
          <path d="M12 3l9.5 17h-19L12 3z" />
          <path d="M12 10v4M12 17h.01" />
        </svg>
      );
    case 'play':
      return (
        <svg {...common}>
          <path d="M7 5l12 7-12 7V5z" />
        </svg>
      );
    case 'skip':
      return (
        <svg {...common}>
          <path d="M5 6l10 6-10 6V6z" />
          <path d="M18 6v12" />
        </svg>
      );
    case 'back':
      return (
        <svg {...common}>
          <path d="M19 6L9 12l10 6V6z" />
          <path d="M6 6v12" />
        </svg>
      );
    case 'trash':
      return (
        <svg {...common}>
          <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" />
        </svg>
      );
    case 'download':
      return (
        <svg {...common}>
          <path d="M12 4v11M7.5 10.5L12 15l4.5-4.5M5 19h14" />
        </svg>
      );
    case 'upload':
      return (
        <svg {...common}>
          <path d="M12 16V5M7.5 9.5L12 5l4.5 4.5M5 19h14" />
        </svg>
      );
    case 'key':
      return (
        <svg {...common}>
          <circle cx="8" cy="14" r="4" />
          <path d="M11 11l9-9M16 6l3 3M14 8l2 2" />
        </svg>
      );
    default:
      return null;
  }
}
