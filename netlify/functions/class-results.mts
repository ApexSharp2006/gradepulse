import { createHash } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { getUser } from '@netlify/identity';
import { openDatabase } from '../../db/index.ts';
import { contributions } from '../../db/schema.ts';
import {
  checkSubmission, classCapacity, classIdOf, cutoffsOf, distributionBins, normalizedScore, summarize,
  type GradeCounts, type Submission,
} from '../../lib/predictions.ts';

type Database = ReturnType<typeof openDatabase>;
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

const counted = eq(contributions.verified, true);
const isVITEmail = (email?: string) =>
  typeof email === 'string' && /^[^@\s]+@vitstudent\.ac\.in$/i.test(email.trim());

function findContribution(database: Database | Transaction, classId: string, member: string) {
  return database.select({ basis: contributions.basis, mode: contributions.mode, score: contributions.score })
    .from(contributions)
    .where(and(eq(contributions.classId, classId), eq(contributions.browser, member), counted));
}

async function readSummary(database: Database | Transaction, classId: string, own: { basis: string; score: number; mode: string }) {
  const normalized = sql`CASE WHEN ${contributions.basis} = 'final' THEN ceil(${contributions.score}) ELSE ${contributions.score} END`;
  const match = sql`WHERE ${contributions.basis} = ${own.basis}`;
  const ownScore = normalizedScore(own);
  const inClass = and(eq(contributions.classId, classId), counted);
  const [stats] = await database.select({
    total: sql<number>`count(*)::int`,
    matching: sql<number>`(count(*) FILTER (${match}))::int`,
    ahead: sql<number>`(count(*) FILTER (${match} AND ${normalized} > ${ownScore}::double precision))::int`,
    mean: sql<number | null>`avg(${normalized}) FILTER (${match})`,
    spread: sql<number | null>`stddev_pop(${normalized}) FILTER (${match})`,
  }).from(contributions).where(inClass);
  const binned = database.select({
    bin: sql<number>`least(${distributionBins - 1}, floor(${normalized} / ${100 / distributionBins}))::int`.as('bin'),
  }).from(contributions).where(and(inClass, eq(contributions.basis, own.basis))).as('binned');
  const rows = await database.select({
    bin: binned.bin,
    count: sql<number>`count(*)::int`,
  }).from(binned).groupBy(binned.bin);
  const distribution = Array.from({ length: distributionBins }, () => 0);
  for (const row of rows) distribution[row.bin] = row.count;
  let gradeCounts: GradeCounts | null = null;
  if (own.mode === 'relative' && stats.matching >= 2 && stats.mean !== null && stats.spread !== null && stats.spread > 0) {
    const cutoffs = cutoffsOf(stats.mean, stats.spread, own.basis === 'final');
    const [counts] = await database.select({
      S: sql<number>`(count(*) FILTER (WHERE ${normalized} >= ${cutoffs.S}))::int`,
      A: sql<number>`(count(*) FILTER (WHERE ${normalized} >= ${cutoffs.A} AND ${normalized} < ${cutoffs.S}))::int`,
      B: sql<number>`(count(*) FILTER (WHERE ${normalized} >= ${cutoffs.B} AND ${normalized} < ${cutoffs.A}))::int`,
      C: sql<number>`(count(*) FILTER (WHERE ${normalized} >= ${cutoffs.C} AND ${normalized} < ${cutoffs.B}))::int`,
      D: sql<number>`(count(*) FILTER (WHERE ${normalized} >= ${cutoffs.D} AND ${normalized} < ${cutoffs.C}))::int`,
      E: sql<number>`(count(*) FILTER (WHERE ${normalized} >= ${cutoffs.E} AND ${normalized} < ${cutoffs.D}))::int`,
      F: sql<number>`(count(*) FILTER (WHERE ${normalized} < ${cutoffs.E}))::int`,
    }).from(contributions).where(and(inClass, eq(contributions.basis, own.basis)));
    if (counts) gradeCounts = counts;
  }
  return summarize(own, stats.total, stats.matching, stats.ahead, stats.mean, stats.spread, distribution, gradeCounts);
}

