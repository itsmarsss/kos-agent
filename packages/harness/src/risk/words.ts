/** A text's words, as the owner's words and the owner's data are compared with what a call carries. */
export function tokensOf(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
