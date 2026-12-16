(function () {
  'use strict';

  const element = (id) => document.getElementById(id);
  const form = element('marks-form');
  const text = element('marks-text');
  const view = element('view-marks');
  const clear = element('clear-marks');
  const status = element('paste-status');
  const error = element('paste-error');
  const homeView = element('home-view');
  const subjectView = element('subject-view');
  const results = element('results');
  const list = element('class-list');
  const skippedNote = element('skipped-note');
  const title = element('class-title');
  const participation = element('class-participation');
  const statSubmissions = element('stat-submissions');
  const statMean = element('stat-mean');
  const statSd = element('stat-sd');
  const statGradeLabel = element('stat-grade-label');
  const statGrade = element('stat-grade');
  const distSummary = element('dist-summary');
  const chartWrap = element('class-chart-wrap');
  const chartBox = element('class-chart');
  const chartCaption = element('chart-caption');
  const rangeReadout = element('range-readout');
  const cutoffsBox = element('grade-cutoffs');
  const simPanel = element('sim-panel');
  const simMean = element('sim-mean');
  const simSd = element('sim-sd');
  const simReset = element('sim-reset');
  const note = element('prediction-note');
  const refresh = element('refresh-stats');
  const authButton = element('auth-button');
  const signOutButton = element('signout-button');
  const authStatus = element('auth-status');
  const authMessage = element('auth-message');
  const authGate = element('auth-gate');
  const appContent = element('app-content');
  const defaultMean = 75;
  const defaultSd = 12;
  // After Google sign-in, Netlify Identity returns to the site with the login token in the
  // URL hash (#access_token=...). Read it here and leave it alone so GradePulseAuth.start()
  // can use it; the startup code below would otherwise wipe it before sign-in is processed.
  const authHash = /^#(?:access_token|error|error_description|confirmation_token|recovery_token|invite_token|email_change_token)=/.test(location.hash);
  const authHashParams = new URLSearchParams(authHash ? location.hash.slice(1) : '');
  const authHashError = (authHashParams.get('error_description') || authHashParams.get('error') || '').trim();
  const storageKey = 'gradepulse.savedMarks.v1';
  let classes = [];
  let skippedCount = 0;
  let selected = -1;
  let saving = false;
  let simOverride = null;
  let authUser = null;
  let authInitialization = Promise.resolve();
  const classState = new WeakMap();

  function setAuthUser(user, problem = '') {
    const provider = user?.provider ?? user?.appMetadata?.provider ?? user?.app_metadata?.provider;
    const allowed = provider === 'google' && /^[^@\s]+@vitstudent\.ac\.in$/i.test(user?.email?.trim() || '');
    authUser = allowed ? user : null;
    authGate.hidden = allowed;
    appContent.hidden = !allowed;
    signOutButton.hidden = !allowed;
    authStatus.textContent = allowed ? user.email : '';
    authMessage.textContent = problem;
    if (classes[selected]) renderStanding(classes[selected]);
  }

  async function initializeAuth() {
    try {
      const result = await globalThis.GradePulseAuth?.start();
      if (!result) throw new Error('Authentication is unavailable.');
      // Show Netlify/Google's own error text if the sign-in redirect came back with one.
      setAuthUser(result.user, result.problem || (result.user ? '' : authHashError));
      if (authHash && location.hash) history.replaceState(null, '', location.pathname + location.search);
      globalThis.GradePulseAuth.onChange((user) => {
        setAuthUser(user);
        if (user) void syncSaved(classes);
      });
      if (result.user) await syncSaved(classes);
    } catch {
      setAuthUser(null, 'Sign-in is unavailable right now.');
    }
  }

  authButton.addEventListener('click', async () => {
    try {
      await globalThis.GradePulseAuth?.signIn();
    } catch (problem) {
      if (!/redirecting/i.test(problem.message || '')) authMessage.textContent = problem.message || 'Sign-in is unavailable right now.';
    }
  });
  signOutButton.addEventListener('click', async () => {
    await globalThis.GradePulseAuth?.signOut().catch(() => {});
    setAuthUser(null);
  });

  const entryKey = (entry) => {
    const num = (entry.number || '').trim().toUpperCase();
    const code = (entry.code || entry.title || '').trim().toUpperCase();
    return num || code;
  };

  function saveToStorage() {
    try {
      const summaries = {};
      for (const entry of classes) {
        const state = classState.get(entry);
        if (state?.summary) summaries[entryKey(entry)] = state.summary;
      }
      localStorage.setItem(storageKey, JSON.stringify({ entries: classes, skipped: skippedCount, summaries }));
    } catch {
      // Ignore quota / storage-disabled environments.
    }
  }

  function loadFromStorage() {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (!Array.isArray(data?.entries) || !data.entries.length) return null;
      return {
        entries: data.entries,
        skipped: Number.isFinite(data.skipped) ? data.skipped : 0,
        summaries: data.summaries && typeof data.summaries === 'object' ? data.summaries : {},
      };
    } catch {
      return null;
    }
  }

  const format = (value) => String(Math.round(value * 100) / 100);
  const rangeText = (idx) => (idx === 9 ? '90–100' : `${idx * 10}–${idx * 10 + 9}`);
  const pluralPeople = (count) => `${count} ${count === 1 ? 'person' : 'people'}`;

  function showError(message = '') {
    error.textContent = message;
    error.hidden = !message;
    if (message) text.setAttribute('aria-invalid', 'true');
    else text.removeAttribute('aria-invalid');
  }

  function normalPDF(x, mean, sd) {
    if (!sd || sd <= 0) return 0;
    const z = (x - mean) / sd;
    return (1 / (sd * Math.sqrt(2 * Math.PI))) * Math.exp(-0.5 * z * z);
  }

  function svgEl(tag, attrs = {}) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value));
    return el;
  }

  function computeLocalPreview(entry, meanVal, sdVal, summary = null) {
    const total = GradePulseMarks.totalOf(entry);
    if (!total || !total.outOf) return null;
    const final = Math.abs(total.outOf - 100) < 0.01;
    const rawPct = Math.min(100, (total.score / total.outOf) * 100);
    const ownScore = final ? Math.ceil(Math.round(rawPct * 10000) / 10000) : Math.round(rawPct * 100) / 100;
    const meets = (dev) => ownScore >= Math.round(meanVal + dev * sdVal);
    const grade = ownScore >= 90 && meets(1.5) ? 'S' : meets(0.5) ? 'A' : meets(-0.5) ? 'B'
      : meets(-1) ? 'C' : meets(-1.5) ? 'D' : meets(-2) || (final && ownScore >= 50) ? 'E' : 'F';
    const cutoffs = {
      S: Math.max(90, Math.round(meanVal + 1.5 * sdVal)),
      A: Math.round(meanVal + 0.5 * sdVal),
      B: Math.round(meanVal - 0.5 * sdVal),
      C: Math.round(meanVal - 1.0 * sdVal),
      D: Math.round(meanVal - 1.5 * sdVal),
      E: final ? Math.min(50, Math.round(meanVal - 2.0 * sdVal)) : Math.round(meanVal - 2.0 * sdVal),
    };
    return {
      mean: Math.round(meanVal * 100) / 100,
      sd: Math.round(sdVal * 100) / 100,
      ownScore,
      grade,
      cutoffs,
      final,
      ownBin: Math.min(9, Math.max(0, Math.floor(ownScore / 10))),
      distribution: summary?.distribution ?? null,
    };
  }

  function renderChart({ mean, sd, cutoffs, gradeCounts, distribution, ownScore, ownBin, grade }) {
    chartBox.replaceChildren();
    cutoffsBox.replaceChildren();
    const hasCurve = mean !== null && sd !== null && sd > 0;
    const hasDist = Array.isArray(distribution);
    const hasHist = hasDist && distribution.some((v) => v > 0);
    if (!hasCurve && !hasHist) {
      chartWrap.hidden = true;
      return;
    }

    const W = 540;
    const H = 188;
    const padL = 20;
    const padR = 16;
    const padT = 32;
    const padB = 24;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const xPos = (val) => padL + (Math.max(0, Math.min(100, val)) / 100) * plotW;

    const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}` });
    const bandPaths = new Map();

    if (hasCurve && cutoffs) {
      const peak = normalPDF(mean, mean, sd) || 0.04;
      const yPos = (pdf) => padT + plotH - (pdf / peak) * (plotH * 0.85);
      const bands = [
        ['F', 0, cutoffs.E],
        ['E', cutoffs.E, cutoffs.D],
        ['D', cutoffs.D, cutoffs.C],
        ['C', cutoffs.C, cutoffs.B],
        ['B', cutoffs.B, cutoffs.A],
        ['A', cutoffs.A, cutoffs.S],
        ['S', cutoffs.S, 100],
      ];
      for (const [g, rawFrom, rawTo] of bands) {
        const a = Math.max(0, Math.min(100, rawFrom));
        const b = Math.max(0, Math.min(100, rawTo));
        if (b <= a) continue;
        const pts = [`M ${xPos(a).toFixed(1)} ${(padT + plotH).toFixed(1)}`];
        for (let i = 0; i <= 16; i++) {
          const x = a + ((b - a) * i) / 16;
          pts.push(`L ${xPos(x).toFixed(1)} ${yPos(normalPDF(x, mean, sd)).toFixed(1)}`);
        }
        pts.push(`L ${xPos(b).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`);
        const path = svgEl('path', { d: pts.join(' '), class: `svg-band-${g.toLowerCase()}` });
        bandPaths.set(g, path);
        svg.append(path);
      }
    }

    const colW = plotW / 10;
    const hoverCols = Array.from({ length: 10 }, (_, idx) => {
      const rect = svgEl('rect', {
        x: xPos(idx * 10).toFixed(1),
        y: padT,
        width: colW.toFixed(1),
        height: plotH,
        class: 'svg-col-hover',
      });
      svg.append(rect);
      return rect;
    });

    const barEls = Array.from({ length: 10 }, () => null);
    const barTopYs = Array.from({ length: 10 }, () => padT + plotH);

    if (hasHist) {
      const maxBar = Math.max(...distribution, 1);
      distribution.forEach((count, idx) => {
        if (!count) return;
        const bx = xPos(idx * 10) + 1.5;
        const bw = Math.max(4, colW - 3);
        const bh = (count / maxBar) * (plotH * 0.65);
        const by = padT + plotH - bh;
        const rect = svgEl('rect', {
          x: bx.toFixed(1),
          y: by.toFixed(1),
          width: bw.toFixed(1),
          height: bh.toFixed(1),
          rx: 2,
          class: idx === ownBin ? 'svg-bar-own' : 'svg-bar',
        });
        svg.append(rect);
        barEls[idx] = rect;
        barTopYs[idx] = by;

        const cntLbl = svgEl('text', {
          x: (bx + bw / 2).toFixed(1),
          y: (by - 4).toFixed(1),
          'text-anchor': 'middle',
          class: 'svg-bar-count',
        });
        cntLbl.textContent = String(count);
        svg.append(cntLbl);
      });
    }

    if (hasCurve) {
      const peak = normalPDF(mean, mean, sd) || 0.04;
      const yPos = (pdf) => padT + plotH - (pdf / peak) * (plotH * 0.85);
      const pts = [];
      for (let i = 0; i <= 100; i++) {
        pts.push(`${i === 0 ? 'M' : 'L'} ${xPos(i).toFixed(1)} ${yPos(normalPDF(i, mean, sd)).toFixed(1)}`);
      }
      svg.append(svgEl('path', { d: pts.join(' '), class: 'svg-curve' }));

      const mx = xPos(mean);
      svg.append(svgEl('line', { x1: mx.toFixed(1), y1: padT - 4, x2: mx.toFixed(1), y2: padT + plotH, class: 'svg-mean-line' }));
      const mLbl = svgEl('text', { x: mx.toFixed(1), y: padT - 8, 'text-anchor': 'middle', class: 'svg-label' });
      mLbl.textContent = `μ=${format(mean)}`;
      svg.append(mLbl);
    }

    svg.append(svgEl('line', { x1: padL, y1: padT + plotH, x2: W - padR, y2: padT + plotH, class: 'svg-axis' }));
    [0, 20, 40, 60, 80, 100].forEach((tick) => {
      const t = svgEl('text', { x: xPos(tick).toFixed(1), y: padT + plotH + 15, 'text-anchor': 'middle', class: 'svg-label' });
      t.textContent = String(tick);
      svg.append(t);
    });

    if (ownScore !== null && ownScore !== undefined) {
      const sx = xPos(ownScore);
      svg.append(svgEl('line', { x1: sx.toFixed(1), y1: padT - 12, x2: sx.toFixed(1), y2: padT + plotH, class: 'svg-own-line' }));
      if (hasCurve) {
        const peak = normalPDF(mean, mean, sd) || 0.04;
        const sy = padT + plotH - (normalPDF(ownScore, mean, sd) / peak) * (plotH * 0.85);
        svg.append(svgEl('circle', { cx: sx.toFixed(1), cy: sy.toFixed(1), r: 4.5, class: 'svg-own-dot' }));
      }
      const nearMean = hasCurve && Math.abs(sx - xPos(mean)) < 70;
      const anchor = sx > W - 90 ? 'end' : (sx < 90 ? 'start' : (nearMean ? (sx >= xPos(mean) ? 'start' : 'end') : 'middle'));
      const oX = anchor === 'start' ? sx + 4 : (anchor === 'end' ? sx - 4 : sx);
      const oLbl = svgEl('text', { x: oX.toFixed(1), y: 12, 'text-anchor': anchor, class: 'svg-label-own' });
      oLbl.textContent = `You: ${format(ownScore)}${grade ? ` (${grade})` : ''}`;
      svg.append(oLbl);
    }

    const matchingTotal = hasDist ? distribution.reduce((sum, count) => sum + count, 0) : 0;
    const tooltipW = 152;
    const tooltipH = 42;
    const tipGroup = svgEl('g', { class: 'svg-tooltip' });
    const tipBox = svgEl('rect', { width: tooltipW, height: tooltipH, rx: 6, class: 'svg-tooltip-box' });
    const tipTitle = svgEl('text', { x: 10, y: 17, class: 'svg-tooltip-title' });
    const tipValue = svgEl('text', { x: 10, y: 33, class: 'svg-tooltip-value' });
    tipGroup.append(tipBox, tipTitle, tipValue);

    let pinnedBin = null;
    const defaultReadout = () => {
      if (!hasDist) return 'Hover or tap any score range to inspect counts.';
      if (ownBin !== null && ownBin !== undefined && ownBin >= 0) {
        return `Your range (${rangeText(ownBin)}): ${pluralPeople(distribution[ownBin] ?? 0)} · Hover or tap any range on the graph`;
      }
      return `${matchingTotal} ${matchingTotal === 1 ? 'submission' : 'submissions'} · Hover or tap any range on the graph`;
    };

    const showRange = (idx) => {
      hoverCols.forEach((col, i) => col.classList.toggle('active', i === idx));
      barEls.forEach((bar, i) => {
        if (bar) bar.classList.toggle('active', i === idx);
      });
      if (idx === null || idx === undefined) {
        tipGroup.classList.remove('visible');
        rangeReadout.textContent = defaultReadout();
        return;
      }
      const count = hasDist ? (distribution[idx] ?? 0) : null;
      const pct = count !== null && matchingTotal > 0 ? Math.round((count / matchingTotal) * 100) : 0;
      tipTitle.textContent = `${rangeText(idx)} marks${idx === ownBin ? ' (You)' : ''}`;
      tipValue.textContent = count === null
        ? 'Waiting for database…'
        : `${pluralPeople(count)}${matchingTotal ? ` (${pct}%)` : ''}`;

      const cx = xPos(idx * 10 + 5);
      const barTopY = barTopYs[idx];
      let tx;
      let ty;
      if (barTopY - tooltipH - 18 >= padT) {
        tx = Math.max(padL, Math.min(W - padR - tooltipW, cx - tooltipW / 2));
        ty = barTopY - tooltipH - 16;
      } else {
        const halfCol = colW / 2;
        tx = cx > W / 2 ? cx - halfCol - tooltipW - 6 : cx + halfCol + 6;
        ty = padT + 8;
      }
      tipGroup.setAttribute('transform', `translate(${tx.toFixed(1)}, ${ty.toFixed(1)})`);
      tipGroup.classList.add('visible');

      rangeReadout.textContent = count === null
        ? `${rangeText(idx)} marks: waiting for database counts`
        : `${rangeText(idx)} marks: ${pluralPeople(count)}${matchingTotal ? ` (${pct}% of ${matchingTotal})` : ''}${idx === ownBin ? ' · Your range' : ''}`;
    };

    for (let idx = 0; idx < 10; idx++) {
      const count = hasDist ? (distribution[idx] ?? 0) : null;
      const hit = svgEl('rect', {
        x: xPos(idx * 10).toFixed(1),
        y: padT,
        width: colW.toFixed(1),
        height: plotH,
        tabindex: 0,
        role: 'button',
        class: 'svg-col-hit',
        'aria-label': count === null ? `${rangeText(idx)} marks` : `${rangeText(idx)} marks: ${pluralPeople(count)}`,
      });
      hit.addEventListener('pointerenter', () => showRange(idx));
      hit.addEventListener('focus', () => showRange(idx));
      hit.addEventListener('blur', () => showRange(pinnedBin));
      hit.addEventListener('click', () => {
        pinnedBin = pinnedBin === idx ? null : idx;
        showRange(pinnedBin ?? idx);
      });
      svg.append(hit);
    }
    svg.addEventListener('mouseleave', () => showRange(pinnedBin));
    svg.append(tipGroup);

    chartBox.append(svg);
    rangeReadout.textContent = defaultReadout();

    if (cutoffs) {
      const fmtRange = (low, high) => (low <= high ? `${low}–${high}` : '—');
      const listOrder = [
        ['S', `≥${cutoffs.S}`],
        ['A', fmtRange(cutoffs.A, cutoffs.S - 1)],
        ['B', fmtRange(cutoffs.B, cutoffs.A - 1)],
        ['C', fmtRange(cutoffs.C, cutoffs.B - 1)],
        ['D', fmtRange(cutoffs.D, cutoffs.C - 1)],
        ['E', fmtRange(cutoffs.E, cutoffs.D - 1)],
        ['F', `<${cutoffs.E}`],
      ];
      for (const [g, rng] of listOrder) {
        const item = document.createElement('div');
        item.className = `cutoff-item${g === grade ? ' active' : ''}`;
        item.tabIndex = 0;
        const gEl = document.createElement('span');
        gEl.className = 'cutoff-grade';
        gEl.textContent = g;
        const rEl = document.createElement('span');
        rEl.className = 'cutoff-range';
        rEl.textContent = rng;
        item.append(gEl, rEl);
        if (gradeCounts && typeof gradeCounts[g] === 'number') {
          const cEl = document.createElement('span');
          cEl.className = 'cutoff-count';
          cEl.textContent = pluralPeople(gradeCounts[g]);
          item.append(cEl);
        }
        const focusGrade = () => {
          bandPaths.forEach((p, key) => p.classList.toggle('svg-band-active', key === g));
          rangeReadout.textContent = gradeCounts && typeof gradeCounts[g] === 'number'
            ? `Grade ${g} (${rng}): ${pluralPeople(gradeCounts[g])}`
            : `Grade ${g} range: ${rng}`;
        };
        const blurGrade = () => {
          bandPaths.forEach((p) => p.classList.remove('svg-band-active'));
          showRange(pinnedBin);
        };
        item.addEventListener('pointerenter', focusGrade);
        item.addEventListener('focus', focusGrade);
        item.addEventListener('mouseleave', blurGrade);
        item.addEventListener('blur', blurGrade);
        cutoffsBox.append(item);
      }
    }

    chartCaption.textContent = hasCurve
      ? `μ = ${format(mean)} · σ = ${format(sd)}`
      : 'Waiting for 2+ distinct scores to plot curve';
    chartWrap.hidden = false;
  }

  function renderStanding(entry) {
    const state = classState.get(entry);
    const summary = state?.summary;
    const total = GradePulseMarks.totalOf(entry);
    const hasLiveCurve = Boolean(
      summary && !summary.full && summary.matching >= 2 && summary.mean !== null && summary.sd !== null && summary.sd > 0,
    );
    const activeData = simOverride
      ? computeLocalPreview(entry, simOverride.mean, simOverride.sd, summary)
      : (hasLiveCurve ? summary : computeLocalPreview(entry, defaultMean, defaultSd, summary));
    const sourceMode = simOverride ? 'custom' : (hasLiveCurve ? 'live' : 'baseline');

    participation.textContent = summary?.full
      ? `This class already has ${summary.capacity ?? 70} submissions, so yours wasn’t added.`
      : '';
    participation.hidden = !participation.textContent;
    refresh.hidden = !summary || summary.full;
    refresh.disabled = Boolean(state?.refreshing);
    simPanel.hidden = !activeData;
    simReset.hidden = !simOverride;
    chartWrap.hidden = true;
    note.textContent = '';
    note.hidden = true;

    statSubmissions.textContent = summary ? String(summary.submitted) : (state?.message ? '0' : (state?.submission ? '…' : '—'));
    statMean.textContent = '—';
    statSd.textContent = '—';
    statGradeLabel.textContent = entry.grade ? 'Official grade' : 'Estimated grade';
    statGrade.textContent = entry.grade || '—';
    distSummary.textContent = summary
      ? `Class distribution · ${summary.submitted} ${summary.submitted === 1 ? 'submission' : 'submissions'}`
      : 'Class distribution';

    if (!activeData) return;

    if (activeData.mean !== null) {
      const outOf = total?.outOf ?? 100;
      statMean.textContent = outOf === 100
        ? format(activeData.mean)
        : `${format(Math.round(activeData.mean * outOf) / 100)} / ${format(outOf)}`;
    }
    if (activeData.sd !== null && activeData.sd !== undefined) {
      statSd.textContent = format(activeData.sd);
    }
    if (!entry.grade && activeData.grade) {
      statGrade.textContent = activeData.grade;
    }

    if (!simOverride) {
      if (document.activeElement !== simMean) simMean.value = format(activeData.mean);
      if (document.activeElement !== simSd) simSd.value = format(activeData.sd);
    }

    renderChart({
      mean: activeData.mean,
      sd: activeData.sd ?? null,
      cutoffs: activeData.cutoffs ?? null,
      gradeCounts: sourceMode === 'live' ? (summary?.gradeCounts ?? null) : null,
      distribution: summary?.distribution ?? null,
      ownScore: activeData.ownScore ?? (total ? Math.round((total.score / (total.outOf || 100)) * 10000) / 100 : null),
      ownBin: activeData.ownBin ?? null,
      grade: entry.grade || activeData.grade || null,
    });

    const messages = [];
    if (state?.message) {
      messages.push(state.message);
    } else if (!summary && state?.submission) {
      messages.push('Syncing submission count…');
    } else if (sourceMode === 'live') {
      messages.push(`Live stats from ${summary.matching} classmates.`);
    } else if (sourceMode === 'baseline') {
      messages.push(`Baseline μ = ${defaultMean}, σ = ${defaultSd} until 2+ classmates with different scores submit.`);
    } else if (sourceMode === 'custom') {
      messages.push(`Custom μ = ${format(simOverride.mean)}, σ = ${format(simOverride.sd)}.`);
    }
    note.textContent = messages.join(' ');
    note.hidden = !messages.length;
  }

  function renderSubject() {
    const entry = classes[selected];
    if (!entry) return;
    const total = GradePulseMarks.totalOf(entry);
    title.textContent = entry.title;
    const meta = element('class-meta');
    meta.textContent = [entry.code !== entry.title && entry.code, entry.number && `Class ${entry.number}`].filter(Boolean).join(' · ');
    meta.hidden = !meta.textContent;
    element('total-score').textContent = total ? format(total.score) : '—';
    element('total-out-of').textContent = total?.outOf ? ` / ${format(total.outOf)}` : '';
    const cap = element('total-caption');
    cap.textContent = !total ? 'No marks posted' : (total.weighted && total.outOf < 100 ? `${format(total.outOf)}% weightage posted` : '');
    cap.hidden = !cap.textContent;
    renderStanding(entry);
  }

  function showPage(index, { focus = true } = {}) {
    selected = classes[index] ? index : -1;
    const onSubject = selected >= 0;
    homeView.hidden = onSubject;
    subjectView.hidden = !onSubject;
    document.title = onSubject ? `${classes[selected].title} — GradePulse` : 'GradePulse — My Marks';
    if (onSubject) {
      renderSubject();
      window.scrollTo(0, 0);
      if (focus) title.focus();
    }
  }

  function openSubject(index) {
    simOverride = null;
    history.pushState({ subject: index }, '', `#subject-${index + 1}`);
    showPage(index);
  }

  function goHome(focusIndex) {
    if (Number.isInteger(history.state?.subject)) return history.back();
    showPage(-1);
    list.querySelectorAll('button')[focusIndex]?.focus();
  }

  window.addEventListener('popstate', () => {
    const previous = selected;
    const index = history.state?.subject;
    showPage(Number.isInteger(index) ? index : -1);
    if (selected < 0 && previous >= 0) list.querySelectorAll('button')[previous]?.focus();
  });

  function updateControls() {
    view.disabled = saving || !text.value.trim();
    clear.disabled = !text.value && !classes.length;
    clear.textContent = !text.value && classes.length ? 'Clear saved' : 'Clear';
  }

  function setClasses(entries = [], skipped = 0) {
    classes = entries;
    skippedCount = skipped;
    list.replaceChildren();
    classes.forEach((entry, index) => {
      const row = document.createElement('li');
      const button = document.createElement('button');
      const label = document.createElement('span');
      const name = document.createElement('span');
      const classMeta = document.createElement('span');
      const right = document.createElement('span');
      const score = document.createElement('span');
      const total = GradePulseMarks.totalOf(entry);
      const state = classState.get(entry);
      const liveSummary = state?.summary;
      const liveGrade = liveSummary && !liveSummary.full && liveSummary.matching >= 2 && liveSummary.sd > 0
        ? liveSummary.grade
        : '';
      const estGrade = entry.grade || liveGrade || computeLocalPreview(entry, defaultMean, defaultSd)?.grade || '';

      button.className = 'subject';
      button.type = 'button';
      name.className = 'subject-name';
      name.textContent = entry.title;
      classMeta.className = 'subject-meta';
      classMeta.textContent = [entry.code !== entry.title && entry.code, entry.number].filter(Boolean).join(' · ');
      label.append(name);
      if (classMeta.textContent) label.append(classMeta);

      right.className = 'subject-right';
      score.className = 'subject-total';
      score.textContent = total ? `${format(total.score)}${total.outOf ? ` / ${format(total.outOf)}` : ''}` : '—';
      right.append(score);
      if (estGrade) {
        const badge = document.createElement('span');
        badge.className = 'subject-grade';
        badge.textContent = estGrade;
        right.append(badge);
      }
      const arrow = document.createElement('span');
      arrow.className = 'subject-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '›';
      right.append(arrow);

      button.append(label, right);
      button.addEventListener('click', () => openSubject(index));
      row.append(button);
      list.append(row);
    });
    skippedNote.textContent = skipped
      ? `${skipped} lab, skill, project or non-graded ${skipped === 1 ? 'course was' : 'courses were'} left out.`
      : '';
    skippedNote.hidden = !skipped;
    form.classList.toggle('showing-results', Boolean(classes.length));
    results.hidden = !classes.length;
    updateControls();
  }

  async function submitTotals(entries) {
    await authInitialization;
    if (!authUser) {
      for (const entry of entries) {
        const state = classState.get(entry) || { submission: null, summary: null, message: '' };
        state.message = 'Sign in with your VIT Google account to compare with classmates.';
        classState.set(entry, state);
      }
      saveToStorage();
      if (entries.some((entry) => classes.includes(entry))) {
        setClasses(classes, skippedCount);
        if (classes[selected]) renderStanding(classes[selected]);
      }
      return;
    }
    const byClass = new Map();
    await Promise.all(entries.map(async (entry) => {
      const state = classState.get(entry) || { submission: null, summary: null, message: '' };
      state.message = '';
      classState.set(entry, state);
      try {
        state.submission = await GradePulseMarks.contribution(entry);
        if (state.submission) {
          const { classId, basis } = state.submission;
          if (!byClass.has(classId) || basis === 'final') byClass.set(classId, state.submission);
        } else {
          state.message = 'To compare with classmates, paste a VTOP course/class ID and assessments.';
        }
      } catch {
        state.message = 'This browser couldn’t prepare a class submission.';
      }
    }));
    if (byClass.size) {
      try {
        const response = await fetch('/api/class-results', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify([...byClass.values()]),
        });
        if (!response.ok) throw new Error();
        const summaries = await response.json();
        for (const entry of entries) {
          const state = classState.get(entry);
          if (state.submission) {
            const result = summaries[state.submission.classId];
            if (result?.rejected) state.message = result.rejected;
            else state.summary = result;
          }
        }
      } catch {
        for (const entry of entries) {
          const state = classState.get(entry);
          if (state.submission) state.message = 'Class comparison is unavailable right now. Your grade is still shown.';
        }
      }
    }
    saveToStorage();
    if (entries.some((entry) => classes.includes(entry))) {
      setClasses(classes, skippedCount);
      if (classes[selected]) renderStanding(classes[selected]);
    }
  }

  async function syncSaved(entries) {
    if (!authUser) return;
    const missing = [];
    await Promise.all(entries.map(async (entry) => {
      const state = classState.get(entry);
      if (!state?.submission) return;
      try {
        const query = new URLSearchParams({ classId: state.submission.classId });
        const response = await fetch(`/api/class-results?${query}`);
        if (response.status === 404) {
          missing.push(entry);
          return;
        }
        if (response.ok) {
          state.summary = await response.json();
          state.message = '';
        }
      } catch {
        // Keep cached summary offline.
      }
    }));
    if (missing.length) await submitTotals(missing);
    saveToStorage();
    if (classes === entries) {
      setClasses(classes, skippedCount);
      if (classes[selected]) renderStanding(classes[selected]);
    }
  }

  text.addEventListener('input', () => {
    status.textContent = '';
    showError();
    updateControls();
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    showError();
    status.textContent = '';
    if (view.disabled) return;
    if (text.value.length > 500000) return showError('That table is too large. Copy and paste fewer classes at once.');

    try {
      const parsed = GradePulseMarks.parse(text.value);
      if (!parsed.length) return showError('No marks found. Copy the full table from your VTOP Marks page, including the course details and headers.');
      const entries = parsed.filter((entry) => entry.kind !== 'other');
      if (!entries.length) return showError('No theory subjects found. Labs, skills, projects and non-graded courses aren’t included.');
      if (entries.length > 32) return showError('Paste no more than 32 subjects at a time.');

      const merged = [...classes];
      const byKey = new Map(merged.map((entry, idx) => [entryKey(entry), idx]));
      for (const entry of entries) {
        const key = entryKey(entry);
        if (byKey.has(key)) {
          merged[byKey.get(key)] = entry;
        } else if (merged.length < 32) {
          byKey.set(key, merged.length);
          merged.push(entry);
        }
      }

      setClasses(merged, parsed.length - entries.length);
      saveToStorage();
      text.value = '';
      updateControls();
      element('results-heading').focus();
      status.textContent = 'Marks loaded. Choose a subject.';
      saving = true;
      view.disabled = true;
      await submitTotals(entries);
    } catch (problem) {
      showError(problem.message);
    } finally {
      saving = false;
      updateControls();
    }
  });
  clear.addEventListener('click', () => {
    showError();
    if (text.value) {
      text.value = '';
      status.textContent = 'Input cleared.';
      updateControls();
      text.focus();
      return;
    }
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // Ignore storage error.
    }
    setClasses([], 0);
    status.textContent = 'Saved marks cleared.';
    text.focus();
  });
  element('back').addEventListener('click', () => goHome(selected));
  function handleSimInput() {
    const m = Number(simMean.value);
    const s = Number(simSd.value);
    if (!Number.isFinite(m) || m < 1 || m > 99 || !Number.isFinite(s) || s < 0.5 || s > 50) return;
    simOverride = { mean: m, sd: s };
    if (classes[selected]) renderStanding(classes[selected]);
  }
  simMean.addEventListener('input', handleSimInput);
  simSd.addEventListener('input', handleSimInput);
  simReset.addEventListener('click', () => {
    simOverride = null;
    if (classes[selected]) renderStanding(classes[selected]);
  });
  refresh.addEventListener('click', async () => {
    if (!authUser) return;
    const entry = classes[selected];
    const state = classState.get(entry);
    if (!state?.submission || state.refreshing) return;
    state.refreshing = true;
    renderStanding(entry);
    try {
      const query = new URLSearchParams({ classId: state.submission.classId });
      const response = await fetch(`/api/class-results?${query}`);
      if (!response.ok) throw new Error();
      state.summary = await response.json();
      state.message = '';
    } catch {
      state.message = 'Couldn’t refresh. Try again.';
    } finally {
      state.refreshing = false;
      if (classes[selected] === entry) renderStanding(entry);
    }
  });

  const saved = loadFromStorage();
  if (saved) {
    for (const entry of saved.entries) {
      classState.set(entry, {
        submission: GradePulseMarks.contribution(entry),
        summary: saved.summaries[entryKey(entry)] ?? null,
        message: '',
      });
    }
    setClasses(saved.entries, saved.skipped);
    const hashMatch = location.hash.match(/^#subject-(\d+)$/);
    const hashIndex = hashMatch ? Number(hashMatch[1]) - 1 : -1;
    if (saved.entries[hashIndex]) {
      history.replaceState({ subject: hashIndex }, '', `#subject-${hashIndex + 1}`);
      showPage(hashIndex, { focus: false });
    } else {
      if (location.hash && !authHash) history.replaceState(null, '', location.pathname + location.search);
      showPage(-1, { focus: false });
    }
    updateControls();
    syncSaved(saved.entries);
  } else {
    if (location.hash && !authHash) history.replaceState(null, '', location.pathname + location.search);
    showPage(-1, { focus: false });
    setClasses([], 0);
  }
  authInitialization = initializeAuth();
})();
