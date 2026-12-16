/**
 * Lazily loads self-hosted Instrument Serif font-faces (`@fontsource/instrument-serif`, SIL
 * OFL-1.1, Copyright 2022 The Instrument Serif Project Authors) only when public editorial views
 * request it. Authenticated console routes and initial JS/CSS bundles never download serif assets.
 */
let editorialFontsPromise: Promise<void> | null = null;

export function ensureEditorialFontsLoaded(): Promise<void> {
  if (!editorialFontsPromise) {
    editorialFontsPromise = Promise.all([
      import('@fontsource/instrument-serif/latin-400.css'),
      import('@fontsource/instrument-serif/latin-400-italic.css'),
    ])
      .then(() => undefined)
      .catch((error) => {
        editorialFontsPromise = null;
        throw error;
      });
  }
  return editorialFontsPromise;
}

/** Resets cached font load state strictly for isolated unit tests. */
export function resetEditorialFontsLoaderForTests(): void {
  editorialFontsPromise = null;
}
