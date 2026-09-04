/**
 * Coherent, entirely fictional personas.
 *
 * HARD LEGAL REQUIREMENT: every creator, brand, product, agency, and caption here is invented.
 * Never a real TikTok handle, a real brand, a real person, or text copied from a real post.
 * A persona is a bundle of mutually consistent facts (name -> handle -> locale -> timezone ->
 * category -> bio -> email), never independently-Faker'd fields glued together.
 */
import { createHash } from 'node:crypto';
import type { RNG } from './rng';
import { chance, forkRng, int, pick, pickWeighted, uniform, uuidFrom } from './rng';

export type CreatorCategory =
  | 'fitness'
  | 'beauty'
  | 'food'
  | 'tech'
  | 'parenting'
  | 'finance'
  | 'gaming'
  | 'home'
  | 'fashion'
  | 'pets';

export interface LocaleProfile {
  locale: string;
  timezone: string;
  /** First/last name pools consistent with this locale, including some Unicode names. */
  firstNames: string[];
  lastNames: string[];
}

/**
 * Locale pools. Names are invented combinations, not drawn from real public figures. Includes
 * Unicode names (accents, non-Latin scripts) deliberately — the product must render and sort
 * these correctly.
 */
const LOCALE_PROFILES: LocaleProfile[] = [
  {
    locale: 'en-US',
    timezone: 'America/Los_Angeles',
    firstNames: ['Jordan', 'Casey', 'Brianna', 'Marcus', 'Ashley', 'Dana', 'Kellan', 'Renata', 'Trevor', 'Simone'],
    lastNames: ['Hollis', 'Vance', 'Okafor', 'Bramwell', 'Trujillo', 'Wexler', 'Dunmore', 'Castellano', 'Riggs'],
  },
  {
    locale: 'en-US',
    timezone: 'America/New_York',
    firstNames: ['Priya', 'Devon', 'Talia', 'Malik', 'Genevieve', 'Wyatt', 'Nadia', 'Colton', 'Imani'],
    lastNames: ['Shenoy', 'Marchetti', 'Osei', 'Beaumont', 'Kowalczyk', 'Delacroix', 'Whitfield'],
  },
  {
    locale: 'en-US',
    timezone: 'America/Chicago',
    firstNames: ['Anders', 'Lacey', 'Foster', 'Whitney', 'Rowan', 'Delphine', 'Grady'],
    lastNames: ['Solberg', 'McAllister', 'Prentice', 'Yarborough', 'Castile'],
  },
  {
    locale: 'es-MX',
    timezone: 'America/Mexico_City',
    firstNames: ['Ximena', 'Rodrigo', 'Itzel', 'Emiliano', 'Fernanda', 'Santiago'],
    lastNames: ['Villaseñor', 'Corcuera', 'Peña', 'Aldrete', 'Marroquín'],
  },
  {
    locale: 'pt-BR',
    timezone: 'America/Sao_Paulo',
    firstNames: ['Beatriz', 'Thiago', 'Luiza', 'Rafael', 'Camila', 'Nicolás'],
    lastNames: ['Andrade', 'Bittencourt', 'Nogueira', 'Xavier', 'Amaral'],
  },
  {
    locale: 'ko-KR',
    timezone: 'Asia/Seoul',
    firstNames: ['지아', '민준', '서연', '하은', '도윤'],
    lastNames: ['김', '이', '박', '정', '오'],
  },
  {
    locale: 'vi-VN',
    timezone: 'Asia/Ho_Chi_Minh',
    firstNames: ['Nguyễn Minh', 'Trần Bảo', 'Lê Anh', 'Phạm Thùy'],
    lastNames: ['Nguyễn', 'Trần', 'Lê', 'Phạm'],
  },
  {
    locale: 'fr-FR',
    timezone: 'Europe/Paris',
    firstNames: ['Zoë', 'Amélie', 'Théo', 'Noé', 'Élodie'],
    lastNames: ['Lefèvre', 'Bélanger', 'Rousseau', 'Girard'],
  },
  {
    locale: 'tr-TR',
    timezone: 'Europe/Istanbul',
    firstNames: ['İpek', 'Kerem', 'Elif', 'Barış'],
    lastNames: ['Yıldız', 'Aydın', 'Şahin', 'Karaca'],
  },
];

