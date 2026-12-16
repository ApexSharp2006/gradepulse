(function (root) {
  'use strict';

  const rosterError = 'This table includes more than one student. Paste only your own marks.';
  const numericMark = /^\d+(?:\.\d+)?$/;
  const vtopClassNumber = /^(?:[A-Z]{1,6}\d{6,20}|\d{6,20})$/i;
  const courseCode = /^(?=[A-Z0-9-]*[A-Z]{2,})(?=[A-Z0-9-]*\d{2,})[A-Z0-9-]{4,14}$/i;
  const isCourseCode = (value = '') => courseCode.test(value) && !vtopClassNumber.test(value);
  const unscored = /^(absent|debarred|not entered|not posted|pending|not applicable)$/i;
  const statusLabels = new Map([['absent', 'Absent'], ['debarred', 'Debarred'], ['not applicable', 'Not applicable']]);

  function mark(value) {
    return numericMark.test(value) && Number.isFinite(Number(value)) ? value : null;
  }

  function grade(value = '') {
    return /^[SABCDEFNPUW]$/i.test(value) ? value.toUpperCase() : '';
  }

  const pureOtherType = /lab\s*only|embedded\s*lab|soft\s*skills?|skill\s*practice|project|ngcr|non[\s-]*graded|internship|online\s*course|^(PF|LO|ELA|PJT|EPJ|SS|OC)$/i;
  const theoryType = /theory|^(RG|relative|TH|ETH|ETL)$/i;

  // Only theory courses (including embedded theory) are relatively graded. Standalone labs, skills, projects and non-graded (NGCR) courses are skipped.
  function courseKind(types, code = '', title = '') {
    const values = types.map((value) => (value || '').trim()).filter(Boolean);
    if (values.some((value) => theoryType.test(value)) && !values.some((value) => /^(LO|ELA|PJT|EPJ|SS|PF|OC)$/i.test(value) || /embedded\s*lab|lab\s*only/i.test(value))) {
      return 'theory';
    }
    if (values.some((value) => pureOtherType.test(value) || /\blab\b/i.test(value))) return 'other';
    if (values.some((value) => theoryType.test(value))) return 'theory';
    if (/^[A-Z0-9-]*\d{3,4}[PNJ]$/i.test(code)) return 'other';
    if (/\blab\b|laboratory|soft skills?|\bskills? practice|\bproject\b|internship|ngcr|non[\s-]*graded/i.test(title)) return 'other';
    return 'theory';
  }

  function assessment(title, scored, maximum, status = '', weight = null, weightedMark = null) {
    const score = mark(scored);
    const label = statusLabels.get(status.toLowerCase()) || (unscored.test(status) || score === null ? 'Not posted' : '');
    return { title, score: label ? null : score, max: Number(maximum) > 0 ? mark(maximum) : null, label, weight, weightedMark: mark(weightedMark) };
  }

  function readDelimited(text, delimiter) {
    const rows = [];
    let row = [];
    let field = '';
    let quoted = false;

    for (let index = 0; index < text.length; index++) {
      const character = text[index];
      if (character === '"' && quoted && text[index + 1] === '"') {
        field += character;
        index++;
      } else if (character === '"' && (quoted || !field)) {
        quoted = !quoted;
      } else if (!quoted && (character === delimiter || character === '\n')) {
        row.push(field.trim());
        field = '';
        if (character === '\n') {
          if (row.some(Boolean)) rows.push(row);
          row = [];
        }
      } else {
        field += character;
      }
    }

    if (quoted) return [];
    row.push(field.trim());
    if (row.some(Boolean)) rows.push(row);
    return rows;
  }

  function parseDelimited(text) {
    const header = text.split('\n', 1)[0];
    const delimiter = header.includes('\t') ? '\t' : header.includes(',') ? ',' : ';';
    const [headers = [], ...rows] = readDelimited(text, delimiter);
    const keys = headers.map((value) => value.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const column = (...aliases) => aliases.map((alias) => keys.indexOf(alias)).find((index) => index >= 0) ?? -1;
    const studentKeys = /^(reg(no|number)?|registration(no|number)?|roll(no|number)?|enrollment(no|number|id)|student(id|no|number|name|email|regno|rollno)?|name|email|emailaddress)$/;

    keys.forEach((key, index) => {
      if (!studentKeys.test(key)) return;
      const identities = new Set(rows.map((row) => (row[index] || '').toLowerCase()).filter(Boolean));
      if (identities.size > 1) throw new Error(rosterError);
    });

    const codeCol = column('coursecode', 'subjectcode', 'code');
    const titleCol = column('coursetitle', 'coursename', 'subject', 'course', 'title');
    const classCol = column('classnumber', 'classnbr', 'classno', 'classid', 'class', 'section');
    const assessmentCol = column('marktitle', 'assessment', 'assessmentname', 'component', 'exam');
    const scoreCol = column('scoredmark', 'score', 'scored', 'marksobtained', 'earnedmarks', 'marks', 'mark');
    const maxCol = column('maxmark', 'maxmarks', 'max', 'outof', 'maximummarks');
    const weightCol = column('weightage', 'weight');
    const weightedMarkCol = column('weightedmark', 'weightedscore', 'weightedmarks');
    const statusCol = column('status');
    const totalCol = column('grandtotal', 'totalmarks', 'total');
    const gradeCol = column('grade', 'lettergrade');
    const typeCol = column('coursetype', 'type', 'category', 'coursecategory');
    const gradingCol = column('gradingtype', 'gradingmode');
    if (codeCol < 0 && titleCol < 0 && classCol < 0) return [];
    if (scoreCol < 0 && totalCol < 0 && statusCol < 0 && gradeCol < 0) return [];

    const classes = new Map();
    for (const row of rows) {
      const code = (row[codeCol] || '').toUpperCase();
      const title = row[titleCol] || code;
      const number = row[classCol] || '';
      if (!title && !number) continue;

      const name = row[assessmentCol] || '';
      const total = mark(row[totalCol]) ?? (!name ? mark(row[scoreCol]) : null);
      const reportedGrade = grade(row[gradeCol]);
      if (!name && total === null && !reportedGrade) continue;

      const key = JSON.stringify([number.toUpperCase(), code || title.toUpperCase()]);
      if (!classes.has(key)) classes.set(key, { code, title: title || `Class ${number}`, number, assessments: [], total: null, grade: '', kind: 'theory' });
      const entry = classes.get(key);
      if (reportedGrade) entry.grade = reportedGrade;
      if (courseKind([row[typeCol], row[gradingCol]], code, title) === 'other') entry.kind = 'other';
      if (total !== null) {
        if (entry.total !== null && Number(entry.total) !== Number(total)) {
          throw new Error('This table has conflicting totals for a class. Check that it contains only your marks and lists each class separately.');
        }
        entry.total = total;
      }
      if (name) entry.assessments.push(assessment(name, row[scoreCol], row[maxCol], row[statusCol], mark(row[weightCol]), mark(row[weightedMarkCol])));
    }
    return [...classes.values()];
  }

  function parseVtop(text) {
    const studentIds = new Set(Array.from(text.matchAll(/(?:^|\n)\s*(?:registration|reg\.?|roll)\s*(?:number|no\.?)\s*(?::\s*|\t+)([a-z0-9-]+)/gi), (match) => match[1].toUpperCase()));
    if (studentIds.size > 1) throw new Error(rosterError);

    const lines = text.split('\n').filter((line) => line.trim());
    const records = [];
    let current;
    let readingAssessments = false;

    for (let index = 0; index < lines.length; index++) {
      const line = lines[index].trim();
      const cells = (lines[index].includes('\t') ? lines[index].split('\t') : line.split(/\s{2,}/)).map((cell) => cell.trim());
      const isNumbered = /^\d+$/.test(cells[0]);
      const gradingIndex = cells.findIndex((cell, column) => column >= 4 && /^(RG|AG|PF)$/i.test(cell));

      if (isNumbered && vtopClassNumber.test(cells[1]) && isCourseCode(cells[2])) {
        current = { code: cells[2].toUpperCase(), title: cells[3] || cells[2].toUpperCase(), number: cells[1].toUpperCase(), assessments: [], total: null, grade: '', kind: courseKind([cells[4]], cells[2], cells[3]) };
        records.push(current);
        readingAssessments = true;
        continue;
      }
      if (isNumbered && isCourseCode(cells[1]) && gradingIndex >= 0) {
        current = { code: cells[1].toUpperCase(), title: cells[2] || cells[1].toUpperCase(), number: '', assessments: [], total: mark(cells[gradingIndex + 1]), grade: grade(cells[gradingIndex + 2]), kind: courseKind(cells.slice(3, gradingIndex + 1), cells[1], cells[2]) };
        records.push(current);
        readingAssessments = false;
        continue;
      }
      if (isNumbered && isCourseCode(cells[1]) && mark(cells[2]) === null) {
        current = { code: cells[1].toUpperCase(), title: cells[2] || cells[1].toUpperCase(), number: '', assessments: [], total: null, grade: '', kind: courseKind(cells.slice(3, 6), cells[1], cells[2]) };
        records.push(current);
        readingAssessments = true;
        continue;
      }
      if (!isNumbered && vtopClassNumber.test(cells[0]) && isCourseCode(cells[1])) {
        current = { code: cells[1].toUpperCase(), title: cells[2] || cells[1].toUpperCase(), number: cells[0].toUpperCase(), assessments: [], total: null, grade: '', kind: courseKind([cells[3]], cells[1], cells[2]) };
        records.push(current);
        readingAssessments = true;
        continue;
      }
      if (!isNumbered && isCourseCode(cells[0]) && mark(cells[1]) === null && cells.length >= 2) {
        current = { code: cells[0].toUpperCase(), title: cells[1] || cells[0].toUpperCase(), number: '', assessments: [], total: null, grade: '', kind: courseKind(cells.slice(2, 5), cells[0], cells[1]) };
        records.push(current);
        readingAssessments = true;
        continue;
      }
      if (cells.length === 1 && isNumbered && index + 3 < lines.length && vtopClassNumber.test(lines[index + 1].trim()) && isCourseCode(lines[index + 2].trim())) {
        const clsNbr = lines[index + 1].trim().toUpperCase();
        const cCode = lines[index + 2].trim().toUpperCase();
        const cTitle = lines[index + 3].trim();
        const cType = lines[index + 4] ? lines[index + 4].trim() : '';
        current = { code: cCode, title: cTitle || cCode, number: clsNbr, assessments: [], total: null, grade: '', kind: courseKind([cType], cCode, cTitle) };
        records.push(current);
        readingAssessments = true;
        index += 3;
        continue;
      }
      if (!current) continue;

      const number = line.match(/^Class\s+Number\s*:\s*([\w-]+)/i);
      if (number) {
        current.number ||= number[1];
        readingAssessments = true;
      } else if (/^Sl\.?\s*No\.?\s+Mark Title/i.test(line)) {
        readingAssessments = true;
      } else if (/^(Total\s*:|Class Strength|Completed Total|Sl\.?\s*No\.?)/i.test(line)) {
        readingAssessments = false;
      } else if (readingAssessments && isNumbered) {
        if (cells[1] && mark(cells[2]) !== null && mark(cells[3]) !== null && cells.length >= 5) {
          current.assessments.push(assessment(cells[1], cells[5], cells[2], cells[4], mark(cells[3]), mark(cells[6])));
        } else if (cells.length === 1 && index + 6 < lines.length) {
          const [title, maximum, weight, status, scored] = lines.slice(index + 1, index + 6).map((value) => value.trim());
          if (title && mark(maximum) !== null && mark(weight) !== null && /^(present|absent|debarred|not entered|pending)$/i.test(status)) {
            current.assessments.push(assessment(title, scored, maximum, status, mark(weight), mark(lines[index + 6])));
            const weightedMark = lines[index + 6].trim();
            index += mark(weightedMark) !== null || weightedMark === '-' ? 6 : 5;
          }
        }
      }
    }

    const numbered = new Map();
    const classes = [];
    for (const entry of records) {
      if (!entry.assessments.length && entry.total === null && !entry.grade) continue;
      const key = entry.number && `${entry.number.toUpperCase()}:${entry.code.toUpperCase()}`;
      const existing = numbered.get(key);
      if (existing) {
        if (!existing.assessments.length) existing.assessments = entry.assessments;
        existing.total ??= entry.total;
        existing.grade ||= entry.grade;
        if (entry.kind === 'other') existing.kind = 'other';
      } else {
        if (key) numbered.set(key, entry);
        classes.push(entry);
      }
    }
    return classes;
  }

  function parse(content) {
    const text = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
    const delimited = parseDelimited(text);
    return delimited.length ? delimited : parseVtop(text);
  }

  const round = (value) => Math.round(value * 100) / 100;

  // The student's own total: the reported total, or the weighted marks posted so far.
  function totalOf(entry) {
    if (entry.total !== null) return { score: round(Number(entry.total)), outOf: Number(entry.total) <= 100 ? 100 : null };
    let weights = 0;
    let weighted = 0;
    let raw = 0;
    let rawMax = 0;
    for (const item of entry.assessments) {
      const scored = item.label === 'Absent' ? 0 : item.score;
      const max = Number(item.max);
      const weight = Number(item.weight);
      if (scored === null || !max || Number(scored) > max) continue;
      raw += Number(scored);
      rawMax += max;
      if (!weight) continue;
      weighted += Number(scored) / max * weight;
      weights += weight;
    }
    if (weights) return { score: round(weighted), outOf: round(weights), weighted: true };
    return rawMax ? { score: round(raw), outOf: round(rawMax) } : null;
  }

  function contribution(entry) {
    const rawId = (vtopClassNumber.test(entry.number) ? entry.number : (entry.number || entry.code || '')).trim().toUpperCase();
    if (!/^(?=[A-Z0-9_-]*\d)[A-Z0-9_-]{4,24}$/.test(rawId)) return null;
    const classId = rawId;
    const mode = /^[PNWU]$/.test(entry.grade) ? 'unknown' : 'relative';
    const assessments = [];
    let weights = 0;
    for (const item of entry.assessments) {
      const max = Number(item.max);
      const weight = Number(item.weight);
      const absent = item.label === 'Absent';
      const score = absent ? 0 : item.score;
      if (!item.title || !max || !weight || score === null || score === undefined) continue;
      assessments.push({
        title: item.title,
        max,
        weight,
        score: Number(score),
        absent,
        ...(item.weightedMark !== null && item.weightedMark !== undefined
          ? { weightedMark: Number(item.weightedMark) }
          : {}),
      });
      weights += weight;
    }
    if (!assessments.length || weights > 100.01) return null;
    // Compare a printed total only when the submitted assessment set covers the full 100%.
    // For partial VTOP postings, the server validates and compares the posted components alone.
    const total = entry.total !== null && Math.abs(weights - 100) < 0.01
      ? Number(entry.total)
      : undefined;
    return { classId, mode, ...(total === undefined ? {} : { total }), assessments };
  }

  root.GradePulseMarks = { parse, contribution, totalOf };
})(globalThis);