function reply(data: unknown, status = 200) {
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  return Response.json(data, { status, headers });
}

export default async function handler(request: Request) {
  const url = new URL(request.url);
  const origin = request.headers.get('Origin');
  if (origin && origin !== url.origin) return reply({ error: 'Invalid origin.' }, 403);
  if (request.method !== 'GET' && request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);

  const user = await getUser().catch(() => null);
  if (!user) return reply({ error: 'Sign in with your VIT Google account to compare marks.' }, 401);
  const provider = user.provider ?? user.appMetadata?.provider ?? user.app_metadata?.provider;
  if (provider !== 'google' || !isVITEmail(user.email)) {
    return reply({ error: 'Use a Google account ending in @vitstudent.ac.in.' }, 403);
  }
  const member = createHash('sha256').update(user.id).digest('hex');

  if (request.method === 'GET') {
    const classId = classIdOf(url.searchParams.get('classId'));
    if (!classId) return reply({ error: 'Submit your marks for this class first.' }, 404);
    try {
      const database = openDatabase();
      const [own] = await findContribution(database, classId, member);
      return own ? reply(await readSummary(database, classId, own)) : reply({ error: 'Submit your marks for this class first.' }, 404);
    } catch (error) {
      console.error('[class-results GET]', error);
      return reply({ error: 'Class stats aren’t available right now.' }, 503);
    }
  }

  if (!origin) return reply({ error: 'Invalid origin.' }, 403);
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('Content-Type') ?? '')) {
    return reply({ error: 'Use a JSON submission.' }, 415);
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 100000) return reply({ error: 'Paste fewer classes at a time.' }, 413);
    body = JSON.parse(raw);
  } catch {
    return reply({ error: 'Invalid submission.' }, 400);
  }

  if (!Array.isArray(body) || !body.length || body.length > 32) return reply({ error: 'Submit 1 to 32 classes at a time.' }, 400);
  const checked = body.map(checkSubmission);
  const ids = checked.map((result) => (result.ok ? result.entry.classId : result.classId));
  if (ids.some((id) => !id) || new Set(ids).size !== ids.length) {
    return reply({ error: 'Invalid or duplicate class in this submission.' }, 400);
  }

  const summaries: Record<string, ReturnType<typeof summarize> | { full: true } | { rejected: string }> = {};
  const accepted: Submission[] = [];
  for (const result of checked) {
    if (result.ok) accepted.push(result.entry);
    else summaries[result.classId!] = { rejected: result.problem };
  }

  try {
    const database = openDatabase();
    await database.transaction(async (transaction) => {
      for (const entry of accepted.sort((first, second) => first.classId.localeCompare(second.classId))) {
        await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${entry.classId}, 0))`);
        const [own] = await findContribution(transaction, entry.classId, member);
        if (!own) {
          const [{ size }] = await transaction.select({ size: sql<number>`count(*)::int` }).from(contributions)
            .where(and(eq(contributions.classId, entry.classId), counted));
          if (size >= classCapacity) {
            summaries[entry.classId] = { full: true };
            continue;
          }
        }
        const { basis, mode, score } = entry;
        await transaction.insert(contributions).values({ ...entry, browser: member, verified: true }).onConflictDoUpdate({
          target: [contributions.classId, contributions.browser],
          set: { basis, mode, score, verified: true },
        });
        summaries[entry.classId] = await readSummary(transaction, entry.classId, entry);
      }
    });
    return reply(summaries);
  } catch (error) {
    console.error('[class-results POST]', error);
    return reply({ error: 'Class stats aren’t available right now. Your own marks are still shown.' }, 503);
  }
}

export const config = { path: '/api/class-results' };