const CATEGORY_WEIGHTS: readonly (readonly [CreatorCategory, number])[] = [
  ['fitness', 3],
  ['beauty', 3],
  ['food', 2.5],
  ['tech', 2],
  ['parenting', 1.5],
  ['finance', 1],
  ['gaming', 1.5],
  ['home', 2],
  ['fashion', 2.5],
  ['pets', 1.5],
];

const CATEGORY_BIO_TEMPLATES: Record<CreatorCategory, string[]> = {
  fitness: [
    'Strength coach breaking down form cues one rep at a time. Not medical advice.',
    'Marathon-adjacent chaos. PRs, plyo drills, and the occasional DNF story.',
  ],
  beauty: [
    'Skincare layering nerd. Patch-test everything. Reviews are mine, samples are gifted.',
    'Five-minute makeup for people who are already running late.',
  ],
  food: [
    'Weeknight dinners for people who hate doing dishes. Recipes in bio link.',
    'Pop-up baker documenting the mess before the plating.',
  ],
  tech: [
    'Breaking down gadgets so you don’t have to read the whole spec sheet.',
    'Home lab tinkerer. Opinions on routers are unreasonably strong.',
  ],
  parenting: [
    'Toddler logistics, documented for the group chat and apparently the internet too.',
    'Three kids, one working car seat latch. Send help and snack ideas.',
  ],
  finance: [
    'Budgeting explainers for the paycheck-to-paycheck majority. Not a financial advisor.',
    'Spreadsheet enthusiast making net worth talk less awkward.',
  ],
  gaming: [
    'Co-op speedrunner. Streams end when the dog needs a walk.',
    'Patch note breakdowns for people who read the changelog first.',
  ],
  home: [
    'Renter-friendly upgrades that come off the wall in one piece.',
    'Small-space storage solves, tested in an apartment that is genuinely tiny.',
  ],
  fashion: [
    'Thrifted-to-tailored fits on a real-person budget.',
    'Capsule wardrobe evangelist, slowly losing that argument to a closet full of color.',
  ],
  pets: [
    'One very opinionated rescue dog and the training log that keeps us both honest.',
    'Cat behavior notes from someone who used to think cats didn’t need training.',
  ],
};

const HANDLE_STYLES: ((first: string, last: string, rng: RNG) => string)[] = [
  (f, l) => `${romanize(f)}.${romanize(l)}`,
  (f, l) => `the.${romanize(f)}.${romanize(l)}`,
  (f, l, rng) => `${romanize(f)}${int(rng, 2, 88)}`,
  (f, l, rng) => `${romanize(l)}.does.${['stuff', 'things', 'it', 'life'][int(rng, 0, 3)]}`,
  (f, l) => `real${romanize(f)}${romanize(l)[0] ?? ''}`,
];

/** Strips to a-z0-9 after decomposing accents — empty for a script with no Latin decomposition
 * (e.g. Hangul). Never call this directly for a handle/email local part; use `romanize()`. */
