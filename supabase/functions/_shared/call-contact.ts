export function contactEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

// Match only within a creator account without saving a readable copy of an email.
export async function callEmailTag(creator: string, value: unknown): Promise<string | null> {
  const email = contactEmail(value);
  if (!email) return null;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(creator + '\n' + email));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}
