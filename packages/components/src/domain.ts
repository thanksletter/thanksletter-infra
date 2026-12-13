const WILDCARD_PREFIX = "*.";

export function normalizeDomain(domain: string): string {
  return domain.toLowerCase();
}

export function baseDomain(domain: string): string {
  return domain.startsWith(WILDCARD_PREFIX) ? domain.slice(WILDCARD_PREFIX.length) : domain;
}

export function belongsToZone(domain: string, zoneName: string): boolean {
  const base = baseDomain(domain);
  return base === zoneName || base.endsWith(`.${zoneName}`);
}
