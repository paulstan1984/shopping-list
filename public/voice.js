const numbers = {
  en: { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, half: 0.5 },
  ro: { un: 1, o: 1, unu: 1, una: 1, doi: 2, două: 2, doua: 2, trei: 3, patru: 4, cinci: 5, șase: 6, sase: 6, șapte: 7, sapte: 7, opt: 8, nouă: 9, noua: 9, zece: 10, jumătate: 0.5, jumatate: 0.5 },
};

const units = /^(kg|kilograms?|kilograme?|kilogram(?:e|ul)?|g|grams?|grame?|grame?le|l|liters?|litres?|litri|litru|litre|ml|milliliters?|mililitri|pieces?|pcs|bucăți|bucati|bucată|bucata|buc|bottles?|sticle|sticlă|sticla|cartons?|cutii|cutie|packs?|pachete|pachet)(?=\s|$)/iu;

export function parseVoiceItems(transcript, locale) {
  const parts = transcript.split(/(?<!\d),(?!\d)|(?<=\d),(?!\d)|(?<!\d),(?=\d)|[;\n]+|\s+(?:and|și|si)\s+/iu)
    .map((part) => part.trim().replace(/[.!?]+$/u, '').trim()).filter(Boolean);
  if (!parts.length) return null;
  const items = [];
  for (const part of parts) {
    let name = part;
    let quantity = 1;
    let unit = '';
    const first = name.match(/^(\d+(?:[.,]\d+)?|[\p{L}]+)(?:\s+|$)/u);
    if (first) {
      const word = first[1].toLocaleLowerCase(locale);
      const vocabulary = { ...numbers[locale === 'ro' ? 'en' : 'ro'], ...numbers[locale] };
      const value = /^\d/u.test(word) ? Number(word.replace(',', '.'))
        : Object.hasOwn(vocabulary, word) ? vocabulary[word] : undefined;
      if (value !== undefined) {
        quantity = value;
        name = name.slice(first[0].length).trim();
        const match = name.match(units);
        if (match) {
          unit = match[0];
          name = name.slice(match[0].length).trim().replace(/^de\s+/iu, '');
        }
      }
    }
    if (!name || name.length > 120 || !Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) return null;
    items.push({ name, quantity, unit, source: part });
  }
  return items;
}
