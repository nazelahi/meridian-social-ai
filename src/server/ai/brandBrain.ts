import { Type } from '@google/genai';
import { getDb } from '../db/database.ts';
import { getAIProvider } from './geminiClient.ts';
import { wrapUntrustedData } from '../security/crypto.ts';

export interface BrandProfileProposal {
  writingStyle: string;
  tone: string;
  vocabulary: string[];
  captionStructure: string;
  promotionalStyle: string;
  confidence: 'low' | 'medium' | 'high';
  sampleSize: number;
  analyzedAt: string;
}

const MIN_POSTS = 3;

/**
 * Analyze the page's recent published posts and PROPOSE a detected brand
 * profile. Stored separately from the approved profile — the user must
 * review and apply it manually (spec: detected profiles need approval).
 */
export async function analyzeBrandProfile(workspaceId: string, pageId: string): Promise<BrandProfileProposal> {
  const db = getDb();
  const posts = db
    .prepare(
      `SELECT c.headline, c.body_text, c.short_caption
       FROM published_posts pp
       JOIN generated_content c ON c.id = pp.content_id
       WHERE pp.workspace_id = ? AND pp.page_id = ?
       ORDER BY pp.published_at DESC LIMIT 20`
    )
    .all(workspaceId, pageId) as Array<{ headline: string; body_text: string; short_caption: string }>;

  if (posts.length < MIN_POSTS) {
    throw new Error(`Need at least ${MIN_POSTS} published posts to detect a brand profile (found ${posts.length})`);
  }

  const corpus = posts
    .map((p, i) => `${i + 1}. ${wrapUntrustedData('headline', p.headline || '')}\n${wrapUntrustedData('body', (p.body_text || '').slice(0, 800))}`)
    .join('\n---\n');

  const ai = getAIProvider();
  const res = await ai.generateStructured<Omit<BrandProfileProposal, 'sampleSize' | 'analyzedAt'>>({
    workspaceId,
    agentName: 'page_understanding',
    systemInstruction:
      'You are a brand analyst. Detect the writing style, tone, vocabulary, caption structure and promotional style ' +
      'from the provided posts. Describe only what is observable — never invent brand facts. Output ONLY valid JSON.',
    prompt: `Analyze these ${posts.length} published Facebook posts and return JSON:\n${corpus}\n\nReturn {"writingStyle":"...","tone":"...","vocabulary":["terms"],"captionStructure":"...","promotionalStyle":"...","confidence":"low|medium|high"}`,
    responseSchema: {
      type: Type.OBJECT,
      properties: {
        writingStyle: { type: Type.STRING },
        tone: { type: Type.STRING },
        vocabulary: { type: Type.ARRAY, items: { type: Type.STRING } },
        captionStructure: { type: Type.STRING },
        promotionalStyle: { type: Type.STRING },
        confidence: { type: Type.STRING },
      },
      required: ['writingStyle', 'tone', 'vocabulary', 'captionStructure', 'promotionalStyle', 'confidence'],
    },
    timeoutMs: 90_000,
  });

  const p = res.parsed;
  const proposal: BrandProfileProposal = {
    writingStyle: String(p?.writingStyle || ''),
    tone: String(p?.tone || ''),
    vocabulary: Array.isArray(p?.vocabulary) ? p.vocabulary.map(String).slice(0, 30) : [],
    captionStructure: String(p?.captionStructure || ''),
    promotionalStyle: String(p?.promotionalStyle || ''),
    confidence: ['low', 'medium', 'high'].includes(String(p?.confidence)) ? (p!.confidence as BrandProfileProposal['confidence']) : 'low',
    sampleSize: posts.length,
    analyzedAt: new Date().toISOString(),
  };

  db.prepare(
    `UPDATE page_intelligence_profiles
     SET auto_profile_json = ?, auto_profile_at = datetime('now'), updated_at = datetime('now')
     WHERE page_id = ? AND workspace_id = ?`
  ).run(JSON.stringify(proposal), pageId, workspaceId);

  return proposal;
}

/** Apply an approved proposal's mappable fields to the live profile. */
export function applyBrandProfileProposal(workspaceId: string, pageId: string): { applied: string[] } {
  const db = getDb();
  const row = db
    .prepare(`SELECT auto_profile_json FROM page_intelligence_profiles WHERE page_id = ? AND workspace_id = ?`)
    .get(pageId, workspaceId) as { auto_profile_json?: string } | undefined;
  if (!row?.auto_profile_json) throw new Error('No detected brand profile to apply — run analysis first');
  const proposal = JSON.parse(row.auto_profile_json) as BrandProfileProposal;

  const applied: string[] = [];
  const updates: string[] = [];
  const values: unknown[] = [];
  if (proposal.writingStyle) {
    updates.push('preferred_writing_style = ?');
    values.push(proposal.writingStyle.slice(0, 300));
    applied.push('writing style');
  }
  if (proposal.tone) {
    updates.push('brand_voice = ?');
    values.push(proposal.tone.slice(0, 300));
    applied.push('brand voice');
  }
  if (proposal.captionStructure) {
    updates.push('cultural_notes = COALESCE(cultural_notes, \'\') || ?');
    values.push(`\n[Detected caption structure] ${proposal.captionStructure.slice(0, 300)}`);
    applied.push('caption structure note');
  }
  if (updates.length === 0) throw new Error('Detected profile had no applicable fields');
  values.push(pageId, workspaceId);
  db.prepare(
    `UPDATE page_intelligence_profiles SET ${updates.join(', ')}, updated_at = datetime('now') WHERE page_id = ? AND workspace_id = ?`
  ).run(...(values as never[]));
  return { applied };
}
