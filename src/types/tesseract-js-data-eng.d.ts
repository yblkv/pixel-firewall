// The English language package ships without TypeScript types. This declares the small part the
// tool uses: where the language file is and whether it is gzipped.
declare module '@tesseract.js-data/eng' {
  const englishLanguageData: {
    readonly code: string;
    readonly gzip: boolean;
    readonly langPath: string;
  };
  export default englishLanguageData;
}
