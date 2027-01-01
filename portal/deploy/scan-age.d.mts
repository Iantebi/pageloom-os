export const MAX_AGE_DAYS_DEPLOYED: number;
export const MAX_AGE_HOURS_AT_BUILD: number;
export function parseClamdSignatureDate(reply: string): Date;
export function assertFreshAtBuild(date: Date, now?: Date): void;
export function dateStamp(date: Date): string;
export function ageDaysFromTags(tags: string, now?: Date): number | null;
export function checkServing(lines: string[], now?: Date): { ok: boolean; ages: (number | null)[] };
