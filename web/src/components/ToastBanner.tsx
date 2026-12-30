import type { NotificationActionId } from '../../../shared/lib/index.mjs';
import type { ToastItem } from '../hooks/useNotifications.ts';
import { Icon } from './Icon.tsx';

interface ToastBannerProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  onAction?: (toast: ToastItem, actionId: NotificationActionId) => void;
}

export function ToastBanner({ toasts, onDismiss, onAction }: ToastBannerProps) {
  if (toasts.length === 0) return null;
  return (
    <div className="toast-stack" role="region" aria-label="Coach notifications" aria-live="polite">
      {toasts.map((item) => (
        <div key={item.id} className={`toast-item ${item.severity}`}>
          <div className="row-between">
            <strong>{item.title}</strong>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label="Dismiss notification"
              onClick={() => onDismiss(item.id)}
            >
              <Icon name="close" size={16} />
            </button>
          </div>
          <p className="small muted">{item.body}</p>
          {item.actions && item.actions.length > 0 && onAction && (
            <div className="row-wrap">
              {item.actions.slice(0, 4).map((act) => (
                <button
                  key={act.id}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    onAction(item, act.id);
                    onDismiss(item.id);
                  }}
                >
                  {act.label}
                </button>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
