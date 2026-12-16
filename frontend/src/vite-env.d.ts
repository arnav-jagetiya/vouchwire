/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_ORIGIN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module 'virtual:vouchwire-evidence' {
  const manifest: import('./features/evidence/evidenceTypes').EvidenceManifest;
  export default manifest;
}
