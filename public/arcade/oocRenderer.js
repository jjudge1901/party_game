/* ============================================================
   Double J's Arcade — Out of Context TV & Phone Renderer (T7)
   UMD module shared by /arcade (arcade.js) and tests.
   Zero inline event handlers; all user/card strings escaped.
   ============================================================ */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OocRenderer = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function formatPromptHtml(promptText, escapeHtml) {
    const escaped = escapeHtml(promptText || '');
    return escaped.replace(/___/g, '<span class="ooc-blank">______</span>');
  }

  function renderOocBoard({ pub, mc, els, escapeHtml, renderCountdownBadge }) {
    const g = pub && pub.game;
    if (!g) return;

    if (els.categoryBadge) {
      els.categoryBadge.textContent = g.isDoubleJ ? '🪙 JJ 2× BONUS' : 'Out of Context';
      els.categoryBadge.classList.toggle('ooc-jj-badge', Boolean(g.isDoubleJ));
    }
    if (els.roundBadge) els.roundBadge.textContent = `Round ${g.roundNumber} / ${g.totalRounds}`;
    if (els.progressBadge) {
      if (g.phase === 'SUBMIT_CARDS') {
        els.progressBadge.textContent = `${g.lockedCount} / ${g.totalSubmitters} Cards In`;
      } else if (g.phase === 'JUDGE_PICK') {
        els.progressBadge.textContent = g.mode === 'crowd_vote'
          ? `${g.crowdVoteCount} / ${g.totalSeats} Voted`
          : (g.judgeSeat ? `Judge: ${g.judgeSeat.name}` : 'Judging');
      } else {
        els.progressBadge.textContent = 'Round Reveal';
      }
    }
    if (typeof renderCountdownBadge === 'function') {
      renderCountdownBadge(els.timerBadge, g.phaseEndsAt);
    }

    if (els.spotlightBanner) {
      if (g.isDoubleJ) {
        const judgeNote = g.judgeSeat ? ` · Judge: ${g.judgeSeat.emoji} ${g.judgeSeat.name}` : '';
        els.spotlightBanner.textContent = `🪙 JJ 2× BONUS ROUND — DOUBLE POINTS!${judgeNote}`;
        els.spotlightBanner.classList.remove('hidden');
      } else if (g.mode === 'judge_pick' && g.judgeSeat) {
        els.spotlightBanner.textContent = `⚖️ ROUND JUDGE: ${g.judgeSeat.emoji} ${g.judgeSeat.name}`;
        els.spotlightBanner.classList.remove('hidden');
      } else {
        els.spotlightBanner.classList.add('hidden');
      }
    }

    if (els.promptCard) {
      els.promptCard.innerHTML = formatPromptHtml(g.prompt ? g.prompt.text : '', escapeHtml);
    }
    if (els.pickCountPill) {
      const pickCount = g.prompt && g.prompt.pickCount === 2 ? 2 : 1;
      els.pickCountPill.textContent = pickCount === 2 ? 'PICK 2 CARDS' : 'PICK 1 CARD';
      els.pickCountPill.classList.toggle('hidden', g.phase === 'ROUND_REVEAL');
    }

    const formatEntryHtml = (entry) => {
      const promptText = g.prompt && g.prompt.text ? String(g.prompt.text) : '';
      if (Array.isArray(entry.cards) && entry.cards.length > 0 && promptText.includes('___')) {
        let idx = 0;
        return escapeHtml(promptText).replace(/___/g, () => {
          const card = entry.cards[idx];
          idx += 1;
          const cardText = card && typeof card === 'object' ? card.text : card;
          return `<mark class="ooc-fill-highlight">${escapeHtml(cardText || '___')}</mark>`;
        });
      }
      return escapeHtml(entry.filledText);
    };

    if (els.entriesGrid) {
      if (g.phase === 'JUDGE_PICK' && Array.isArray(g.entries)) {
        els.entriesGrid.innerHTML = g.entries.map((entry, idx) => (
          `<div class="ooc-entry-card glass-panel-strong">
            <div class="ooc-entry-label">ENTRY #${idx + 1}</div>
            <p class="ooc-entry-text">${formatEntryHtml(entry)}</p>
          </div>`
        )).join('');
        els.entriesGrid.classList.remove('hidden');
      } else if (g.phase === 'ROUND_REVEAL' && g.reveal && Array.isArray(g.reveal.entries)) {
        els.entriesGrid.innerHTML = g.reveal.entries.map((entry) => (
          `<div class="ooc-entry-card glass-panel-strong${entry.isWinner ? ' ooc-entry-winner' : ''}">
            <div class="ooc-entry-label">${entry.isWinner ? '🏆 WINNER · ' : ''}${escapeHtml(entry.authorEmoji)} ${escapeHtml(entry.authorName)}${entry.votes ? ` (${entry.votes} votes)` : ''}</div>
            <p class="ooc-entry-text">${formatEntryHtml(entry)}</p>
          </div>`
        )).join('');
        els.entriesGrid.classList.remove('hidden');
      } else {
        els.entriesGrid.innerHTML = '';
        els.entriesGrid.classList.add('hidden');
      }
    }

    const isReveal = Boolean(g.phase === 'ROUND_REVEAL' && g.reveal);
    if (els.revealCallout) els.revealCallout.classList.toggle('hidden', !isReveal);
    if (isReveal) {
      if (els.revealHeadline) els.revealHeadline.textContent = g.reveal.headline;
      if (els.revealTip) {
        els.revealTip.textContent = g.reveal.isDoubleJ
          ? 'JJ 2× Bonus applied — double points awarded this round!'
          : 'Ready for the next Out of Context prompt?';
      }
    }

    if (mc && mc.game) {
      if (els.revealBtn) {
        els.revealBtn.classList.toggle('hidden', !mc.game.canRevealNow);
        els.revealBtn.textContent = mc.game.revealLabel || 'Reveal Early';
      }
      if (els.nextBtn) {
        els.nextBtn.classList.toggle('hidden', !mc.game.canAdvance);
        els.nextBtn.textContent = `${mc.game.nextLabel} →`;
      }
    }
  }

  function renderOocPhone({ pub, priv, seatId, selectedCardIds = [], els, escapeHtml, renderCountdownBadge }) {
    if (!priv) return;

    if (pub && pub.game && Array.isArray(pub.game.leaderboard) && els.scorePill) {
      const me = pub.game.leaderboard.find((entry) => entry.seatId === seatId);
      if (me) els.scorePill.textContent = `${me.score} pts`;
    }

    const isAirport = Boolean(pub && pub.topology === 'airport');
    if (els.airportStrip) els.airportStrip.classList.toggle('hidden', !isAirport);
    if (isAirport && pub && pub.game) {
      if (els.airportRound) els.airportRound.textContent = `Round ${pub.game.roundNumber}/${pub.game.totalRounds}`;
      if (els.airportStatus) els.airportStatus.textContent = pub.game.isDoubleJ ? '🪙 JJ 2×' : pub.game.phase;
      if (els.airportSummary) {
        els.airportSummary.textContent = pub.game.reveal
          ? pub.game.reveal.headline
          : (pub.game.prompt ? pub.game.prompt.text : 'Out of Context');
      }
    }

    const isHandInput = priv.screenMode === 'INPUT';
    const isJudgeInput = priv.screenMode === 'JUDGE';
    const isLookUp = priv.screenMode === 'LOOK_UP';

    if (els.wyrInputWrap) els.wyrInputWrap.classList.add('hidden');
    if (els.oocInputWrap) els.oocInputWrap.classList.toggle('hidden', !(isHandInput || isJudgeInput));
    if (els.lookUpWrap) els.lookUpWrap.classList.toggle('hidden', !isLookUp);
    if (els.statusWrap) els.statusWrap.classList.toggle('hidden', isHandInput || isJudgeInput || isLookUp);

    if (isHandInput) {
      if (els.oocInstruction) els.oocInstruction.textContent = priv.instruction || 'Pick your card!';
      if (els.oocPromptPreview) els.oocPromptPreview.textContent = priv.promptText || '';
      if (typeof renderCountdownBadge === 'function') renderCountdownBadge(els.oocTimerBadge, priv.phaseEndsAt);

      const pickCount = priv.pickCount === 2 ? 2 : 1;
      const hand = Array.isArray(priv.hand) ? priv.hand : [];
      if (els.oocCardList) {
        const renderKey = `INPUT:${hand.map((c) => c.id).join(',')}`;
        const canMemo = Boolean(els.oocCardList.dataset && typeof els.oocCardList.querySelectorAll === 'function');
        if (!canMemo || els.oocCardList.dataset.renderKey !== renderKey) {
          els.oocCardList.innerHTML = hand.map((card) => {
            const orderIdx = selectedCardIds.indexOf(card.id);
            const isSelected = orderIdx !== -1;
            return `<button type="button" class="ooc-hand-card${isSelected ? ' selected' : ''}" data-ooc-card="${escapeHtml(card.id)}"><span class="ooc-pick-order${isSelected ? '' : ' hidden'}">${isSelected ? `#${orderIdx + 1}` : ''}</span><span>${escapeHtml(card.text)}</span></button>`;
          }).join('');
          if (canMemo) els.oocCardList.dataset.renderKey = renderKey;
        } else {
          for (const btn of els.oocCardList.querySelectorAll('[data-ooc-card]')) {
            const orderIdx = selectedCardIds.indexOf(btn.dataset && btn.dataset.oocCard);
            const isSelected = orderIdx !== -1;
            btn.classList.toggle('selected', isSelected);
            const badge = typeof btn.querySelector === 'function' ? btn.querySelector('.ooc-pick-order') : null;
            if (badge) {
              badge.textContent = isSelected ? `#${orderIdx + 1}` : '';
              badge.classList.toggle('hidden', !isSelected);
            }
          }
        }
      }
      if (els.oocSubmitBtn) {
        els.oocSubmitBtn.classList.remove('hidden');
        els.oocSubmitBtn.disabled = selectedCardIds.length !== pickCount;
        els.oocSubmitBtn.textContent = pickCount === 2
          ? `Submit 2 Cards (${selectedCardIds.length}/2)`
          : 'Submit Card';
      }
      return;
    }

    if (isJudgeInput) {
      if (els.oocInstruction) els.oocInstruction.textContent = priv.instruction || 'Pick the winner!';
      if (els.oocPromptPreview) els.oocPromptPreview.textContent = priv.promptText || '';
      if (typeof renderCountdownBadge === 'function') renderCountdownBadge(els.oocTimerBadge, priv.phaseEndsAt);

      const entries = Array.isArray(priv.entries) ? priv.entries : [];
      if (els.oocCardList) {
        const renderKey = `JUDGE:${entries.map((e) => `${e.entryId}:${e.isOwn ? 1 : 0}`).join(',')}`;
        if (!els.oocCardList.dataset || els.oocCardList.dataset.renderKey !== renderKey) {
          els.oocCardList.innerHTML = entries.map((entry, idx) => (
            `<button type="button" class="ooc-hand-card ooc-judge-btn" data-ooc-entry="${escapeHtml(entry.entryId)}" ${entry.isOwn ? 'disabled' : ''}>
              <span class="ooc-pick-order">#${idx + 1}</span>
              <span>${escapeHtml(entry.filledText)}${entry.isOwn ? ' (Your card)' : ''}</span>
            </button>`
          )).join('');
          if (els.oocCardList.dataset) els.oocCardList.dataset.renderKey = renderKey;
        }
      }
      if (els.oocSubmitBtn) els.oocSubmitBtn.classList.add('hidden');
      return;
    }

    if (typeof renderCountdownBadge === 'function') renderCountdownBadge(els.oocTimerBadge, null);

    if (isLookUp) {
      if (els.lookUpMsg) {
        const cleanMsg = String(priv.message || 'Watch the shared screen!').replace(/^LOOK UP!\s*/i, '');
        els.lookUpMsg.textContent = cleanMsg || 'Watch the shared screen!';
      }
      if (els.lookUpBadge) {
        if (priv.myPointsEarned) {
          els.lookUpBadge.textContent = `+${priv.myPointsEarned} pts${priv.isDoubleJ ? ' (JJ 2×!)' : '!'}`;
          els.lookUpBadge.classList.remove('hidden');
        } else if (Array.isArray(priv.mySubmittedCards) && priv.mySubmittedCards.length > 0) {
          els.lookUpBadge.textContent = 'Cards Locked ✓';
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
    } else if (priv.phase === 'ROUND_REVEAL') {
      if (els.statusHead) els.statusHead.textContent = priv.myPointsEarned ? `+${priv.myPointsEarned} pts!` : 'Round Revealed!';
      if (els.statusBody) els.statusBody.textContent = priv.message || 'Next prompt coming up.';
    } else {
      if (els.statusHead) els.statusHead.textContent = 'Connected ✓';
      if (els.statusBody) els.statusBody.textContent = priv.message || 'Waiting for the room...';
    }
  }

  return {
    formatPromptHtml,
    renderOocBoard,
    renderOocPhone,
  };
}));
