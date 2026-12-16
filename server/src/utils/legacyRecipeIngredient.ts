// A qualifier may be separated from the number by whitespace, punctuation or a note.
const uncertain = /[≈≃~～〜±<>＜＞≤≥]|约(?!\p{Script=Han})|约[为需有合计莫在]|大约|适量|少许|酌情|酌量|随意|若干|大概|大致|左右|上下|将近|接近|至少|最多|不超过|不[少多低高]于|[./／+–—至到近或-]$/u;

/** Only an unqualified, single trailing measurement can become a legacy recipe demand. */
export function parseLegacyRecipeIngredient(raw: string) {
  const line = raw.trim();
  const match = line.match(/^([^\p{N}]+?)(\d+(?:\.\d+)?\s*(?:千克|公斤|毫升|克|斤|升|kg|ml|g|l|个|枚|只|片|份|袋|盒|瓶|罐|根|勺|杯|把|颗|棵))$/iu);
  const name = match?.[1].trimEnd().replace(/[：:]$/, "").trimEnd();
  if (!match || !name || uncertain.test(name)) return { name: line, amount: "" };
  return { name, amount: match[2] };
}
