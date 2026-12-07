import { randomUUID } from 'crypto';
import { Type } from '@google/genai';
import { getDb } from '../db/database.ts';
import { getAIProvider } from './geminiClient.ts';
import { fetchRssFeedItems } from './rssFetcher.ts';
import { wrapUntrustedData } from '../security/crypto.ts';

export function addListeningKeyword(workspaceId: string, pageId: string, keyword: string): string {
  const db = getDb();
  const page = db.prepare('SELECT id FROM facebook_pages WHERE id = ? AND workspace_id = ?').get(pageId, workspaceId);
  if (!page) throw new Error('Page not found');
  const kw = keyword.trim().slice(0, 120);
  if (!kw) throw new Error('Keyword required');
  const id = randomUUID();
  db.prepare(
    `INSERT INTO social_listening_keywords (id, workspace_id, page_id, keyword) VALUES (?, ?, ?, ?)
     ON CONFLICT(page_id, keyword) DO NOTHING`
  ).run(id, workspaceId, pageId, kw);
  return id;
}

export function removeListeningKeyword(workspaceId: string, keywordId: string): boolean {
  const r = getDb()
    .prepare(`DELETE FROM social_listening_keywords WHERE id = ? AND workspace_id = ?`)
    .run(keywordId, workspaceId);
  return r.changes > 0;
}

export function listListeningKeywords(workspaceId: string, pageId: string) {
  return getDb()
    .prepare(`SELECT * FROM social_listening_keywords WHERE workspace_id = ? AND page_id = ? ORDER BY created_at DESC`)
    .all(workspaceId, pageId);
}

export function listListeningHits(workspaceId: string, pageId: string, limit = 50) {
  return getDb()
    .prepare(`SELECT * FROM social_listening_hits WHERE workspace_id = ? AND page_id = ? ORDER BY created_at DESC LIMIT ?`)
    .all(workspaceId, pageId, limit);
}

/**
 * Scan configured RSS research sources for page keywords.
 * Only real feed items are stored; sentiment is AI-classified per match.
 * Runs at most once per call — intended for weekly job + manual trigger.
 */
export async function runSocialListeningScan(workspaceId: string, pageId: string): Promise<{ hits: number; scanned: number }> {
  const db = getDb();
  const keywords = listListeningKeywords(workspaceId, pageId).map((k: any) => String(k.keyword).toLowerCase());
  if (keywords.length === 0) return { hits: 0, scanned: 0 };

  const sources = db
    .prepare(`SELECT * FROM research_sources WHERE workspace_id = ? AND (page_id = ? OR page_id IS NULL) AND is_active = 1 AND source_type = 'RSS'`)
    .all(workspaceId, pageId) as Array<{ id: string; name: string; url: string }>;
  if (sources.length === 0) return { hits: 0, scanned: 0 };

  const matches: Array<{ keyword: string; title: string; link: string; summary: string; source: string; publishedAt: string }> = [];
  let scanned = 0;
  for (const src of sources.slice(0, 10)) {
    try {
      const items = await fetchRssFeedItems(src.url, src.name, 8);
      scanned += items.length;
      for (const item of items) {
        const haystack = `${item.title} ${item.summary}`.toLowerCase();
        for (const kw of keywords) {
          if (kw && haystack.includes(kw)) {
            matches.push({
              keyword: kw,
              title: item.title,
              link: item.link,
              summary: item.summary,
              source: src.name,
              publishedAt: item.publishedAt,
            });
            break; // one keyword match per item is enough
          }
        }
      }
    } catch {
      // feed failures are non-fatal — other sources still scanned
    }
  }

  // Dedupe by link
  const seen = new Set<string>();
  const unique = matches.filter((m) => (seen.has(m.link) ? false : (seen.add(m.link), true))).slice(0, 20);

  // AI sentiment classification for matches only (batched, cheap)
  const sentiments = new Map<number, string>();
  if (unique.length > 0) {
    try {
      const ai = getAIProvider();
      const res = await ai.generateStructured<{ results: Array<{ index: number; sentiment: string }> }>({
        workspaceId,
        agentName: 'analytics',
        systemInstruction: 'Classify each news item sentiment as exactly "positive", "negative" or "neutral". Output ONLY valid JSON.',
        prompt: `Classify sentiment of these items:\n${unique.map((m, i) => `${i}: ${wrapUntrustedData('title', m.title)}`).join('\n')}\nReturn {"results":[{"index":0,"sentiment":"neutral"}]}`,
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            results: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: { index: { type: Type.NUMBER }, sentiment: { type: Type.STRING } },
                required: ['index', 'sentiment'],
              },
            },
          },
          required: ['results'],
        },
        timeoutMs: 60_000,
      });
      for (const r of res.parsed?.results || []) {
        const s = String(r.sentiment).toLowerCase();
        sentiments.set(Number(r.index), ['positive', 'negative', 'neutral'].includes(s) ? s : 'neutral');
      }
    } catch {
      // sentiment stays neutral if AI unavailable
    }
  }

  const insert = db.prepare(
    `INSERT INTO social_listening_hits (id, workspace_id, page_id, keyword, title, link, source_name, summary, sentiment, published_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(page_id, link) DO NOTHING`
  );
  let hits = 0;
  db.exec('BEGIN');
  try {
    unique.forEach((m, i) => {
      const sentiment = sentiments.get(i) || 'neutral';
      const r = insert.run(
        randomUUID(), workspaceId, pageId, m.keyword, m.title.slice(0, 300), m.link.slice(0, 500),
        m.source, m.summary.slice(0, 600), sentiment, m.publishedAt || null
      );
      hits += Number(r.changes);
      if (sentiment === 'negative' && r.changes > 0) {
        db.prepare(
          `INSERT INTO proactive_notifications (id, workspace_id, page_id, alert_type, severity, title, what_happened, why_it_matters, supporting_evidence, recommended_action, dedupe_key)
           VALUES (?, ?, ?, 'SOCIAL_LISTENING', 'MEDIUM', ?, ?, ?, ?, ?, ?)`
        ).run(
          randomUUID(), workspaceId, pageId,
          `Negative mention detected: "${m.keyword}"`,
          wrapUntrustedData('title', m.title).slice(0, 400),
          `A monitored keyword matched a negatively-classified news item from ${m.source}.`,
          JSON.stringify({ link: m.link, keyword: m.keyword }),
          'Review the source and consider a response or clarification post.',
          `listen_neg_${pageId}_${m.link.slice(-40)}`
        );
      }
    });
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { hits, scanned };
}
