import { sanitizeUntrustedText, validateExternalUrl } from '../security/crypto.ts';

export interface RssFeedItem {
  title: string;
  link: string;
  summary: string;
  publishedAt: string;
  sourceName: string;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractTag(xml: string, tagName: string): string {
  const regex = new RegExp(`<${tagName}[^>]*>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const match = xml.match(regex);
  return match ? decodeXmlEntities(match[1]) : '';
}

export async function fetchRssFeedItems(
  rawUrl: string,
  sourceName: string,
  limit = 6
): Promise<RssFeedItem[]> {
  const validUrl = validateExternalUrl(rawUrl);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await fetch(validUrl.toString(), {
      signal: controller.signal,
      headers: {
        'User-Agent': 'MeridianSocialAI-ResearchBot/1.0',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
      },
    });
    if (!res.ok) {
      throw new Error(`Feed returned HTTP ${res.status}`);
    }
    const xml = await res.text();
    const items: RssFeedItem[] = [];

    // Parse RSS <item> blocks
    const itemMatches = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? [];
    for (const block of itemMatches.slice(0, limit)) {
      const title = sanitizeUntrustedText(extractTag(block, 'title'), 240);
      const link = extractTag(block, 'link').trim();
      const description = sanitizeUntrustedText(
        extractTag(block, 'description') || extractTag(block, 'content:encoded'),
        600
      );
      const pubDate = extractTag(block, 'pubDate') || extractTag(block, 'dc:date') || new Date().toISOString();
      if (title && link) {
        items.push({
          title,
          link,
          summary: description,
          publishedAt: pubDate,
          sourceName,
        });
      }
    }

    // Parse Atom <entry> blocks if no RSS items found
    if (items.length === 0) {
      const entryMatches = xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? [];
      for (const block of entryMatches.slice(0, limit)) {
        const title = sanitizeUntrustedText(extractTag(block, 'title'), 240);
        const linkMatch = block.match(/<link[^>]+href=["']([^"']+)["']/i);
        const link = linkMatch ? linkMatch[1].trim() : '';
        const summary = sanitizeUntrustedText(
          extractTag(block, 'summary') || extractTag(block, 'content'),
          600
        );
        const updated = extractTag(block, 'updated') || extractTag(block, 'published') || new Date().toISOString();
        if (title && link) {
          items.push({
            title,
            link,
            summary,
            publishedAt: updated,
            sourceName,
          });
        }
      }
    }

    return items;
  } finally {
    clearTimeout(timer);
  }
}
