/* ============================================================
   Double J's Arcade — Buzzer Blitz TV & Phone Renderer (T5)
   UMD module rendering the 5x4/5x5 trivia grid, Double J
   ("Wager up!"), eyes-up buzzer gating, reveal-then-judge group
   flow, and phone controller (buzzer, wager, answer, lifelines).
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.BuzzerBlitzRenderer = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function renderCountdown(el, phaseEndsAt, now = Date.now()) {
    if (typeof globalThis !== 'undefined' && globalThis.WyrRenderer && typeof globalThis.WyrRenderer.renderCountdownBadge === 'function') {
      globalThis.WyrRenderer.renderCountdownBadge(el, phaseEndsAt, now);
      return;
    }
    if (!el) return;
    if (typeof phaseEndsAt !== 'number' || !Number.isFinite(phaseEndsAt)) {
      el.classList.add('hidden');
      el.classList.remove('timer-urgent');
      el.textContent = '';
      return;
    }
    const sec = Math.max(0, Math.ceil((phaseEndsAt - now) / 1000));
    el.textContent = `⏱ ${sec}s`;
    el.classList.remove('hidden');
    el.classList.toggle('timer-urgent', sec <= 5);
  }

  function renderHostBoard({ pub, mc, els, escapeHtml }) {
    const g = pub && pub.game;
    if (!g || g.gameId !== 'jeopardy') return;

    if (els.titleBadge) els.titleBadge.textContent = g.boardTitle || 'Buzzer Blitz';
    if (els.progressBadge) els.progressBadge.textContent = `${g.cluesPlayed} / ${g.clueLimit} Clues`;
    if (els.controlBadge) {
      els.controlBadge.textContent = g.controlSeat
        ? `Board Control: ${g.controlSeat.emoji} ${g.controlSeat.name}`
        : 'Board Control';
    }
    renderCountdown(els.timerBadge, g.phaseEndsAt);

    // Mini scoreboard strip (memoized to avoid redundant DOM rebuilds across paired Socket.IO frames)
    if (els.scoreboard) {
      const scoreHtml = (g.leaderboard || []).map((row) => {
        const isBuzzed = g.buzzedSeat && g.buzzedSeat.seatId === row.seatId;
        const isCtrl = g.controlSeat && g.controlSeat.seatId === row.seatId;
        return `<div class="bb-score-chip${isBuzzed ? ' bb-buzzed' : ''}${isCtrl ? ' bb-control' : ''}">
          <span class="bb-score-name">${escapeHtml(row.emoji)} ${escapeHtml(row.name)}</span>
          <strong class="bb-score-pts">${row.score}</strong>
        </div>`;
      }).join('');
      if (els.scoreboard.innerHTML !== scoreHtml) els.scoreboard.innerHTML = scoreHtml;
    }

    const isBoardSelect = g.phase === 'BOARD_SELECT';
    if (els.gridWrap) els.gridWrap.classList.toggle('hidden', !isBoardSelect);
    if (els.clueStage) els.clueStage.classList.toggle('hidden', isBoardSelect);

    if (isBoardSelect && els.gridWrap) {
      const cols = (g.categories || []).length || 5;
      els.gridWrap.style.setProperty('--bb-cols', String(cols));
      const headers = (g.categories || []).map((cat) => (
        `<div class="bb-cat-head">${escapeHtml(cat.name)}</div>`
      )).join('');

      const maxRows = Math.max(0, ...(g.categories || []).map((c) => (c.clues || []).length));
      const cells = [];
      for (let r = 0; r < maxRows; r += 1) {
        for (let c = 0; c < cols; c += 1) {
          const cat = g.categories[c];
          const clue = cat && cat.clues[r];
          if (!clue || clue.used) {
            cells.push('<div class="bb-cell bb-cell-used" aria-hidden="true"></div>');
          } else {
            cells.push(
              `<button type="button" class="bb-cell bb-cell-open" data-bb-cat="${c}" data-bb-clue="${r}">$${clue.value}</button>`
            );
          }
        }
      }
      const gridHtml = headers + cells.join('');
      if (els.gridWrap.innerHTML !== gridHtml) els.gridWrap.innerHTML = gridHtml;
    }

    if (!isBoardSelect && g.activeClue) {
      const isDoubleJ = Boolean(g.activeClue.isDoubleJ);
      if (els.doubleJBanner) {
        els.doubleJBanner.classList.toggle('hidden', !isDoubleJ);
      }
      if (els.clueMeta) {
        els.clueMeta.textContent = `${g.activeClue.categoryName} · ${g.activeClue.wager} pts`;
      }
      if (els.clueText) {
        els.clueText.textContent = g.phase === 'DOUBLE_J_WAGER'
          ? 'JJ DOUBLE J — Wager up!'
          : (g.activeClue.clue || '');
      }

      if (els.clueStatus) {
        if (g.phase === 'DOUBLE_J_WAGER') {
          els.clueStatus.textContent = g.controlSeat
            ? `Waiting for ${g.controlSeat.emoji} ${g.controlSeat.name} to lock a wager...`
            : 'Locking wager...';
        } else if (g.phase === 'CLUE_READING') {
          els.clueStatus.textContent = '👀 EYES UP — Reading clue... Buzzers unlock shortly!';
        } else if (g.phase === 'BUZZ_OPEN') {
          els.clueStatus.textContent = g.lastOutcome && g.lastOutcome.reboundOpen
            ? g.lastOutcome.headline
            : '🟢 BUZZERS OPEN! Tap your phone to buzz in!';
        } else if (g.phase === 'ANSWER_PENDING') {
          const consultText = g.activeConsult
            ? ` (📞 Phone-a-Friend: ${g.activeConsult.helperEmoji} ${g.activeConsult.helperName})`
            : '';
          els.clueStatus.textContent = g.buzzedSeat
            ? `⚡ ${g.buzzedSeat.emoji} ${g.buzzedSeat.name} buzzed in!${consultText}`
            : 'Answering...';
        } else if (g.phase === 'ANSWER_JUDGE') {
          const who = g.buzzedSeat ? `${g.buzzedSeat.emoji} ${g.buzzedSeat.name}` : 'Player';
          const timedOut = Boolean(g.submittedAnswer && g.submittedAnswer.timedOut);
          els.clueStatus.textContent = timedOut
            ? `⏱ Time's up for ${who}! Check the answer below and click ✓ Correct or ✕ Wrong.`
            : `🗳️ ${who} locked in! Check the answer below and click ✓ Correct or ✕ Wrong.`;
        } else if (g.phase === 'CLUE_REVEAL') {
          els.clueStatus.textContent = (g.lastOutcome && g.lastOutcome.headline) || 'Answer Revealed!';
        }
      }

      if (els.hintsBox) {
        const hints = g.revealedHints || [];
        const hideHints = hints.length === 0 || g.phase === 'CLUE_REVEAL' || g.phase === 'ANSWER_JUDGE';
        els.hintsBox.classList.toggle('hidden', hideHints);
        els.hintsBox.innerHTML = hideHints ? '' : hints.map((h) => (
          `<div class="bb-hint-pill">💡 Hint ${h.step}: ${escapeHtml(h.text)}</div>`
        )).join('');
      }

      if (els.submittedAnswerBox) {
        const sub = g.submittedAnswer;
        const showSub = Boolean(sub) && (g.phase === 'ANSWER_JUDGE' || (g.phase === 'CLUE_REVEAL' && sub.text));
        els.submittedAnswerBox.classList.toggle('hidden', !showSub);
        if (showSub) {
          const whoLabel = sub.seatName
            ? `${escapeHtml(sub.seatEmoji || '')} ${escapeHtml(sub.seatName)}`.trim()
            : (g.buzzedSeat ? `${escapeHtml(g.buzzedSeat.emoji)} ${escapeHtml(g.buzzedSeat.name)}` : 'Player');
          if (sub.timedOut || !sub.text) {
            els.submittedAnswerBox.innerHTML = `<strong>${whoLabel}:</strong> <em>No answer submitted (time expired)</em>`;
          } else {
            const hintTag = sub.localCorrect === true
              ? ' <span class="bb-auto-hint bb-auto-hint-yes">Auto-check: Match</span>'
              : (sub.localCorrect === false ? ' <span class="bb-auto-hint bb-auto-hint-no">Auto-check: Check closely</span>' : '');
            els.submittedAnswerBox.innerHTML = `<strong>${whoLabel} typed:</strong> &ldquo;${escapeHtml(sub.text)}&rdquo;${hintTag}`;
          }
        } else {
          els.submittedAnswerBox.innerHTML = '';
        }
      }

      if (els.revealAnswerBox) {
        const showRev = (g.phase === 'ANSWER_JUDGE' || g.phase === 'CLUE_REVEAL') && Boolean(g.activeClue.revealedAnswer);
        els.revealAnswerBox.classList.toggle('hidden', !showRev);
        els.revealAnswerBox.classList.toggle('bb-reveal-flash', g.phase === 'ANSWER_JUDGE' && showRev);
        if (showRev) {
          els.revealAnswerBox.textContent = `Answer: ${g.activeClue.revealedAnswer}`;
        }
      }
    }

    // Host Controls Bar (mcControlState — zero unrevealed answer spoilers)
    const mcGame = mc && mc.game;
    if (mcGame && els.mcBar) {
      if (els.mcOpenBuzzBtn) els.mcOpenBuzzBtn.classList.toggle('hidden', !mcGame.canOpenBuzz);
      if (els.mcJudgeCorrectBtn) els.mcJudgeCorrectBtn.classList.toggle('hidden', !mcGame.canJudge);
      if (els.mcJudgeWrongBtn) els.mcJudgeWrongBtn.classList.toggle('hidden', !mcGame.canJudge);
      if (els.mcRevealBtn) els.mcRevealBtn.classList.toggle('hidden', !mcGame.canRevealClue);
      if (els.mcBackBoardBtn) {
        els.mcBackBoardBtn.classList.toggle('hidden', !mcGame.canReturnToBoard);
        els.mcBackBoardBtn.textContent = `${mcGame.nextLabel || 'Back to Board'} →`;
      }
    }
  }

  function renderPlayerPhone({ pub, priv, seatId, els, escapeHtml }) {
    if (!priv || priv.gameId !== 'jeopardy') return;

    if (pub && pub.game && Array.isArray(pub.game.leaderboard) && els.scorePill) {
      const me = pub.game.leaderboard.find((e) => e.seatId === seatId);
      if (me) els.scorePill.textContent = `${me.score} pts`;
    }

    const isAirport = Boolean(pub && pub.topology === 'airport');
    if (els.airportStrip) els.airportStrip.classList.toggle('hidden', !isAirport);
    if (isAirport && pub && pub.game) {
      if (els.airportRound) els.airportRound.textContent = `${pub.game.cluesPlayed}/${pub.game.clueLimit} Clues`;
      if (els.airportStatus) els.airportStatus.textContent = pub.game.phase.replace(/_/g, ' ');
      if (els.airportSummary) {
        els.airportSummary.textContent = pub.game.activeClue && pub.game.activeClue.clue
          ? `${pub.game.activeClue.categoryName} ($${pub.game.activeClue.wager}): ${pub.game.activeClue.clue}`
          : `${pub.game.boardTitle} — ${pub.game.controlSeat ? `${pub.game.controlSeat.name} picks` : 'Pick a clue'}`;
      }
    }

    const mode = priv.screenMode;
    const isLookUp = mode === 'LOOK_UP';
    const isActiveBb = mode === 'BOARD_PICK' || mode === 'DOUBLE_J_WAGER' || mode === 'BUZZER' || mode === 'ANSWER_INPUT';

    if (els.wyrInputWrap) els.wyrInputWrap.classList.add('hidden');
    if (els.bbPhoneCard) els.bbPhoneCard.classList.toggle('hidden', !isActiveBb);
    if (els.lookUpWrap) els.lookUpWrap.classList.toggle('hidden', !isLookUp);
    if (els.statusWrap) els.statusWrap.classList.toggle('hidden', isActiveBb || isLookUp);

    if (isLookUp) {
      if (els.lookUpMsg) els.lookUpMsg.textContent = priv.message || 'Watch the big screen!';
      if (els.lookUpBadge) {
        if (priv.isHelper) {
          els.lookUpBadge.textContent = '📞 Co-op Helper (+50% Bonus!)';
          els.lookUpBadge.classList.remove('hidden');
        } else {
          els.lookUpBadge.classList.add('hidden');
        }
      }
      return;
    }

    if (!isActiveBb) {
      if (priv.phase === 'GAME_OVER') {
        if (els.statusHead) els.statusHead.textContent = `Finished #${priv.myRank || '-'}!`;
        if (els.statusBody) els.statusBody.textContent = `Final score: ${priv.myScore || 0} pts.`;
      } else {
        if (els.statusHead) els.statusHead.textContent = 'Buzzer Blitz';
        if (els.statusBody) els.statusBody.textContent = priv.message || 'Watch the board...';
      }
      return;
    }

    // Active Buzzer Blitz phone screens
    if (els.bbPhoneInstruction) els.bbPhoneInstruction.textContent = priv.instruction || '';
    renderCountdown(els.bbPhoneTimer, priv.phaseEndsAt);

    if (els.bbPhonePickWrap) els.bbPhonePickWrap.classList.toggle('hidden', mode !== 'BOARD_PICK');
    if (els.bbPhoneWagerWrap) els.bbPhoneWagerWrap.classList.toggle('hidden', mode !== 'DOUBLE_J_WAGER');
    if (els.bbPhoneBuzzerWrap) els.bbPhoneBuzzerWrap.classList.toggle('hidden', mode !== 'BUZZER');
    if (els.bbPhoneAnswerWrap) els.bbPhoneAnswerWrap.classList.toggle('hidden', mode !== 'ANSWER_INPUT');

    if (mode === 'BOARD_PICK' && els.bbPhonePickWrap) {
      const pickHtml = (priv.categories || []).map((cat) => (
        `<div class="bb-phone-cat">
          <div class="bb-phone-cat-name">${escapeHtml(cat.name)}</div>
          <div class="bb-phone-cat-row">
            ${cat.clues.map((c) => (
              c.used
                ? '<span class="bb-phone-cell-used">—</span>'
                : `<button type="button" class="bb-phone-cell" data-bb-pick-cat="${c.categoryIndex}" data-bb-pick-clue="${c.clueIndex}">$${c.value}</button>`
            )).join('')}
          </div>
        </div>`
      )).join('');
      if (els.bbPhonePickWrap.innerHTML !== pickHtml) els.bbPhonePickWrap.innerHTML = pickHtml;
    }

    if (mode === 'DOUBLE_J_WAGER' && priv.wagerBounds) {
      if (els.bbWagerInput) {
        els.bbWagerInput.min = String(priv.wagerBounds.min);
        els.bbWagerInput.max = String(priv.wagerBounds.max);
        if (!els.bbWagerInput.value || Number(els.bbWagerInput.value) < priv.wagerBounds.min || Number(els.bbWagerInput.value) > priv.wagerBounds.max) {
          els.bbWagerInput.value = String(Math.min(priv.wagerBounds.max, Math.max(priv.wagerBounds.min, 200)));
        }
      }
      if (els.bbWagerRangeHint) {
        els.bbWagerRangeHint.textContent = `Wager between ${priv.wagerBounds.min} and ${priv.wagerBounds.max} pts`;
      }
    }

    if (mode === 'BUZZER' && els.bbBuzzBtn) {
      const ready = Boolean(priv.buzzReady);
      els.bbBuzzBtn.classList.toggle('bb-buzz-ready', ready);
      els.bbBuzzBtn.classList.toggle('bb-buzz-wait', !ready);
      els.bbBuzzBtn.textContent = ready ? '⚡ BUZZ IN!' : 'WAIT FOR LIGHT...';
      els.bbBuzzBtn.dataset.buzzNonce = priv.buzzNonce || '';
    }

    if (mode === 'ANSWER_INPUT') {
      if (els.bbAnswerClue) els.bbAnswerClue.textContent = priv.clueText || '';
      if (els.bbHintBtn) {
        els.bbHintBtn.disabled = !priv.canUseHint;
        els.bbHintBtn.textContent = `💡 Hint (${(priv.lifelines && priv.lifelines.hints) || 0})`;
      }
      if (els.bbPhoneFriendBtn) {
        els.bbPhoneFriendBtn.disabled = !priv.canPhoneAFriend;
        els.bbPhoneFriendBtn.textContent = `📞 Phone-a-Friend (${(priv.lifelines && priv.lifelines.phoneAFriend) || 0})`;
      }
      if (els.bbPhoneHintsList) {
        const hints = priv.revealedHints || [];
        els.bbPhoneHintsList.classList.toggle('hidden', hints.length === 0);
        els.bbPhoneHintsList.innerHTML = hints.map((h) => (
          `<div class="bb-hint-pill">💡 Hint ${h.step}: ${escapeHtml(h.text)}</div>`
        )).join('');
      }
    }
  }

  return {
    renderHostBoard,
    renderPlayerPhone,
  };
}));
