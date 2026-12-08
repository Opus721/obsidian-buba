//                                                                                                           
// currency writes it — before the number («$15», «£9,99», «฿200») or after it («1 500 ₽», «20 zł»). No `obsidian`.

export interface Currency {
  /** ISO 4217 code: shown beside the name in the format list. */
  code: string;
  sign: string;
  /** The sign before the number; a letter sign gets a space (`CHF 10`), a symbol none (`$10`). */
  before: boolean;
}

/** In the order of the format list: the most used first, then by region. */
export const CURRENCIES = {
  rub: { code: 'RUB', sign: '₽', before: false },
  usd: { code: 'USD', sign: '$', before: true },
  eur: { code: 'EUR', sign: '€', before: true },
  gbp: { code: 'GBP', sign: '£', before: true },
  cny: { code: 'CNY', sign: 'CN¥', before: true },
  jpy: { code: 'JPY', sign: '¥', before: true },
  krw: { code: 'KRW', sign: '₩', before: true },
  inr: { code: 'INR', sign: '₹', before: true },
  thb: { code: 'THB', sign: '฿', before: true },
  idr: { code: 'IDR', sign: 'Rp', before: true },
  vnd: { code: 'VND', sign: '₫', before: false },
  sgd: { code: 'SGD', sign: 'S$', before: true },
  hkd: { code: 'HKD', sign: 'HK$', before: true },
  aed: { code: 'AED', sign: 'AED', before: true },
  try: { code: 'TRY', sign: '₺', before: true },
  ils: { code: 'ILS', sign: '₪', before: true },
  uah: { code: 'UAH', sign: '₴', before: false },
  kzt: { code: 'KZT', sign: '₸', before: false },
  byn: { code: 'BYN', sign: 'Br', before: false },
  gel: { code: 'GEL', sign: '₾', before: false },
  amd: { code: 'AMD', sign: '֏', before: false },
  pln: { code: 'PLN', sign: 'zł', before: false },
  czk: { code: 'CZK', sign: 'Kč', before: false },
  chf: { code: 'CHF', sign: 'CHF', before: true },
  sek: { code: 'SEK', sign: 'kr', before: false },
  nok: { code: 'NOK', sign: 'kr', before: false },
  dkk: { code: 'DKK', sign: 'kr', before: false },
  cad: { code: 'CAD', sign: 'CA$', before: true },
  aud: { code: 'AUD', sign: 'A$', before: true },
  brl: { code: 'BRL', sign: 'R$', before: true },
  mxn: { code: 'MXN', sign: 'MX$', before: true },
} as const satisfies Record<string, Currency>;

export type CurrencyId = keyof typeof CURRENCIES;
export const CURRENCY_IDS = Object.keys(CURRENCIES) as CurrencyId[];

export function isCurrency(format: string): format is CurrencyId {
  return Object.hasOwn(CURRENCIES, format);
}

/** `sign` with `amount` where the currency writes it: a sign before a number takes the minus before itself. */
export function withCurrency(id: CurrencyId, amount: string, negative: boolean): string {
  const c: Currency = CURRENCIES[id];
  if (!c.before) return `${negative ? '-' : ''}${amount} ${c.sign}`;
  const gap = /\p{L}$/u.test(c.sign) ? ' ' : '';
  return `${negative ? '-' : ''}${c.sign}${gap}${amount}`;
}

/** Most digits after the point a field may show (`FieldSchema.decimals`). */
export const DECIMALS_MAX = 8;

/** Every currency sign, the longest first: `CA$` is dropped whole before `$` could leave `CA`. */
const SIGNS = [...new Set(Object.values(CURRENCIES).map((c: Currency) => c.sign))].sort(
  (a, b) => b.length - a.length,
);

/** `text` without currency signs, as a typed sum reads: «CHF 10», «20 zł», «R$ 5» are numbers. */
export function withoutCurrency(text: string): string {
  let out = text;
  for (const sign of SIGNS) out = out.split(sign).join('');
  return out;
}
