/**
 * Lazily loads self-hosted Newsreader italic font-faces (`@fontsource/newsreader`, SIL
 * OFL-1.1) only when public editorial views request it. Authenticated console routes and
 * initial JS/CSS bundles never download serif assets.
 */
let editorialFontsPromise: Promise<void> | null = null;

export function ensureEditorialFontsLoaded(): Promise<void> {
  if (!editorialFontsPromise) {
    editorialFontsPromise = Promise.all([
      import('@fontsource/newsreader/latin-400-italic.css'),
      import('@fontsource/newsreader/latin-500-italic.css'),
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
