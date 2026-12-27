/* ============================================================
   GameArcade — Player Phone Rubber-Band Lifeline Bar (T3)
   Self-contained floating UI for Graduated Hints & Co-op
   Phone-a-Friend (+50% helper bonus, zero point tax).
   ============================================================ */
(function () {
  'use strict';

  let attached = false;

  function mountLifelineBar(socket) {
    if (attached || !socket || typeof EVENTS === 'undefined') return;
    attached = true;

    const state = {
      wallet: { hints: 0, phoneAFriend: 0 },
      roster: [],
      questionActive: false,
      hintUsedSteps: 0,
      hintPending: false,
      phoneUsedThisQuestion: false,
    };
    let hintPendingTimer = null;

    function clearHintPending() {
      state.hintPending = false;
      clearTimeout(hintPendingTimer);
      hintPendingTimer = null;
    }

    const bar = document.createElement('div');
    bar.id = 'lifelineBar';
    bar.className = 'lifeline-bar hidden';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Lifelines');

    const hintBanner = document.createElement('div');
    hintBanner.id = 'lifelineHintBanner';
    hintBanner.className = 'lifeline-hint-banner hidden';
    hintBanner.setAttribute('role', 'status');
    hintBanner.setAttribute('aria-live', 'polite');

    const helperPicker = document.createElement('div');
    helperPicker.id = 'lifelineHelperPicker';
    helperPicker.className = 'lifeline-helper-picker hidden';

    const btnRow = document.createElement('div');
    btnRow.className = 'lifeline-btn-row';

    const hintBtn = document.createElement('button');
    hintBtn.type = 'button';
    hintBtn.id = 'lifelineHintBtn';
    hintBtn.className = 'lifeline-btn lifeline-btn-hint';

    const phoneBtn = document.createElement('button');
    phoneBtn.type = 'button';
    phoneBtn.id = 'lifelinePhoneBtn';
    phoneBtn.className = 'lifeline-btn lifeline-btn-phone';

    const toast = document.createElement('div');
    toast.id = 'lifelineToast';
    toast.className = 'lifeline-toast hidden';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');

    btnRow.appendChild(hintBtn);
    btnRow.appendChild(phoneBtn);
    bar.appendChild(hintBanner);
    bar.appendChild(helperPicker);
    bar.appendChild(btnRow);
    document.body.appendChild(bar);
    document.body.appendChild(toast);

    function showToast(text) {
      toast.textContent = text;
      toast.classList.remove('hidden');
      clearTimeout(showToast._t);
      showToast._t = setTimeout(function () { toast.classList.add('hidden'); }, 4200);
    }

    function renderBar() {
      const hintVisible = !hintBanner.classList.contains('hidden');
      const hasAny = (state.wallet.hints || 0) > 0 || (state.wallet.phoneAFriend || 0) > 0 || hintVisible;
      bar.classList.toggle('hidden', !state.questionActive || !hasAny);
      hintBtn.textContent = '💡 Hint (' + (state.wallet.hints || 0) + ')';
      hintBtn.disabled = state.hintPending || (state.wallet.hints || 0) <= 0 || state.hintUsedSteps >= 2;
      hintBtn.setAttribute('aria-busy', state.hintPending ? 'true' : 'false');

      phoneBtn.textContent = '📞 Co-op Friend (' + (state.wallet.phoneAFriend || 0) + ')';
      phoneBtn.disabled = (state.wallet.phoneAFriend || 0) <= 0 || state.phoneUsedThisQuestion;
    }

    hintBtn.addEventListener('click', function () {
      if (hintBtn.disabled || state.hintPending) return;
      // L8: In-flight lock prevents accidental double-tap from consuming two Hint tokens.
      state.hintPending = true;
      renderBar();
      clearTimeout(hintPendingTimer);
      hintPendingTimer = setTimeout(function () {
        state.hintPending = false;
        hintPendingTimer = null;
        renderBar();
      }, 4000);
      socket.emit(EVENTS.PLAYER_USE_HINT);
    });

    phoneBtn.addEventListener('click', function () {
      if (phoneBtn.disabled) return;
      const others = state.roster.filter(function (p) { return p.id !== socket.id; });
      if (others.length === 0) {
        showToast('Need another connected player for Co-op Phone-a-Friend!');
        return;
      }
      helperPicker.textContent = '';
      const heading = document.createElement('div');
      heading.className = 'lifeline-helper-title';
      heading.textContent = 'Pick a teammate (+50% helper bonus if right, 0 pt cost):';
      helperPicker.appendChild(heading);

      const chipRow = document.createElement('div');
      chipRow.className = 'lifeline-helper-chips';
      others.forEach(function (p) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'lifeline-helper-chip';
        b.textContent = (p.emoji || '🎮') + ' ' + p.name;
        b.addEventListener('click', function () {
          helperPicker.classList.add('hidden');
          socket.emit(EVENTS.PLAYER_PHONE_FRIEND, { helperId: p.id });
        });
        chipRow.appendChild(b);
      });
      helperPicker.appendChild(chipRow);
      helperPicker.classList.remove('hidden');
    });

    socket.on(EVENTS.LOBBY_UPDATE, function (data) {
      if (data && Array.isArray(data.players)) {
        state.roster = data.players;
      }
    });

    socket.on(EVENTS.PLAYER_LEFT, function (data) {
      const leftId = data && (data.playerId || data.id);
      if (!leftId) return;
      state.roster = state.roster.filter(function (p) { return p.id !== leftId; });
      helperPicker.classList.add('hidden');
    });

    socket.on(EVENTS.GAME_LIFELINE_UPDATE, function (data) {
      if (!data || !data.wallet) return;
      state.wallet = data.wallet;
      if (data.replenished) {
        const parts = [];
        if (data.replenished.hintsAdded) parts.push('+' + data.replenished.hintsAdded + ' Hint');
        if (data.replenished.phoneAFriendAdded) parts.push('+' + data.replenished.phoneAFriendAdded + ' Co-op Phone-a-Friend');
        if (parts.length > 0) showToast('🏁 Rubber-Band Refill: ' + parts.join(' & ') + '!');
      }
      renderBar();
    });

    const UNSUPPORTED_LIFELINE_ROUNDS = { closeCall: true, grabBag: true };

    socket.on(EVENTS.GAME_QUESTION_PLAYER, function (data) {
      clearHintPending();
      const roundType = data && data.roundType;
      const inputType = data && data.inputType;
      const supported = !UNSUPPORTED_LIFELINE_ROUNDS[roundType] && !UNSUPPORTED_LIFELINE_ROUNDS[inputType];
      state.questionActive = supported;
      state.hintUsedSteps = 0;
      state.phoneUsedThisQuestion = false;
      hintBanner.classList.add('hidden');
      helperPicker.classList.add('hidden');
      renderBar();
    });

    socket.on(EVENTS.GAME_HINT_GRANTED, function (data) {
      clearHintPending();
      if (!data) return;
      state.hintUsedSteps = data.step || (state.hintUsedSteps + 1);
      if (data.wallet) state.wallet = data.wallet;
      hintBanner.textContent = '💡 Hint ' + state.hintUsedSteps + ': ' + (data.hintText || '');
      hintBanner.classList.remove('hidden');

      if (Number.isInteger(data.eliminatedOptionIndex)) {
        const answerArea = document.getElementById('answerArea');
        const elimBtn = answerArea
          ? answerArea.querySelector('button[data-index="' + data.eliminatedOptionIndex + '"]')
          : null;
        if (elimBtn) {
          elimBtn.disabled = true;
          elimBtn.classList.add('lifeline-eliminated');
        }
      }
      renderBar();
    });

    socket.on(EVENTS.GAME_PHONE_FRIEND_ACTIVE, function (data) {
      if (!data) return;
      if (data.callerId === socket.id) {
        state.phoneUsedThisQuestion = true;
        renderBar();
      }
      showToast('📞 ' + data.callerName + ' called ' + data.helperName + ' (' + data.durationSeconds + 's co-op consult!)');
    });

    socket.on(EVENTS.GAME_ANSWER_REVEAL, function (data) {
      if (!data || !Array.isArray(data.helperBonuses)) return;
      for (let i = 0; i < data.helperBonuses.length; i += 1) {
        const bonus = data.helperBonuses[i];
        if (bonus && bonus.helperId === socket.id) {
          showToast('🤝 Co-op Helper Bonus: +' + bonus.bonusPoints + ' pts for helping ' + bonus.callerName + '!');
        }
      }
    });

    function hideBar() {
      clearHintPending();
      state.questionActive = false;
      hintBanner.classList.add('hidden');
      helperPicker.classList.add('hidden');
      bar.classList.add('hidden');
    }

    if (EVENTS.GAME_ERROR) {
      socket.on(EVENTS.GAME_ERROR, function () {
        if (state.hintPending) {
          clearHintPending();
          renderBar();
        }
      });
    }

    if (EVENTS.GAME_WAITING) socket.on(EVENTS.GAME_WAITING, hideBar);
    socket.on(EVENTS.GAME_ANSWER_RESULT, hideBar);
    socket.on(EVENTS.GAME_ROUND_RESULTS_PLAYER, hideBar);
    socket.on(EVENTS.GAME_OVER_PLAYER, hideBar);
    socket.on(EVENTS.RETURN_TO_LOBBY, hideBar);
  }

  function initLifelineBar() {
    if (window.__wwPlayerSocket) {
      mountLifelineBar(window.__wwPlayerSocket);
      return;
    }
    window.addEventListener('ww:player-socket-ready', function (ev) {
      const sock = (ev && ev.detail && ev.detail.socket) || window.__wwPlayerSocket;
      mountLifelineBar(sock);
    }, { once: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initLifelineBar);
  } else {
    initLifelineBar();
  }
})();
