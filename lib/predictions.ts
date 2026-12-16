import { createHash } from 'node:crypto';

export const classCapacity = 70;
export const distributionBins = 10;
export const studentDomain = 'vitstudent.ac.in';

export function isStudentEmail(email: unknown) {
  return typeof email === 'string' && email.trim().toLowerCase().endsWith(`@${studentDomain}`);
}

export function classIdOf(value: unknown) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toUpperCase();
  return /^(?=[A-Z0-9_-]*\d)[A-Z0-9_-]{4,24}$/.test(trimmed) ? trimmed : null;
}

const number = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
const round = (value: number) => Math.round(value * 100) / 100;

export type Submission = { classId: string; basis: string; score: number; mode: string };
export type Checked = { ok: true; entry: Submission } | { ok: false; classId: string | null; problem: string };

// Rebuilds a class total from its posted assessments and refuses marks that don't add up.
// The browser sends each assessment's score, maximum mark and weightage; only the resulting total is stored.
export function checkSubmission(value: unknown): Checked {
  if (typeof value !== 'object' || value === null) return { ok: false, classId: null, problem: 'Invalid submission.' };
  const { classId, mode, total, assessments } = value as Record<string, unknown>;
  const id = classIdOf(classId);
  const reject = (problem: string): Checked => ({ ok: false, classId: id, problem });
  if (!id) return reject('Invalid class number.');
  if (mode !== 'relative' && mode !== 'unknown') return reject('Invalid submission.');
  if (!Array.isArray(assessments) || !assessments.length || assessments.length > 30) {
    return reject('Paste the assessment breakdown (score, maximum mark and weightage) to compare this class.');
  }

  const titles = new Set<string>();
  const components: string[] = [];
  let weights = 0;
  let weighted = 0;
  let anyMarks = false;
  for (const item of assessments) {
    if (typeof item !== 'object' || item === null) return reject('Invalid assessment.');
    const { title, max, weight, score, absent, weightedMark } = item as Record<string, unknown>;
    const name = typeof title === 'string' ? title.toLowerCase().replace(/\s+/g, ' ').trim() : '';
    const maximum = number(max);
    const share = number(weight);
    if (!name || name.length > 80 || maximum === null || share === null) return reject('Invalid assessment.');
    if (titles.has(name)) return reject(`“${title}” is listed twice.`);
    titles.add(name);
    if (maximum <= 0 || maximum > 500) return reject(`“${title}” has an impossible maximum mark.`);
    if (share <= 0 || share > 100) return reject(`“${title}” has an impossible weightage.`);
    const scored = absent === true ? 0 : number(score);
    if (scored === null) return reject(`“${title}” has no score.`);
    if (scored < 0 || scored > maximum) return reject(`“${title}” scores ${scored} out of a maximum of ${maximum}.`);
    const contribution = scored / maximum * share;
    // VTOP prints a weighted mark next to every score. If it doesn't match, the score was edited.
    const printed = number(weightedMark);
    if (weightedMark !== undefined && weightedMark !== null && (printed === null || Math.abs(printed - contribution) > 0.5)) {
      return reject(`“${title}” doesn’t add up: ${scored} / ${maximum} at ${share}% weightage isn’t a weighted mark of ${weightedMark}.`);
    }
    if (scored > 0) anyMarks = true;
    weights += share;
    weighted += contribution;
    components.push(JSON.stringify([name, share, maximum]));
  }

  if (weights > 100.01) return reject(`The weightages add up to ${round(weights)}%, which is more than 100%.`);
  if (!anyMarks) return reject('Every assessment scores zero, so this total wasn’t counted.');
  const reported = number(total);
  if (total !== undefined && total !== null) {
    if (reported === null || reported < 0 || reported > 100) return reject('The reported total isn’t a mark out of 100.');
    if (Math.abs(reported - weighted) > 1) {
      return reject(`The reported total of ${reported} doesn’t match the ${round(weighted)} the assessments add up to.`);
    }
  }

  const final = Math.abs(weights - 100) < 0.01;
  const basis = final ? 'final' : createHash('sha256').update(components.sort().join('\n')).digest('hex');
  const score = round(Math.min(100, weighted / weights * 100));
  return { ok: true, entry: { classId: id, basis, score, mode } };
}

export function normalizedScore(own: { basis: string; score: number }) {
  return own.basis === 'final' ? Math.ceil(own.score) : own.score;
}

export function binOf(score: number) {
  return Math.min(distributionBins - 1, Math.max(0, Math.floor(score / (100 / distributionBins))));
}

export type Cutoffs = { S: number; A: number; B: number; C: number; D: number; E: number };
export type GradeCounts = { S: number; A: number; B: number; C: number; D: number; E: number; F: number };

export function cutoffsOf(mean: number, spread: number, final: boolean): Cutoffs {
  return {
    S: Math.max(90, Math.round(mean + 1.5 * spread)),
    A: Math.round(mean + 0.5 * spread),
    B: Math.round(mean - 0.5 * spread),
    C: Math.round(mean - 1.0 * spread),
    D: Math.round(mean - 1.5 * spread),
    E: final ? Math.min(50, Math.round(mean - 2.0 * spread)) : Math.round(mean - 2.0 * spread),
  };
}

export function gradeOf(score: number, cutoffs: Cutoffs): keyof GradeCounts {
  if (score >= cutoffs.S) return 'S';
  if (score >= cutoffs.A) return 'A';
  if (score >= cutoffs.B) return 'B';
  if (score >= cutoffs.C) return 'C';
  if (score >= cutoffs.D) return 'D';
  if (score >= cutoffs.E) return 'E';
  return 'F';
}

export function summarize(
  own: { basis: string; score: number; mode: string },
  size: number,
  count: number,
  ahead: number,
  mean: number | null,
  spread: number | null,
  distribution: number[],
  gradeCounts: GradeCounts | null = null,
) {
  const final = own.basis === 'final';
  const score = normalizedScore(own);
  let grade: keyof GradeCounts | null = null;
  let cutoffs: Cutoffs | null = null;
  if (own.mode === 'relative' && count >= 2 && mean !== null && spread !== null && spread > 0) {
    cutoffs = cutoffsOf(mean, spread, final);
    grade = gradeOf(score, cutoffs);
  }
  return {
    submitted: size,
    matching: count,
    rank: ahead + 1,
    mean: mean === null ? null : round(mean),
    sd: spread === null ? null : round(spread),
    ownScore: score,
    grade,
    cutoffs,
    gradeCounts: grade ? gradeCounts : null,
    final,
    capacity: classCapacity,
    distribution,
    ownBin: binOf(score),
  };
}
