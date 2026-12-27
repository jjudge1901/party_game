/* ============================================================
   GameArcade — Shared Would You Rather TV & Phone Renderer (S3)
   UMD module shared by /arcade (arcade.js) and /demo (demo.js)
   so both surfaces stay visually and behaviorally identical.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../shared/arcade-config'));
  } else {
    root.WyrRenderer = factory(root.ArcadeConfig);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (arcadeConfig) {
  'use strict';

  function renderLeaderboardHtml(leaderboard, escapeHtml) {
    if (arcadeConfig && typeof arcadeConfig.renderLeaderboardHtml === 'function') {
      return arcadeConfig.renderLeaderboardHtml(leaderboard, escapeHtml);
    }
    return (leaderboard || []).map((row, idx) => (
      `<div class="leader-row"><span><strong>#${idx + 1}</strong> ${escapeHtml(row.emoji)} ${escapeHtml(row.name)}</span><strong>${row.score} pts</strong></div>`
    )).join('');
  }

  function renderCountdownBadge(el, phaseEndsAt, now = Date.now()) {
    if (arcadeConfig && typeof arcadeConfig.renderCountdownBadge === 'function') {
      arcadeConfig.renderCountdownBadge(el, phaseEndsAt, now);
      return;
    }
    if (!el) return;
    if (typeof phaseEndsAt !== 'number' || !Number.isFinite(phaseEndsAt)) {
      if (el.textContent !== '') el.textContent = '';
      if (!el.classList.contains || !el.classList.contains('hidden')) el.classList.add('hidden');
      if (!el.classList.contains || el.classList.contains('timer-urgent')) el.classList.remove('timer-urgent');
      return;
    }
    const sec = Math.max(0, Math.ceil((phaseEndsAt - now) / 1000));
    const nextText = `⏱ ${sec}s`;
    const isUrgent = sec <= 5;
    if (el.textContent === nextText && el.classList.contains && !el.classList.contains('hidden') && el.classList.contains('timer-urgent') === isUrgent) {
      return;
    }
    el.textContent = nextText;
    el.classList.remove('hidden');
    el.classList.toggle('timer-urgent', isUrgent);
  }

  function renderPlayerSidebarHtml(seats, lockedSeatIds, leaderboard, escapeHtml, statusOverride = null) {
    const lockedSet = new Set(lockedSeatIds || []);
    const scoreMap = new Map((leaderboard || []).map((entry) => [entry.seatId, Number(entry.score) || 0]));
    return (seats || []).map((seat) => {
      const isLocked = lockedSet.has(seat.seatId);
      const score = scoreMap.has(seat.seatId) ? scoreMap.get(seat.seatId) : 0;
      const statusText = statusOverride || (isLocked ? 'LOCKED' : 'VOTING');
      return (
        `<div class="dj-player-card${isLocked ? ' locked' : ''}">`
        + `<div class="dj-player-card-main">`
        + `<span class="dj-led-dot${isLocked ? '' : ' offline'}" aria-hidden="true"></span>`
        + `<span class="dj-player-avatar" aria-hidden="true">${escapeHtml(seat.emoji || '🎮')}</span>`
        + `<span class="dj-player-name">${escapeHtml(seat.name)}</span>`
        + `</div>`
        + `<div class="dj-player-card-meta">`
        + `<span class="dj-player-score">${score} PTS</span>`
        + `<span class="dj-player-status">${statusText}</span>`
        + `</div>`
        + `</div>`
      );
    }).join('');
  }

  function renderWyrBoard({ pub, mc, els, escapeHtml }) {
    const g = pub && pub.game;
    if (!g) return;

    const isReveal = Boolean(g.phase === 'REVEAL_DEBATE' && g.reveal);
    const isJjBonus = Boolean(g.isJjBonusRound || (g.reveal && g.reveal.isJjBonusRound));
    if (els.categoryBadge) els.categoryBadge.textContent = (g.prompt && g.prompt.category) || 'Dilemma';
    if (els.roundBadge) {
      els.roundBadge.textContent = isJjBonus
        ? `Round ${g.roundNumber} / ${g.totalRounds} · 🪙 JJ 2×`
        : `Round ${g.roundNumber} / ${g.totalRounds}`;
    }
    if (els.progressBadge) {
      els.progressBadge.textContent = els.progressSuffix
        ? `${g.lockedCount} / ${g.totalSeats} ${els.progressSuffix}`
        : `${g.lockedCount} / ${g.totalSeats} Locked`;
    }
    renderCountdownBadge(els.timerBadge, g.phaseEndsAt);

    if (els.spotlightBanner) {
      if (g.mode === 'predict_spotlight' && g.spotlightSeat) {
        const jjPrefix = isJjBonus ? '🪙 JJ 2× FINAL ROUND · ' : '';
        els.spotlightBanner.textContent = `${jjPrefix}🌟 SPOTLIGHT: Predict what ${g.spotlightSeat.emoji} ${g.spotlightSeat.name} will pick!`;
        els.spotlightBanner.classList.remove('hidden');
      } else if (isJjBonus) {
        els.spotlightBanner.textContent = '🪙 JJ 2× FINAL ROUND — DOUBLE POINTS!';
        els.spotlightBanner.classList.remove('hidden');
      } else {
        els.spotlightBanner.classList.add('hidden');
      }
    }

    if (els.optionA) els.optionA.textContent = g.prompt ? g.prompt.optionA : '';
    if (els.optionB) els.optionB.textContent = g.prompt ? g.prompt.optionB : '';

    if (els.revealBarA) els.revealBarA.classList.toggle('hidden', !isReveal);
    if (els.revealBarB) els.revealBarB.classList.toggle('hidden', !isReveal);
    if (els.revealCallout) els.revealCallout.classList.toggle('hidden', !isReveal);
    if (els.jjRevealCue) els.jjRevealCue.classList.toggle('hidden', !(isReveal && isJjBonus));

    if (isReveal) {
      const seatLookup = new Map((pub.seats || []).map((s) => [s.seatId, s]));
      const scaleA = Math.max(0, Math.min(100, Number(g.reveal.pctA) || 0)) / 100;
      const scaleB = Math.max(0, Math.min(100, Number(g.reveal.pctB) || 0)) / 100;
      if (els.meterFillA) els.meterFillA.style.transform = `scaleX(${scaleA})`;
      if (els.meterFillB) els.meterFillB.style.transform = `scaleX(${scaleB})`;
      if (els.meterPctA) els.meterPctA.textContent = `${g.reveal.pctA}%`;
      if (els.meterPctB) els.meterPctB.textContent = `${g.reveal.pctB}%`;

      const renderChips = (ids) => (ids || []).map((id) => {
        const s = seatLookup.get(id);
        return s ? `<span class="voter-chip">${escapeHtml(s.emoji)} ${escapeHtml(s.name)}</span>` : '';
      }).join('');
      if (els.votersA) els.votersA.innerHTML = renderChips(g.reveal.votesA);
      if (els.votersB) els.votersB.innerHTML = renderChips(g.reveal.votesB);
      if (els.revealHeadline) els.revealHeadline.textContent = g.reveal.headline;
      if (els.revealTip) els.revealTip.textContent = g.reveal.debatePrompt;
    }

    if (mc && mc.game) {
      if (els.revealBtn) els.revealBtn.classList.toggle('hidden', !mc.game.canRevealNow);
      if (els.nextBtn) {
        els.nextBtn.classList.toggle('hidden', !mc.game.canAdvance);
        els.nextBtn.textContent = `${mc.game.nextLabel} →`;
      }
    }
  }

  function renderWyrPhone({ pub, priv, seatId, els }) {
    if (!priv) return;

    if (pub && pub.game && Array.isArray(pub.game.leaderboard) && els.scorePill) {
      const me = pub.game.leaderboard.find((entry) => entry.seatId === seatId);
      if (me) els.scorePill.textContent = `${me.score} pts`;
    }

    const isAirport = Boolean(pub && pub.topology === 'airport');
    if (els.airportStrip) els.airportStrip.classList.toggle('hidden', !isAirport);
    if (isAirport && pub) {
      if (pub.game && pub.game.phase === 'GAME_OVER') {
        const leader = Array.isArray(pub.game.leaderboard) && pub.game.leaderboard[0];
        if (els.airportRound) els.airportRound.textContent = 'Final Standings';
        if (els.airportStatus) els.airportStatus.textContent = 'Match Complete';
        if (els.airportSummary) {
          els.airportSummary.textContent = leader
            ? `Winner: ${leader.emoji} ${leader.name} (${leader.score} pts)`
            : 'Match complete!';
        }
      } else if (pub.game) {
        if (els.airportRound) els.airportRound.textContent = `Round ${pub.game.roundNumber}/${pub.game.totalRounds}`;
        if (els.airportStatus) els.airportStatus.textContent = `${pub.game.lockedCount}/${pub.game.totalSeats} locked`;
        if (els.airportSummary) {
          els.airportSummary.textContent = pub.game.reveal
            ? `${pub.game.reveal.headline} (A ${pub.game.reveal.pctA}% / B ${pub.game.reveal.pctB}%)`
            : `${pub.game.prompt ? pub.game.prompt.category : 'Dilemma'} — pick A or B below.`;
        }
      } else {
        if (els.airportRound) els.airportRound.textContent = `Lobby (${(pub.seats || []).length} seated)`;
        if (els.airportStatus) els.airportStatus.textContent = 'Phones-Only Airport Mode';
        if (els.airportSummary) els.airportSummary.textContent = 'Waiting for Host to launch the game.';
      }
    }

    const isInput = priv.screenMode === 'INPUT';
    const isLookUp = priv.screenMode === 'LOOK_UP';

    if (els.inputWrap) els.inputWrap.classList.toggle('hidden', !isInput);
    if (els.lookUpWrap) els.lookUpWrap.classList.toggle('hidden', !isLookUp);
    if (els.statusWrap) els.statusWrap.classList.toggle('hidden', isInput || isLookUp);

    if (isInput) {
      if (els.instruction) {
        const rawInstruction = priv.instruction;
        els.instruction.textContent = (!rawInstruction || rawInstruction === 'Tap your choice!')
          ? 'PRESS A OR B!'
          : rawInstruction;
      }
      renderCountdownBadge(els.timerBadge, priv.phaseEndsAt);
      if (els.optA) els.optA.textContent = priv.optionA || '';
      if (els.optB) els.optB.textContent = priv.optionB || '';
      return;
    }
    renderCountdownBadge(els.timerBadge, null);

    if (isLookUp) {
      if (els.lookUpMsg) {
        const cleanMsg = String(priv.message || 'Watch the shared screen!').replace(/^LOOK UP!\s*/i, '');
        els.lookUpMsg.textContent = cleanMsg || 'Watch the shared screen!';
      }
      if (els.lookUpBadge) {
        if (priv.myVote) {
          els.lookUpBadge.textContent = `Locked Option ${priv.myVote}${priv.myPointsEarned ? ` · +${priv.myPointsEarned} pts!` : ''}`;
          els.lookUpBadge.classList.remove('hidden');
        } else {
          els.lookUpBadge.classList.add('hidden');
        }
      }
      return;
    }

    if (priv.phase === 'GAME_OVER') {
      if (els.statusHead) els.statusHead.textContent = `Finished #${priv.myRank || '-'}!`;
      if (els.statusBody) els.statusBody.textContent = `Final score: ${priv.myScore || 0} pts.`;
    } else if (priv.phase === 'REVEAL_DEBATE') {
      if (els.statusHead) els.statusHead.textContent = priv.myVote ? `You picked Option ${priv.myVote}` : 'Room Revealed!';
      if (els.statusBody) {
        els.statusBody.textContent = priv.myPointsEarned
          ? `+${priv.myPointsEarned} pts this round!`
          : 'Debate your pick before the next dilemma.';
      }
    } else {
      if (els.statusHead) els.statusHead.textContent = priv.myVote ? `Option ${priv.myVote} Locked ✓` : 'Connected ✓';
      if (els.statusBody) els.statusBody.textContent = priv.message || 'Waiting for the room...';
    }
  }

  return {
    renderLeaderboardHtml,
    renderPlayerSidebarHtml,
    renderCountdownBadge,
    renderWyrBoard,
    renderWyrPhone,
  };
}));
