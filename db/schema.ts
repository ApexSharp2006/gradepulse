import { sql } from 'drizzle-orm';
import { boolean, check, doublePrecision, pgTable, primaryKey, text } from 'drizzle-orm/pg-core';

export const contributions = pgTable('contributions', {
  classId: text('class_id').notNull(),
  // A one-way hash of the anonymous browser identifier.
  browser: text('browser').notNull(),
  basis: text('basis').notNull(),
  score: doublePrecision('score').notNull(),
  mode: text('mode').notNull(),
  // True only for submissions whose score payload passed the server checks.
  verified: boolean('verified').notNull().default(false),
}, (table) => [
  primaryKey({ columns: [table.classId, table.browser] }),
  check('score_out_of_100', sql`${table.score} >= 0 AND ${table.score} <= 100`),
]);
