const TEXT_NAME =
  /\.(md|txt|json|ya?ml|toml|csv|ts|tsx|js|jsx|py|rs|go|java|c|cpp|h|html|css|sql|sh|xml|log|ini|env\.example)$/i;
const MAX_FILES = 6;
const MAX_CHARS = 50_000;

/** Turns dropped, pasted or picked files into text a bot can read in the message itself. */
export function readFilesAsText(files: ArrayLike<File>): Promise<string[]> {
  return Promise.all(
    Array.from(files)
      .slice(0, MAX_FILES)
      .map(async (file) => {
        if (!file.type.startsWith("text/") && !TEXT_NAME.test(file.name)) {
          return `File: ${file.name} (${file.size} bytes; binary)`;
        }
        const body = await file.text();
        const note = body.length > MAX_CHARS ? `\n[Only the first ${MAX_CHARS} characters]` : "";
        return `File: ${file.name}\n${body.slice(0, MAX_CHARS)}${note}`;
      }),
  );
}
