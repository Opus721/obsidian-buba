//                                                                                                       
// «+14155550123» is «+1 (415) 555-0123». Only numbers whose plan is known are rewritten: anything else — an
// extension, a short number, a country without a plan here, letters — stays as typed. No `obsidian`.

/** Country code, digits after it, and how they are grouped: the first group in brackets, the rest by dashes. */
interface Plan {
  code: string;
  length: number;
  groups: number[];
}

const PLANS: Plan[] = [
  // Russia and Kazakhstan: +7 (916) 123-45-67.
  { code: '7', length: 10, groups: [3, 3, 2, 2] },
  // The United States and Canada: +1 (415) 555-0123.
  { code: '1', length: 10, groups: [3, 3, 4] },
  // Belarus: +375 (29) 123-45-67; Ukraine: +380 (67) 123-45-67.
  { code: '375', length: 9, groups: [2, 3, 2, 2] },
  { code: '380', length: 9, groups: [2, 3, 2, 2] },
];

function written(plan: Plan, digits: string): string {
  const parts: string[] = [];
  let at = 0;
  for (const g of plan.groups) {
    parts.push(digits.slice(at, at + g));
    at += g;
  }
  const [first, ...rest] = parts;
  return `+${plan.code} (${first}) ${rest.join('-')}`;
}

/**
 * `text` in the written form of its plan, or `text` itself (trimmed) when no plan is sure. Without a leading «+»,
 * eleven digits from 8 or 7 are a Russian number, and ten digits from 9 are one in Russian (`language` `ru`).
 */
export function formatPhone(text: string, language = 'en'): string {
  const trimmed = text.trim();
  //                                                                                                        
  if (!/^\+?[\d\s().-]+$/.test(trimmed)) return trimmed;
  const digits = trimmed.replace(/\D/g, '');
  const plus = trimmed.startsWith('+');
  if (plus) {
    for (const plan of PLANS)
      if (digits.startsWith(plan.code) && digits.length === plan.code.length + plan.length)
        return written(plan, digits.slice(plan.code.length));
    return trimmed;
  }
  const ru = PLANS[0]!;
  if (digits.length === 11 && /^[78]/.test(digits)) return written(ru, digits.slice(1));
  if (digits.length === 10 && digits.startsWith('9') && language.startsWith('ru')) return written(ru, digits);
  return trimmed;
}
