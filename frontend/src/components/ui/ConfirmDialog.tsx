import { useId } from 'react';
import { Dialog, Heading, Modal, ModalOverlay } from 'react-aria-components';

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Accessible confirmation modal built on React Aria Modal/Dialog so destructive workspace,
 * application, key, endpoint, and member mutations keep focus containment and Escape dismissal.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  busy = false,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const titleId = useId();
  const descriptionId = useId();

  return (
    <ModalOverlay
      isOpen={open}
      onOpenChange={(next) => {
        if (!next && !busy) onCancel();
      }}
      className="confirm-dialog-backdrop"
      isDismissable={!busy}
    >
      <Modal className="confirm-dialog">
        <Dialog role="alertdialog" aria-labelledby={titleId} aria-describedby={descriptionId}>
          <Heading id={titleId} slot="title">
            {title}
          </Heading>
          <p id={descriptionId}>{description}</p>
          <div className="confirm-dialog-actions">
            <button
              type="button"
              className="vw-button vw-button--ghost"
              disabled={busy}
              onClick={onCancel}
            >
              {cancelLabel}
            </button>
            <button
              type="button"
              className={tone === 'danger' ? 'vw-button vw-button--danger' : 'vw-button'}
              disabled={busy}
              onClick={onConfirm}
            >
              {busy ? 'Working…' : confirmLabel}
            </button>
          </div>
        </Dialog>
      </Modal>
    </ModalOverlay>
  );
}