function slug(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

/**
 * `slug()` made TOTAL: a script with no Latin decomposition (Hangul creator names, for example —
 * ko-KR is in LOCALE_PROFILES below) strips to an empty string, which previously produced handles
 * like a bare `.` and emails like `@creatormail.example` with no local part at all. Falls back to
 * a short, deterministic (no RNG — draw order elsewhere must not shift), content-derived token so
 * every name romanizes to something non-empty.
 */
function romanize(s: string): string {
  const base = slug(s);
  if (base) return base;
  return `x${createHash('sha256').update(s, 'utf8').digest('hex').slice(0, 7)}`;
}

export interface CreatorPersona {
  id: string;
  handle: string;
  /** Handle history: [{handle, changedAt}] oldest first. Empty except for the handle-change fixture. */
  handleHistory: { handle: string; changedAtOffsetDays: number }[];
  displayName: string;
  followers: number;
  baselineEr: number;
  locale: string;
  timezone: string;
  category: CreatorCategory;
  bio: string;
  email: string;
  isMinor: boolean;
  /** Marks the small set of hand-placed disambiguation fixtures (near-duplicates, transfers). */
  fixtureNote?: string;
}

export interface BrandProduct {
  name: string;
  sku: string;
}

export interface BrandPersona {
  id: string;
  name: string;
  legalEntity: string;
  category: string;
  products: BrandProduct[];
  agencyOfRecord: string | null;
  subsidiaryOf?: string; // brand id, if this brand is a subsidiary line of another seeded brand
}

export interface DestinationPersona {
  id: string;
  brandId: string;
  legalEntity: string;
  businessCenterId: string;
  adAccountIds: string[];
  countries: string[];
  agencyOfRecord: string | null;
}

/** Generate one internally-consistent creator persona from a locale profile. */
function makeCreator(rng: RNG, seq: number): CreatorPersona {
  const profile = pick(rng, LOCALE_PROFILES);
  const first = pick(rng, profile.firstNames);
  const last = pick(rng, profile.lastNames);
  const displayName = `${first} ${last}`;
  const handle = pick(rng, HANDLE_STYLES)(first, last, rng);
  const category = pickWeighted(rng, CATEGORY_WEIGHTS);
  const bio = pick(rng, CATEGORY_BIO_TEMPLATES[category]);
  // Followers: right-skewed. Most creators are mid-tier; a handful are much bigger.
  const followers = Math.round(Math.exp(uniform(rng, 8.5, 13.2))); // ~5k .. ~540k, long tail
  // Baseline engagement rate anti-correlates loosely with follower count (bigger accounts, lower %).
  const sizeFactor = Math.min(1, Math.max(0, 1 - Math.log10(followers) / 9));
  const baselineEr = Number(clampEr(uniform(rng, 0.015, 0.07) * (0.6 + sizeFactor)).toFixed(4));
  const emailHandle = romanize(`${first}.${last}`);
  const email = `${emailHandle}@${pick(rng, ['creatormail.example', 'inbox.example', 'studiomail.example'])}`;
  const isMinor = chance(rng, 0.03); // rare, deliberate — drives the co-rights finding
  return {
    id: '', // assigned by the caller from a dedicated id stream
    handle,
    handleHistory: [],
    displayName,
    followers,
    baselineEr,
    locale: profile.locale,
    timezone: profile.timezone,
    category,
    bio,
    email,
    isMinor,
  };
}

function clampEr(v: number): number {
  return Math.min(0.12, Math.max(0.004, v));
}

/**
 * Build the creator pool: `count` generated personas plus a small set of hand-placed
 * disambiguation fixtures (near-duplicates, a handle change, a shared management email, a
 * transferred account). The fixtures are documented individually in SCENARIO_MANIFEST.
 */
export function buildCreators(rootSeed: number, count: number): CreatorPersona[] {
  const rng = forkRng(rootSeed, 'personas:creators');
  const idRng = forkRng(rootSeed, 'personas:creators:ids');
  const out: CreatorPersona[] = [];
  // `creator` has `unique (tenant_id, handle)`. Random handle styles over a finite name pool WILL
  // collide, and "near-duplicate identities" in the corpus spec means visually confusable, not
  // literally identical. Disambiguate deterministically, without consuming RNG, so the corpus stays
  // byte-identical for a given seed.
  const takenHandles = new Set<string>();
  const uniqueHandle = (base: string): string => {
    if (!takenHandles.has(base)) { takenHandles.add(base); return base; }
    for (let n = 2; n < 1000; n++) {
      const candidate = `${base}${n}`;
      if (!takenHandles.has(candidate)) { takenHandles.add(candidate); return candidate; }
    }
    throw new Error(`could not disambiguate creator handle "${base}"`);
  };

  for (let i = 0; i < count; i++) {
    const c = makeCreator(rng, i);
    c.id = uuidFrom(idRng);
    c.handle = uniqueHandle(c.handle);
    out.push(c);
  }

  // --- Fixture: near-duplicate identities (same handle-ish, different people) -----------------
  const dup1 = makeCreator(forkRng(rootSeed, 'fixture:neardup:a'), 0);
  dup1.id = uuidFrom(forkRng(rootSeed, 'fixture:neardup:a:id'));
  dup1.displayName = 'Mina Osei';
  dup1.handle = uniqueHandle('mina.osei');
  dup1.category = 'beauty';
  dup1.bio = CATEGORY_BIO_TEMPLATES.beauty[0];
  dup1.email = 'mina.osei@creatormail.example';
  dup1.fixtureNote = 'near-duplicate pair, part A: distinct person, deliberately similar handle to Mina.Osei99';

  const dup2 = makeCreator(forkRng(rootSeed, 'fixture:neardup:b'), 0);
  dup2.id = uuidFrom(forkRng(rootSeed, 'fixture:neardup:b:id'));
  dup2.displayName = 'Mina Osei';
  dup2.handle = uniqueHandle('mina.osei99');
  dup2.category = 'fitness';
  dup2.bio = CATEGORY_BIO_TEMPLATES.fitness[0];
  dup2.email = 'contact.minaosei@studiomail.example';
  dup2.fixtureNote = 'near-duplicate pair, part B: distinct person, same display name as mina.osei';

  // --- Fixture: handle change (same person, historic handle recorded) ------------------------
  const changed = makeCreator(forkRng(rootSeed, 'fixture:handlechange'), 0);
  changed.id = uuidFrom(forkRng(rootSeed, 'fixture:handlechange:id'));
  changed.displayName = 'Foster Prentice';
  changed.handle = uniqueHandle('foster.builds');
  changed.handleHistory = [{ handle: 'fosterprentice', changedAtOffsetDays: -140 }];
  changed.fixtureNote = 'rebranded handle mid-relationship: fosterprentice -> foster.builds, same person/account';

  // --- Fixture: shared management email across two managed creators ---------------------------
  const managed1 = makeCreator(forkRng(rootSeed, 'fixture:managed:a'), 0);
  managed1.id = uuidFrom(forkRng(rootSeed, 'fixture:managed:a:id'));
  managed1.displayName = 'Renata Wexler';
  managed1.handle = 'renata.lifts';
  managed1.category = 'fitness';
  managed1.email = 'roster@northshoretalent.example';
  managed1.fixtureNote = 'managed by North Shore Talent — shares the agency inbox with renata2 below';

  const managed2 = makeCreator(forkRng(rootSeed, 'fixture:managed:b'), 0);
  managed2.id = uuidFrom(forkRng(rootSeed, 'fixture:managed:b:id'));
  managed2.displayName = 'Kellan Dunmore';
  managed2.handle = 'kellandoes.gear';
  managed2.category = 'tech';
  managed2.email = 'roster@northshoretalent.example';
  managed2.fixtureNote = 'managed by North Shore Talent — shares the agency inbox with renata1 above';

  // --- Fixture: transferred account (brand handle sold/reassigned, category flips) ------------
  const transferred = makeCreator(forkRng(rootSeed, 'fixture:transferred'), 0);
  transferred.id = uuidFrom(forkRng(rootSeed, 'fixture:transferred:id'));
  transferred.displayName = 'Studio Loft Collective';
  transferred.handle = 'loftandtable';
  transferred.category = 'home';
  transferred.bio = 'Formerly a solo food account; now run by the Studio Loft Collective team.';
  transferred.fixtureNote = 'account ownership transferred: originally a personal food account, now a brand-run home account';

  out.push(dup1, dup2, changed, managed1, managed2, transferred);
  return out;
}

const BRAND_DEFS: {
  name: string;
  legalEntity: string;
  category: string;
  products: BrandProduct[];
  agency: string | null;
}[] = [
  {
    name: 'Solene Home',
    legalEntity: 'Solene Home Goods, Inc.',
    category: 'home & living',
    products: [
      { name: 'Solene Ceramic Diffuser', sku: 'SLN-DIF-014' },
      { name: 'Solene Linen Throw', sku: 'SLN-THR-002' },
    ],
    agency: 'Northwind Media Partners',
  },
  {
    name: 'Verdant Foods',
    legalEntity: 'Verdant Foods Co.',
    category: 'food & beverage',
    products: [
      { name: 'Verdant Protein Oats', sku: 'VRD-OAT-101' },
      { name: 'Verdant Cold Brew Concentrate', sku: 'VRD-CBC-205' },
    ],
    agency: null,
  },
  {
    name: 'Ferro Fitness',
    legalEntity: 'Ferro Athletics LLC',
    category: 'fitness & wellness',
    products: [
      { name: 'Ferro Resistance Band Set', sku: 'FER-RBS-330' },
      { name: 'Ferro Recovery Roller', sku: 'FER-ROL-118' },
    ],
    agency: 'Northwind Media Partners',
  },
  {
    name: 'Cadence Devices',
    legalEntity: 'Cadence Devices Corp.',
    category: 'consumer tech',
    products: [
      { name: 'Cadence Clip Earbuds', sku: 'CAD-EAR-007' },
      { name: 'Cadence Desk Hub', sku: 'CAD-HUB-045' },
    ],
    agency: 'Meridian Growth',
  },
];

export function buildBrands(rootSeed: number, tenantId: string): BrandPersona[] {
  const idRng = forkRng(rootSeed, 'personas:brands:ids');
  return BRAND_DEFS.map((def) => ({
    id: uuidFrom(idRng),
    name: def.name,
    legalEntity: def.legalEntity,
    category: def.category,
    products: def.products,
    agencyOfRecord: def.agency,
  }));
}

const COUNTRY_POOLS: string[][] = [['US'], ['US', 'CA'], ['US', 'CA', 'MX'], ['US', 'GB']];

export function buildDestinations(rootSeed: number, brands: BrandPersona[]): DestinationPersona[] {
  const idRng = forkRng(rootSeed, 'personas:destinations:ids');
  const bcRng = forkRng(rootSeed, 'personas:destinations:bc');
  const acctRng = forkRng(rootSeed, 'personas:destinations:acct');
  const out: DestinationPersona[] = [];
  for (const brand of brands) {
    const destCount = int(forkRng(rootSeed, `personas:destinations:count:${brand.id}`), 1, 3);
    for (let i = 0; i < destCount; i++) {
      const businessCenterId = String(1_700_000_000_000 + int(bcRng, 0, 999_999_999));
      const adAccountCount = int(forkRng(rootSeed, `personas:destinations:acctcount:${brand.id}:${i}`), 1, 2);
      const adAccountIds = Array.from({ length: adAccountCount }, () =>
        String(1_800_000_000_000 + int(acctRng, 0, 999_999_999)),
      );
      out.push({
        id: uuidFrom(idRng),
        brandId: brand.id,
        legalEntity: i === 0 ? brand.legalEntity : `${brand.legalEntity} (${['EMEA', 'LatAm', 'Retail'][i - 1] ?? `Line ${i}`})`,
        businessCenterId,
        adAccountIds,
        countries: pick(bcRng, COUNTRY_POOLS),
        agencyOfRecord: brand.agencyOfRecord,
      });
    }
  }
  return out;
}
