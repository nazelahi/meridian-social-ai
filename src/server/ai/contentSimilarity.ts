import { getDb } from '../db/database';

const STOP_WORDS = new Set(
  ('the a an and or but of to in on for with at by from as is are was were be been it its this that these those you your we our they their he she his her i me my not no do does did have has had will would can could should about into over after before between under again further then once here there when where why how all any both each few more most other some such only own same so than too very just also').split(' ')
);

export function normalizeForSimilarity(text: string): string {
  return text
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^a-z0-9\s#]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenSet(text: string): Set<string> {
  return new Set(
    normalizeForSimilarity(text)
      .split(' ')
      .filter((t) => t.length > 2 && !STOP_WORDS.has(t))
  );
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const t of a) if (b.has(t)) intersection++;
  return intersection / (a.size + b.size - intersection);
}

export interface SimilarPost {
  id: string;
  headline: string;
  similarity: number;
}

/** Deterministic duplicate check vs the page's recent posts. No AI involved. */
export function findSimilarPosts(
  workspaceId: string,
  pageId: string,
  text: string,
  limit = 10
): SimilarPost[] {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT pp.id, c.headline, c.body_text FROM published_posts pp
       JOIN generated_content c ON c.id = pp.content_id
       WHERE pp.workspace_id = ? AND pp.page_id = ?
       ORDER BY pp.created_at DESC LIMIT 25`
    )
    .all(workspaceId, pageId) as Array<{ id: string; headline: string; body_text?: string | null }>;

  const candidate = tokenSet(`${text}`);
  const results: SimilarPost[] = [];
  for (const row of rows) {
    const past = tokenSet(`${row.headline || ''} ${row.body_text || ''}`);
    const sim = jaccardSimilarity(candidate, past);
    if (sim > 0.35) {
      results.push({ id: row.id, headline: row.headline || '', similarity: sim });
    }
  }
  return results.sort((a, b) => b.similarity - a.similarity).slice(0, limit);
}
