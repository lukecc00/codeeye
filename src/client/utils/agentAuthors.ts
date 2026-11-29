const REVIEW_AGENT_AUTHORS = new Set(['CRAgent', 'ReviewAgent']);
const FIX_AGENT_AUTHORS = new Set(['Agent', 'FixAgent']);

export function normalizeAgentAuthor(author: string | undefined): string {
  return author?.trim() ?? '';
}

export function isReviewAgentAuthor(author: string | undefined): boolean {
  return REVIEW_AGENT_AUTHORS.has(normalizeAgentAuthor(author));
}

export function isFixAgentAuthor(author: string | undefined): boolean {
  return FIX_AGENT_AUTHORS.has(normalizeAgentAuthor(author));
}

export function formatAgentAuthor(author: string | undefined): string {
  const normalized = normalizeAgentAuthor(author);
  if (normalized === 'User') return '用户';
  if (normalized === 'CRAgent') return 'ReviewAgent';
  return normalized || 'Agent';
}
