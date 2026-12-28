/* ============================================================
   Double J's Arcade — "Don't Say It!" TV & Phone Renderer (T8)
   UMD module rendering publicBoardState, mcControlState, and
   privatePlayerState (Clue Giver / Watchdog Buzzer / LOOK UP!).
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('../shared/arcade-config'));
  } else {
    root.DontSayItRenderer = factory(root.ArcadeConfig);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (arcadeConfig) {
  'use strict';

  function renderCountdown(el, phaseEndsAt) {
    if (arcadeConfig && typeof arcadeConfig.renderCountdownBadge === 'function') {
      arcadeConfig.renderCountdownBadge(el, phaseEndsAt);
    }
  }

  function renderHostBoard({ pub, mc, els, escapeHtml }) {
    const g = pub && pub.game;
    if (!g) return;

    if (els.roundBadge) els.roundBadge.textContent = `Round ${g.roundNumber} / ${g.totalRounds}`;
    if (els.turnBadge) els.turnBadge.textContent = `Turn ${g.turnNumber} / ${g.totalTurns}`;
    renderCountdown(els.timerBadge, g.phaseEndsAt);

    if (els.jjBanner) {
      const showJj = Boolean(g.jjActive && (g.phase === 'TURN_ACTIVE' || g.phase === 'TURN_READY'));
      els.jjBanner.classList.toggle('hidden', !showJj);
    }

    if (els.teamsRow && Array.isArray(g.teams)) {
      const seatLookup = new Map((pub.seats || []).map((s) => [s.seatId, s]));
      els.teamsRow.innerHTML = g.teams.map((t) => {
        const isActive = t.id === g.activeTeamId;
        const jjTag = t.jjAvailable ? '<span class="dsi-jj-chip">JJ 2× READY</span>' : '<span class="dsi-jj-chip used">JJ USED</span>';
        const rosterHtml = (Array.isArray(t.seatIds) ? t.seatIds : [])
          .map((sid) => seatLookup.get(sid))
          .filter(Boolean)
          .map((s) => `<span class="dsi-roster-chip${g.giverSeat && g.giverSeat.seatId === s.seatId ? ' is-giver' : ''}">${escapeHtml(s.emoji || '🎮')} ${escapeHtml(s.name)}</span>`)
          .join('');
        return (
          `<div class="dsi-team-card${isActive ? ' active' : ''} ${t.id === 'team_a' ? 'team-gold' : 'team-cobalt'}">
            <div class="dsi-team-head">
              <strong>${escapeHtml(t.name)}</strong>
              ${jjTag}
            </div>
            <div class="dsi-team-score">${t.score} pts</div>
            ${rosterHtml ? `<div class="dsi-team-roster">${rosterHtml}</div>` : ''}
          </div>`
        );
      }).join('');
    }

    const giverLabel = g.giverSeat ? `${g.giverSeat.emoji} ${g.giverSeat.name}` : 'Clue Giver';
    if (els.statusHeadline) {
      if (g.phase === 'TURN_READY') {
        els.statusHeadline.textContent = `${g.activeTeamName} is up — ${giverLabel} is the Clue Giver!`;
      } else if (g.phase === 'TURN_ACTIVE') {
        els.statusHeadline.textContent = `${giverLabel} is giving clues for ${g.activeTeamName}!`;
      } else if (g.phase === 'TURN_SUMMARY' && g.turnSummary) {
        const summaryGiver = g.turnSummary.giverName ? ` (Clue Giver: ${g.turnSummary.giverName})` : ` (${giverLabel})`;
        els.statusHeadline.textContent = `Turn Over! ${g.turnSummary.teamName} earned +${g.turnSummary.turnPoints} pts${summaryGiver}`;
      }
    }

    if (els.statusSub) {
      if (g.phase === 'TURN_READY') {
        els.statusSub.textContent = 'Check your phone to start the clock (or drop your JJ 2× Coin for double points!).';
      } else if (g.phase === 'TURN_ACTIVE') {
        els.statusSub.textContent = g.lastEvent && g.lastEvent.label
          ? g.lastEvent.label
          : 'Guessers shout out loud — Watchdogs guard the forbidden words!';
      } else if (g.phase === 'TURN_SUMMARY') {
        els.statusSub.textContent = 'Review the cards played this turn, then advance to the next team.';
      }
    }

    if (els.tallyRow) {
      const tally = g.tally || { gotItCount: 0, buzzCount: 0, skipCount: 0 };
      const skipsLeft = g.skipsRemaining === null ? '∞' : String(g.skipsRemaining);
      els.tallyRow.innerHTML = [
        `<span class="meta-pill">✓ Got It: ${tally.gotItCount}</span>`,
        `<span class="meta-pill">🚨 Buzzed: ${tally.buzzCount}</span>`,
        `<span class="meta-pill">⏭ Skips Left: ${escapeHtml(skipsLeft)}</span>`,
      ].join('');
    }

    if (els.summaryCards) {
      const showSummary = g.phase === 'TURN_SUMMARY' && g.turnSummary && Array.isArray(g.turnSummary.cards);
      els.summaryCards.classList.toggle('hidden', !showSummary);
      if (showSummary) {
        if (g.turnSummary.cards.length === 0) {
          els.summaryCards.innerHTML = '<p class="muted">No cards scored this turn.</p>';
        } else {
          els.summaryCards.innerHTML = g.turnSummary.cards.map((c) => {
            const badge = c.outcome === 'CORRECT'
              ? (c.jjActive ? 'JJ 2× +200' : '+100')
              : (c.outcome === 'BUZZ' ? 'BUZZED (+50 opp)' : 'SKIPPED');
            const cls = c.outcome === 'CORRECT' ? 'outcome-ok' : (c.outcome === 'BUZZ' ? 'outcome-buzz' : 'outcome-skip');
            return `<div class="dsi-summary-chip ${cls}"><strong>${escapeHtml(c.targetWord)}</strong><span>${badge}</span></div>`;
          }).join('');
        }
      }
    }

    if (mc && mc.game) {
      const mg = mc.game;
      if (els.mcStartBtn) els.mcStartBtn.classList.toggle('hidden', !mg.canStartTurn);
      if (els.mcJjBtn) els.mcJjBtn.classList.toggle('hidden', !mg.canActivateJJ);
      if (els.mcCorrectBtn) els.mcCorrectBtn.classList.toggle('hidden', !mg.canCorrect);
      if (els.mcBuzzBtn) els.mcBuzzBtn.classList.toggle('hidden', !mg.canBuzz);
      if (els.mcSkipBtn) {
        els.mcSkipBtn.classList.toggle('hidden', !mg.canEndTurn);
        els.mcSkipBtn.disabled = !mg.canSkip;
      }
      if (els.mcEndTurnBtn) els.mcEndTurnBtn.classList.toggle('hidden', !mg.canEndTurn);
      if (els.mcNextTurnBtn) {
        els.mcNextTurnBtn.classList.toggle('hidden', !mg.canAdvance);
        els.mcNextTurnBtn.textContent = `${mg.nextLabel} →`;
      }
    }
  }

  function renderPlayerPhone({ pub, priv, seatId, els, escapeHtml }) {
    if (!priv) return;

    if (pub && pub.game && Array.isArray(pub.game.leaderboard) && els.scorePill) {
      const me = pub.game.leaderboard.find((entry) => entry.seatId === seatId);
      if (me) els.scorePill.textContent = `${me.score} pts`;
    }

    const isAirport = Boolean(pub && pub.topology === 'airport');
    if (els.airportStrip) els.airportStrip.classList.toggle('hidden', !isAirport);
    if (isAirport && pub && pub.game) {
      if (els.airportRound) els.airportRound.textContent = `Round ${pub.game.roundNumber}/${pub.game.totalRounds}`;
      if (els.airportStatus) els.airportStatus.textContent = `${pub.game.activeTeamName} up`;
      if (els.airportSummary) {
        const scoresText = (pub.game.teams || []).map((t) => `${t.name}: ${t.score}`).join(' · ');
        els.airportSummary.textContent = scoresText || "Don't Say It!";
      }
    }

    const isDsiAction = priv.screenMode === 'CLUE_GIVER' || priv.screenMode === 'BUZZER';
    const isLookUp = priv.screenMode === 'LOOK_UP';

    if (els.wyrInputWrap) els.wyrInputWrap.classList.add('hidden');
    if (els.dsiWrap) els.dsiWrap.classList.toggle('hidden', !isDsiAction);
    if (els.lookUpWrap) els.lookUpWrap.classList.toggle('hidden', !isLookUp);
    if (els.statusWrap) els.statusWrap.classList.toggle('hidden', isDsiAction || isLookUp);

    if (isDsiAction) {
      const isGiver = priv.screenMode === 'CLUE_GIVER';
      if (els.roleBadge) {
        els.roleBadge.textContent = isGiver
          ? `🎤 CLUE GIVER · ${priv.teamName || ''}`
          : `🚨 WATCHDOG · ${priv.teamName || ''}`;
      }
      if (els.instruction) els.instruction.textContent = priv.instruction || '';
      renderCountdown(els.timerBadge, priv.phaseEndsAt);

      if (els.jjActiveBadge) {
        els.jjActiveBadge.classList.toggle('hidden', !priv.jjActive);
      }

      const hasCard = Boolean(priv.card);
      if (els.cardBox) els.cardBox.classList.toggle('hidden', !hasCard);
      if (hasCard) {
        if (els.wordLabel) {
          els.wordLabel.textContent = isGiver
            ? 'GET YOUR TEAM TO SAY'
            : 'WATCHDOG · LISTEN FOR FORBIDDEN WORDS';
        }
        if (els.targetWord) els.targetWord.textContent = priv.card.targetWord;
        if (els.forbiddenList) {
          els.forbiddenList.innerHTML = (priv.card.forbiddenWords || [])
            .map((w) => `<li class="dsi-forbidden-item">${escapeHtml(w)}</li>`)
            .join('');
        }
      }

      if (els.startTurnBtn) els.startTurnBtn.classList.toggle('hidden', !priv.canStartTurn);
      if (els.jjBtn) els.jjBtn.classList.toggle('hidden', !priv.canActivateJJ);
      if (els.correctBtn) els.correctBtn.classList.toggle('hidden', !priv.canCorrect);
      if (els.skipBtn) {
        els.skipBtn.classList.toggle('hidden', !priv.canCorrect);
        els.skipBtn.disabled = !priv.canSkip;
        const skipsLabel = priv.skipsRemaining === null ? '∞' : String(priv.skipsRemaining);
        els.skipBtn.textContent = `⏭ SKIP (${skipsLabel})`;
      }
      if (els.buzzBtn) {
        els.buzzBtn.classList.toggle('hidden', !(priv.canBuzz || priv.canSelfBuzz));
      }
      return;
    }

    renderCountdown(els.timerBadge, null);

    if (isLookUp) {
      if (els.lookUpMsg) {
        const cleanMsg = String(priv.message || 'Watch the big screen!').replace(/^LOOK UP!\s*/i, '');
        els.lookUpMsg.textContent = cleanMsg || 'Watch the big screen!';
      }
      if (els.lookUpBadge) {
        if (priv.teamName) {
          els.lookUpBadge.textContent = `${priv.teamName}${priv.jjActive ? ' · JJ 2× ACTIVE!' : ''}`;
          els.lookUpBadge.classList.remove('hidden');
        } else {
          els.lookUpBadge.classList.add('hidden');
        }
      }
      return;
    }

    if (priv.phase === 'GAME_OVER') {
      if (els.statusHead) els.statusHead.textContent = `Finished #${priv.myRank || '-'}!`;
      if (els.statusBody) els.statusBody.textContent = `Final score: ${priv.myScore || 0} pts (${priv.teamName || ''}).`;
    } else {
      if (els.statusHead) els.statusHead.textContent = priv.teamName || "Don't Say It!";
      if (els.statusBody) els.statusBody.textContent = priv.message || 'Watch the shared board.';
    }
  }

  return {
    renderHostBoard,
    renderPlayerPhone,
  };
}));
