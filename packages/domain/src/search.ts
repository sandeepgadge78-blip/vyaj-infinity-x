// Smart Marathi + Roman Marathi + Mobile search helper.
// Heuristic for searching ONLY — never merges customer identities by phone or name.

const DEVANAGARI_TO_ROMAN: Readonly<Record<string, string>> = Object.freeze({
  'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'i', 'उ': 'u', 'ऊ': 'u', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o', 'औ': 'au',
  'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'u', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ं': 'n', '्': '',
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'ळ': 'l',
  'व': 'v', 'श': 'sh', 'ष': 'sh', 'स': 's', 'ह': 'h',
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4', '५': '5', '६': '6', '७': '7', '८': '8', '९': '9'
});

export function transliterateMarathiToRoman(text: string): string {
  let out = '';
  for (const ch of text) {
    out += DEVANAGARI_TO_ROMAN[ch] ?? ch.toLowerCase();
  }
  return out;
}

export function consonantSkeleton(text: string): string {
  return transliterateMarathiToRoman(text)
    .replace(/[^a-z0-9]/g, '')
    .replace(/ph/g, 'f')
    .replace(/w/g, 'v')
    .replace(/c(?=[ei])/g, 's')
    .replace(/c/g, 'k')
    .replace(/[aeiouh]/g, '')
    .replace(/(.)\1+/g, '$1');
}

export function matchesSmartQuery(query: string, haystacks: readonly string[]): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const qDigits = q.replace(/[^0-9]/g, '');
  const qLatin = /^[a-z0-9\s._-]+$/i.test(q);
  const qSkel = qLatin ? consonantSkeleton(q) : '';

  for (const raw of haystacks) {
    if (!raw) continue;
    const low = raw.toLowerCase();
    if (low.includes(q)) return true;
    if (qDigits.length >= 3 && raw.replace(/[^0-9]/g, '').includes(qDigits)) return true;
    if (qLatin) {
      const roman = transliterateMarathiToRoman(raw);
      if (roman.includes(q)) return true;
      if (qSkel.length >= 2 && consonantSkeleton(raw).includes(qSkel)) return true;
    }
  }
  return false;
}
