/** One finished piece for a job that small models do badly by themselves: a seat map, a table that sorts. */
export interface Part {
  /** Words of a request that needs it. */
  needs: RegExp;
  /** Kits that bring the same already. */
  inKits?: readonly string[];
  /** Where it was adapted from; the full notices stand in THIRD_PARTY_NOTICES.md. */
  from: string;
  code: string;
}
