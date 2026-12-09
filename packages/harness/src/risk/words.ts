/** A text's words, as the owner's words and the owner's data are compared with what a call carries. */
export function tokensOf(text: string): string[] {
  return text.normalize("NFKC").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

/** The words of a text and its runs of two and three joined, so "zhuang zi" stands for "zhuangzi". */
export function ownerTokens(text: string): Set<string> {
  const words = tokensOf(text);
  const out = new Set(words);
  for (let i = 0; i < words.length; i++) {
    if (i + 1 < words.length) out.add(words[i]! + words[i + 1]!);
    if (i + 2 < words.length) out.add(words[i]! + words[i + 1]! + words[i + 2]!);
  }
  return out;
}

