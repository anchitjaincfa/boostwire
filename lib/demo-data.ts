import { z } from "zod";

/**
 * Synthetic, illustrative data only. Every brand, creator handle, and
 * figure below is fictional and exists to demonstrate how Boostwire's
 * screens and copy read with real-shaped data in them. None of it
 * describes an actual company, person, or account.
 */

export const evidenceGradeSchema = z.enum([
  "unknown",
  "creator_declared",
  "buyer_observed",
  "corroborated",
  "conflicting",
  "stale",
]);
export type EvidenceGrade = z.infer<typeof evidenceGradeSchema>;

export const rankedPostSchema = z.object({
  id: z.string(),
  creatorHandle: z.string(),
  postCaption: z.string(),
  postedAt: z.string(),
  organicViews: z.number(),
  rankScore: z.number().min(0).max(100),
  rightsAsk: z.string(),
  grade: evidenceGradeSchema,
  observer: z.string().optional(),
  observedAt: z.string().optional(),
});
export type RankedPost = z.infer<typeof rankedPostSchema>;

export const DEMO_BRAND = "Fernbank Outdoor";

export const DEMO_RANKED_POSTS: RankedPost[] = [
  {
    id: "post_3141",
    creatorHandle: "@lowridgehikes",
    postCaption: "Fernbank's new packable shell held up through a full washout at Lowridge.",
    postedAt: "2026-07-19",
    organicViews: 412000,
    rankScore: 92,
    rightsAsk: "$650 / 30 days",
    grade: "corroborated",
    observer: "buyer + creator",
    observedAt: "2026-08-30",
  },
  {
    id: "post_3142",
    creatorHandle: "@twopackminimal",
    postCaption: "Packed a Fernbank duffel for a five day traverse, no complaints yet.",
    postedAt: "2026-08-02",
    organicViews: 188000,
    rankScore: 77,
    rightsAsk: "$400 / 30 days",
    grade: "creator_declared",
    observer: "creator",
    observedAt: "2026-08-25",
  },
  {
    id: "post_3144",
    creatorHandle: "@marasummits",
    postCaption: "Comparison video: Fernbank shell vs. two competitors in sideways rain.",
    postedAt: "2026-08-11",
    organicViews: 96000,
    rankScore: 68,
    rightsAsk: "$275 / 30 days",
    grade: "conflicting",
    observer: "buyer + creator",
    observedAt: "2026-09-01",
  },
  {
    id: "post_3150",
    creatorHandle: "@fieldnotesbyjune",
    postCaption: "Unsponsored gear list mention, Fernbank socks at the 0:42 mark.",
    postedAt: "2026-06-28",
    organicViews: 54000,
    rankScore: 41,
    rightsAsk: "$150 / 30 days",
    grade: "stale",
    observer: "buyer",
    observedAt: "2026-07-30",
  },
  {
    id: "post_3151",
    creatorHandle: "@ridgeandreel",
    postCaption: "Trail run in the Fernbank windbreaker, no product tag.",
    postedAt: "2026-08-30",
    organicViews: 21000,
    rankScore: 34,
    rightsAsk: "not yet contacted",
    grade: "unknown",
  },
];

export const DEMO_CLOCK_EXAMPLE = {
  brand: "Fernbank Outdoor",
  creator: "@lowridgehikes",
  licenceWindow: { start: "2026-08-01", end: "2026-08-31" },
  authorizationWindow: { start: "2026-08-01", end: "2026-08-31", status: "granted" as const },
  flightWindow: { start: "2026-08-04", end: "2026-09-03" },
};

export const DEMO_TESTIMONIAL_BRAND = "Locum Coffee Co.";
export const DEMO_TESTIMONIAL_CREATOR = "@ceramicsbyverna";
