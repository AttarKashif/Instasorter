import { Post } from '../types';

export type ExtractedTemplateKind = 'recipe' | 'workout' | 'links' | 'checklist';

export interface ExtractedTemplateData {
  kind: ExtractedTemplateKind;
  title: string;
  items: string[];
  links: string[];
}

const RECIPE_HINT = /\b(ingredients?|tbsp|tsp|cups?|grams?|preheat|simmer|bake|boil|chop|servings?|recipe)\b/i;
const WORKOUT_HINT = /\b(\d+\s*[x×]\s*\d+|sets?|reps?|superset|warmup|deadlift|squat|bench press|dumbbell|barbell|rest\s+\d+)\b/i;
const URL_REGEX = /https?:\/\/[^\s)>"']+/gi;

/**
 * Extracts structured, interactive checklist items (recipe ingredients,
 * workout sets/reps, bullet lists, or saved URLs) purely on-device from
 * caption, OCR text, and personal notes.
 */
export function extractPostTemplate(post: Post): ExtractedTemplateData | null {
  const source = [post.caption || '', post.ocrText || '', post.notes || '']
    .filter(Boolean)
    .join('\n')
    .trim();

  if (!source) return null;

  const links = Array.from(new Set(source.match(URL_REGEX) || [])).slice(0, 8);
  const lines = source
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);

  const bulletLines = lines
    .filter(l => /^([•\-*▪▸✅☑️☐]|\d+[.)])\s+/.test(l))
    .map(l => l.replace(/^([•\-*▪▸✅☑️☐]|\d+[.)])\s+/, '').trim())
    .filter(l => l.length >= 2 && l.length <= 160)
    .slice(0, 14);

  const workoutLines = lines
    .filter(l => /\d+\s*[x×]\s*\d+|sets?\s+of|\breps?\b/i.test(l))
    .filter(l => l.length >= 3 && l.length <= 140)
    .slice(0, 12);

  if (RECIPE_HINT.test(source) && bulletLines.length >= 2) {
    return {
      kind: 'recipe',
      title: 'Recipe checklist',
      items: bulletLines,
      links,
    };
  }

  if (WORKOUT_HINT.test(source) && (workoutLines.length >= 2 || bulletLines.length >= 2)) {
    return {
      kind: 'workout',
      title: 'Workout plan',
      items: workoutLines.length >= 2 ? workoutLines : bulletLines,
      links,
    };
  }

  if (bulletLines.length >= 3) {
    return {
      kind: 'checklist',
      title: 'Extracted checklist',
      items: bulletLines,
      links,
    };
  }

  if (links.length >= 1) {
    return {
      kind: 'links',
      title: 'Links in post',
      items: [],
      links,
    };
  }

  return null;
}
