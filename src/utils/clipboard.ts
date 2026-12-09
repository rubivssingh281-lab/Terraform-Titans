export interface TextClipboard {
  writeText(text: string): Promise<void>;
}

export async function copyTextToClipboard(
  text: string,
  clipboard: TextClipboard | undefined,
): Promise<void> {
  if (!clipboard?.writeText) {
    throw new Error('Clipboard access is unavailable in this browser.');
  }
  await clipboard.writeText(text);
}
