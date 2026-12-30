import { useEffect, useId, useRef } from 'react';
import type { ReactNode, SyntheticEvent } from 'react';
import { Icon } from './Icon.tsx';

interface DialogProps {
  open: boolean;
  title: string;
  onClose: () => void;
  onCancelIntercept?: () => boolean;
  hideCloseButton?: boolean;
  children: ReactNode;
}

/**
 * Accessible native <dialog> using showModal()/close() via ref.
 * Supports deliberate `cancel` (Escape key) interception for FrictionPauseModal.
 */
export function Dialog({
  open,
  title,
  onClose,
  onCancelIntercept,
  hideCloseButton = false,
  children
}: DialogProps) {
  const ref = useRef<HTMLDialogElement | null>(null);
  const titleId = useId();

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  const handleCancel = (ev: SyntheticEvent<HTMLDialogElement>) => {
    if (onCancelIntercept && onCancelIntercept()) {
      ev.preventDefault();
      return;
    }
    onClose();
  };

  return (
    <dialog
      ref={ref}
      className="vg-dialog"
      aria-labelledby={titleId}
      onCancel={handleCancel}
    >
      <div className="dialog-body">
        <div className="dialog-header">
          <h2 id={titleId}>{title}</h2>
          {!hideCloseButton && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              aria-label="Close dialog"
              onClick={onClose}
            >
              <Icon name="close" size={18} />
            </button>
          )}
        </div>
        {children}
      </div>
    </dialog>
  );
}
