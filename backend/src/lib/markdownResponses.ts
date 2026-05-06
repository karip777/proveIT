import type { Request, Response } from 'express';

type AcceptEntry = {
  mediaType: string;
  q: number;
};

function parseAcceptHeader(acceptHeader: string): AcceptEntry[] {
  return acceptHeader
    .split(',')
    .map((part) => {
      const [rawMediaType, ...params] = part.trim().split(';');
      const qParam = params.find((param) => param.trim().startsWith('q='));
      const parsedQ = qParam ? Number(qParam.trim().slice(2)) : 1;

      return {
        mediaType: rawMediaType.trim().toLowerCase(),
        q: Number.isFinite(parsedQ) ? parsedQ : 0,
      };
    })
    .filter((entry) => entry.mediaType.length > 0);
}

function bestQ(entries: AcceptEntry[], mediaTypes: string[]): number {
  return entries
    .filter((entry) => mediaTypes.includes(entry.mediaType))
    .reduce((best, entry) => Math.max(best, entry.q), 0);
}

export function prefersMarkdown(req: Request): boolean {
  const acceptHeader = req.get('accept');
  if (!acceptHeader) return false;

  const entries = parseAcceptHeader(acceptHeader);
  const markdownQ = bestQ(entries, ['text/markdown']);
  if (markdownQ <= 0) return false;

  const htmlQ = bestQ(entries, ['text/html', 'application/xhtml+xml']);
  return markdownQ >= htmlQ;
}

export function sendMarkdown(res: Response, markdown: string): void {
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.send(markdown);
}

export function escapeMarkdown(value: string): string {
  return value.replace(/[\\`*_{}[\]()#+\-.!|>]/g, '\\$&');
}

export function markdownLink(label: string, url: string): string {
  return `[${escapeMarkdown(label)}](${url})`;
}
