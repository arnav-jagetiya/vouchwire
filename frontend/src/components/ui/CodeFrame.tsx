import { useState } from 'react';
import { Check, Copy } from 'lucide-react';

export interface CodeFrameProps {
  title: string;
  language?: string | undefined;
  code: string;
}

/** Accessible copyable code block with live status announcement. */
export function CodeFrame({ title, language, code }: CodeFrameProps) {
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  }

  return (
    <figure className="code-frame">
      <figcaption className="code-frame-head">
        <span>
          {title}
          {language ? ` · ${language}` : ''}
        </span>
        <button
          type="button"
          className="icon-button"
          onClick={() => void handleCopy()}
          aria-label={copied ? `Copied ${title}` : `Copy ${title}`}
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
        </button>
      </figcaption>
      <pre className="code-frame-pre" tabIndex={0} role="region" aria-label={`${title} code`}>
        <code>{code}</code>
      </pre>
      <span className="sr-only" aria-live="polite">
        {copied ? `${title} copied to clipboard.` : ''}
      </span>
    </figure>
  );
}
