/**
 * Local-first concept & synonym expansion for smart semantic-style search
 * without requiring any external API keys or network requests.
 */
const CONCEPT_GROUPS: string[][] = [
  ['fitness', 'gym', 'workout', 'exercise', 'training', 'lifting', 'hypertrophy', 'cardio', 'abs', 'legday', 'strength', 'calisthenics'],
  ['food', 'recipe', 'cooking', 'meal', 'dinner', 'lunch', 'breakfast', 'pasta', 'chicken', 'baking', 'dessert', 'protein', 'kitchen', 'ingredient'],
  ['travel', 'vacation', 'trip', 'itinerary', 'hotel', 'flight', 'beach', 'mountain', 'europe', 'japan', 'kyoto', 'paris', 'wanderlust'],
  ['coding', 'programming', 'developer', 'dev', 'software', 'typescript', 'javascript', 'react', 'python', 'api', 'github', 'opensource', 'ai'],
  ['design', 'ui', 'ux', 'uiux', 'minimal', 'aesthetic', 'typography', 'layout', 'figma', 'branding', 'portfolio', 'interior', 'desk', 'setup'],
  ['finance', 'money', 'investing', 'stock', 'etf', 'crypto', 'budget', 'saving', 'tax', 'wealth', 'income', 'dividend'],
  ['fashion', 'outfit', 'style', 'streetwear', 'menswear', 'sneaker', 'watch', 'wardrobe', 'vintage', 'clothing'],
  ['photo', 'photography', 'camera', 'lens', 'portrait', 'lighting', 'colorgrading', 'cinematic', 'editing', 'preset'],
  ['productivity', 'habit', 'routine', 'study', 'focus', 'notion', 'journal', 'discipline', 'tips', 'guide', 'tutorial'],
  ['music', 'guitar', 'piano', 'song', 'playlist', 'beat', 'synth', 'audio', 'vinyl', 'concert'],
  ['tech', 'gadget', 'laptop', 'macbook', 'iphone', 'monitor', 'keyboard', 'desk', 'workspace', 'hardware'],
  ['car', 'cars', 'automotive', 'porsche', 'bmw', 'motor', 'drive', 'supercar', 'detailing'],
];

const SYNONYM_LOOKUP = new Map<string, string[]>();
for (const group of CONCEPT_GROUPS) {
  for (const term of group) {
    SYNONYM_LOOKUP.set(term, group);
  }
}

/**
 * Expands a user query into related concept terms (max 6 extra terms) for local
 * recall while preserving operator syntax like `type:reel` or `creator:name`.
 */
export function expandSmartSearchTerms(rawQuery: string): string[] {
  const tokens = rawQuery
    .toLowerCase()
    .split(/\s+/)
    .filter(t => t.length >= 2 && !t.includes(':'));

  const extra = new Set<string>();
  for (const tok of tokens) {
    const clean = tok.replace(/^#/, '');
    const group = SYNONYM_LOOKUP.get(clean);
    if (!group) continue;
    for (const syn of group) {
      if (syn !== clean && extra.size < 6) {
        extra.add(syn);
      }
    }
  }
  return Array.from(extra);
}

/**
 * Checks whether a query has any matching concept expansions available.
 */
export function hasSmartConceptExpansion(rawQuery: string): boolean {
  return expandSmartSearchTerms(rawQuery).length > 0;
}
