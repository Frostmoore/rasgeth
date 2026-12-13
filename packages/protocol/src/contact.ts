// Who a God contact is and who it comes from: a leaf module, so the notices, the pushes and God's
// advice can all name them without importing one another in a circle.
import { z } from "zod";

/**
 * What a contact is (p3.17.0): `work` advice, a day's `summary`, a `personal` word born of the
 * memory (P.8), or a `reminder` the person asked for. The model's own choice is only work or
 * personal; the server decides the others.
 */
export const ContactKind = z.enum(["work", "summary", "personal", "reminder"]);
export type ContactKind = z.infer<typeof ContactKind>;

/**
 * Who a contact comes from (decision of 13 December): work and the day's summary come from God,
 * the words that are not about work (`personal`) come from Satellite, the Chat's moon mascot.
 * Absent means God (older contacts, older servers).
 */
export const ContactFrom = z.enum(["god", "satellite"]);
export type ContactFrom = z.infer<typeof ContactFrom>;
