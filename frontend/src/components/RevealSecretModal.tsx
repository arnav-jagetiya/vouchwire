import { useEffect, useRef, useState } from 'react';
import { Check, Copy, KeyRound, ShieldAlert } from 'lucide-react';
import { Dialog, Heading, Modal } from 'react-aria-components';

interface RevealSecretModalProps {
  open: boolean;
  title: string;
  label: string;
  secretValue: string;
  warning: string;
  onClose: () => void;
}

/**
 * Accessible one-time secret / API key reveal dialog using React Aria focus containment, Escape
 * dismissal, focus restoration, and live-region copy feedback.
 */
export function RevealSecretModal({
  open,
  title,
  label,
  secretValue,
  warning,
  onClose,
}: RevealSecretModalProps) {
  const [copiedSecret, setCopiedSecret] = useState<string | null>(null);
  const restoreFocusRef = useRef<HTMLElement | null>(null);
  const copied = open && copiedSecret === secretValue;

  useEffect(() => {
    if (open) {
      restoreFocusRef.current = document.activeElement as HTMLElement | null;
      return undefined;
    }
    const restore = restoreFocusRef.current;
    restoreFocusRef.current = null;
    if (restore) {
      requestAnimationFrame(() => restore.focus());
    }
    return undefined;
  }, [open]);

  function handleClose() {
    setCopiedSecret(null);
    onClose();
  }

  async function onCopy() {
    try {
      await navigator.clipboard.writeText(secretValue);
      setCopiedSecret(secretValue);
    } catch {
      setCopiedSecret(null);
    }
  }

  return (
    <Modal
      isOpen={open}
      onOpenChange={(next) => {
        if (!next) handleClose();
      }}
      className="secret-modal-overlay"
      isDismissable={false}
    >
      <Dialog className="secret-dialog" aria-labelledby="reveal-secret-title">
        <div className="secret-dialog-header">
          <span className="secret-dialog-icon" aria-hidden="true">
            <KeyRound size={18} />
          </span>
          <div>
            <p className="micro-label">ONE-TIME CREDENTIAL REVEAL</p>
            <Heading id="reveal-secret-title" slot="title">
              {title}
            </Heading>
          </div>
        </div>

        <div className="secret-warning" role="note">
          <ShieldAlert size={16} aria-hidden="true" />
          <p>{warning}</p>
        </div>

        <div className="secret-value-box">
          <span className="micro-label">{label}</span>
          <code className="secret-plaintext" tabIndex={0}>
            {secretValue}
          </code>
        </div>

        <div className="secret-dialog-actions">
          <button type="button" className="button button-outline" onClick={() => void onCopy()}>
            {copied ? (
              <>
                <Check size={15} aria-hidden="true" /> Copied
              </>
            ) : (
              <>
                <Copy size={15} aria-hidden="true" /> Copy value
              </>
            )}
          </button>
          <button type="button" className="button button-primary" onClick={handleClose}>
            I have saved this value
          </button>
        </div>

        <p className="sr-only" role="status" aria-live="polite">
          {copied ? `${label} copied to clipboard.` : ''}
        </p>
      </Dialog>
    </Modal>
  );
}
