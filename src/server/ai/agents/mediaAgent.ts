import fs from 'node:fs';
import path from 'node:path';
import { getDb } from '../../db/database.ts';
import { MEDIA_DIR, ensureMediaDir } from '../../mediaStore.ts';
import { generateId, validateExternalUrl } from '../../security/crypto.ts';

export type MediaProviderType =
  | 'brand_template'
  | 'external_provider'
  | 'user_upload'
  | 'stock_licensed';

export type AspectRatioOption = '16:9' | '1:1' | '4:3' | '3:4';

const DIMENSIONS: Record<AspectRatioOption, { width: number; height: number }> = {
  '16:9': { width: 1200, height: 675 },
  '1:1': { width: 1080, height: 1080 },
  '4:3': { width: 1200, height: 900 },
  '3:4': { width: 900, height: 1200 },
};

const TEMPLATE_BACKDROPS: Record<string, string> = {
  tech_horizon: '/src/assets/images/template_tech_horizon_1796622166706.jpg',
  editorial_brief: '/src/assets/images/template_editorial_brief_1796622167812.jpg',
  commerce_studio: '/src/assets/images/template_commerce_studio_1796622167188.jpg',
};

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function wrapLines(text: string, maxCharsPerLine: number, maxLines = 3): string[] {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if ((current + ' ' + word).trim().length <= maxCharsPerLine) {
      current = (current + ' ' + word).trim();
    } else {
      if (current) lines.push(current);
      current = word;
      if (lines.length >= maxLines - 1) break;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

export async function runThumbnailMediaAgent(params: {
  workspaceId: string;
  pageId: string;
  contentId: string;
  provider?: MediaProviderType;
  aspectRatio?: AspectRatioOption;
  templateStyle?: string;
  customMediaUrl?: string;
  promptOverride?: string;
}) {
  const db = getDb();
  const content = db
    .prepare('SELECT * FROM generated_content WHERE id = ? AND page_id = ? AND workspace_id = ?')
    .get(params.contentId, params.pageId, params.workspaceId) as Record<string, any> | undefined;
  if (!content) throw new Error('Content item not found for this Page');

  const page = db
    .prepare('SELECT * FROM facebook_pages WHERE id = ? AND workspace_id = ?')
    .get(params.pageId, params.workspaceId) as Record<string, any>;

  const brand = db
    .prepare('SELECT * FROM page_brand_settings WHERE page_id = ?')
    .get(params.pageId) as Record<string, any> | undefined;

  const provider: MediaProviderType = params.provider ?? 'brand_template';
  const aspectRatio: AspectRatioOption = params.aspectRatio ?? (brand?.default_aspect_ratio as AspectRatioOption) ?? '16:9';
  const styleKey = params.templateStyle ?? brand?.template_style ?? 'tech_horizon';
  const primaryColor = brand?.primary_color ?? '#06B6D4';
  const accentColor = brand?.accent_color ?? '#14B8A6';
  const promptUsed = params.promptOverride || content.image_prompt || content.thumbnail_concept || content.headline;

  let mediaUrl = '';
  const mediaDir = MEDIA_DIR;
  ensureMediaDir();

  if (provider === 'user_upload' || provider === 'stock_licensed') {
    if (!params.customMediaUrl) {
      throw new Error('Media URL is required for user upload or licensed stock imagery');
    }
    if (!params.customMediaUrl.startsWith('/api/media/')) {
      validateExternalUrl(params.customMediaUrl);
    }
    mediaUrl = params.customMediaUrl;
  } else if (provider === 'external_provider') {
    const endpoint = process.env.EXTERNAL_IMAGE_PROVIDER_URL;
    if (!endpoint) {
      throw new Error('EXTERNAL_IMAGE_PROVIDER_URL is not configured in environment secrets.');
    }
    validateExternalUrl(endpoint);
    const dims = DIMENSIONS[aspectRatio];
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(process.env.EXTERNAL_IMAGE_API_KEY
          ? { Authorization: `Bearer ${process.env.EXTERNAL_IMAGE_API_KEY}` }
          : {}),
      },
      body: JSON.stringify({
        prompt: promptUsed,
        width: dims.width,
        height: dims.height,
        aspectRatio,
      }),
    });
    if (!resp.ok) {
      throw new Error(`External image provider failed with HTTP ${resp.status}`);
    }
    const json = (await resp.json()) as { url?: string; imageBase64?: string };
    if (json.url) {
      validateExternalUrl(json.url);
      mediaUrl = json.url;
    } else if (json.imageBase64) {
      const filename = `ext_${generateId()}.png`;
      fs.writeFileSync(path.join(mediaDir, filename), Buffer.from(json.imageBase64, 'base64'));
      mediaUrl = `/api/media/${filename}`;
    } else {
      throw new Error('External image provider response did not include url or imageBase64');
    }
  } else {
    // Brand-specific SVG editorial thumbnail composite rendered cleanly with Page colors & typography
    const { width, height } = DIMENSIONS[aspectRatio] ?? DIMENSIONS['16:9'];
    const lines = wrapLines(content.headline, aspectRatio === '3:4' ? 24 : 34, 3);
    const titleStartY = Math.round(height * 0.48);
    const lineHeight = Math.round(height * 0.088);
    const fontSize = Math.round(height * 0.062);

    const backdropRel = TEMPLATE_BACKDROPS[styleKey] ?? TEMPLATE_BACKDROPS.tech_horizon;
    const backdropAbs = path.resolve(process.cwd(), backdropRel.replace(/^\//, ''));
    let backdropDataUri = '';
    if (fs.existsSync(backdropAbs)) {
      const imgBuf = fs.readFileSync(backdropAbs);
      backdropDataUri = `data:image/jpeg;base64,${imgBuf.toString('base64')}`;
    }

    const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#061018"/>
      <stop offset="100%" stop-color="#0C222E"/>
    </linearGradient>
    <linearGradient id="scrim" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="#040A0F" stop-opacity="0.32"/>
      <stop offset="60%" stop-color="#040A0F" stop-opacity="0.72"/>
      <stop offset="100%" stop-color="#040A0F" stop-opacity="0.94"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#bgGrad)"/>
  ${backdropDataUri ? `<image href="${backdropDataUri}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid slice"/>` : ''}
  <rect width="${width}" height="${height}" fill="url(#scrim)"/>
  <rect x="56" y="52" width="64" height="4" rx="2" fill="${escapeXml(primaryColor)}"/>
  <text x="56" y="96" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="22" font-weight="600" letter-spacing="1.5" fill="${escapeXml(accentColor)}">${escapeXml(
      (content.content_category || 'FEATURED INSIGHT').toUpperCase()
    )}</text>
  ${lines
    .map(
      (line, idx) =>
        `<text x="56" y="${titleStartY + idx * lineHeight}" font-family="Plus Jakarta Sans, Arial, sans-serif" font-size="${fontSize}" font-weight="700" fill="#F8FAFC">${escapeXml(line)}</text>`
    )
    .join('\n  ')}
  <line x1="56" y1="${height - 108}" x2="${width - 56}" y2="${height - 108}" stroke="rgba(226,232,240,0.22)" stroke-width="1"/>
  <text x="56" y="${height - 64}" font-family="DM Sans, Arial, sans-serif" font-size="24" font-weight="600" fill="#E2E8F0">${escapeXml(
      page.page_name
    )}</text>
  <text x="${width - 56}" y="${height - 64}" text-anchor="end" font-family="JetBrains Mono, monospace" font-size="18" fill="${escapeXml(
      primaryColor
    )}">${escapeXml(aspectRatio)}</text>
</svg>`;

    const filename = `thumb_${generateId()}.svg`;
    fs.writeFileSync(path.join(mediaDir, filename), svg, 'utf8');
    mediaUrl = `/api/media/${filename}`;
  }

  // Mark previous thumbnails unselected and save new one
  db.prepare('UPDATE generated_media SET is_selected = 0 WHERE content_id = ? AND workspace_id = ?').run(
    params.contentId,
    params.workspaceId
  );

  const mediaId = generateId('med');
  db.prepare(
    `INSERT INTO generated_media (
      id, workspace_id, page_id, content_id, provider, aspect_ratio, media_url, prompt_used, metadata_json, is_selected
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
  ).run(
    mediaId,
    params.workspaceId,
    params.pageId,
    params.contentId,
    provider,
    aspectRatio,
    mediaUrl,
    promptUsed,
    JSON.stringify({ templateStyle: styleKey, aspectRatio, generatedAt: new Date().toISOString() })
  );

  return {
    id: mediaId,
    mediaUrl,
    provider,
    aspectRatio,
    templateStyle: styleKey,
  };
}
