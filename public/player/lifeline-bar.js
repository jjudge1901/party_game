/* ============================================================
   GameArcade — Player Phone Rubber-Band Lifeline Bar (T3)
   Self-contained floating UI for Graduated Hints & Co-op
   Phone-a-Friend (+50% helper bonus, zero point tax).
   ============================================================ */
(function () {
  'use strict';

  function attachLifelineBar() {
    const socket = window.__wwPlayerSocket;
    if (!socket || typeof EVENTS === 'undefined') {
      setTimeout(attachLifelineBar, 150);
      return;
    }

    const state = {
      wallet: { hints: 0, phoneAFriend: 0 },
      roster: [],
      questionActive: false,
      hintUsedSteps: 0,
      phoneUsedThisQuestion: false,
    };

    // Build compact floating bar without inline styles in HTML
    const bar = document.createElement('div');
    bar.id = 'lifelineBar';
    bar.className = 'hidden';
    bar.style.cssText = 'position:fixed;bottom:10px;left:50%;transform:translateX(-50%);z-index:900;display:flex;flex-direction:column;align-items:center;gap:6px;width:min(94vw,420px);pointer-events:none;';

    const hintBanner = document.createElement('div');
    hintBanner.id = 'lifelineHintBanner';
    hintBanner.style.cssText = 'display:none;width:100%;padding:8px 12px;border-radius:10px;background:rgba(15,23,42,0.95);border:1px solid rgba(56,189,248,0.6);color:#e0f2fe;font-size:0.86rem;font-weight:600;text-align:center;pointer-events:auto;';

    const helperPicker = document.createElement('div');
    helperPicker.id = 'lifelineHelperPicker';
    helperPicker.style.cssText = 'display:none;width:100%;padding:8px 10px;border-radius:12px;background:rgba(15,23,42,0.96);border:1px solid rgba(250,204,21,0.55);color:#fef9c3;font-size:0.84rem;pointer-events:auto;';

    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:8px;justify-content:center;width:100%;pointer-events:auto;';

    const hintBtn = document.createElement('button');
    hintBtn.type = 'button';
    hintBtn.id = 'lifelineHintBtn';
    hintBtn.style.cssText = 'flex:1;padding:8px 10px;border-radius:999px;border:1px solid rgba(56,189,248,0.55);background:rgba(2,132,199,0.28);color:#e0f2fe;font-weight:700;font-size:0.85rem;cursor:pointer;';

    const phoneBtn = document.createElement('button');
    phoneBtn.type = 'button';
    phoneBtn.id = 'lifelinePhoneBtn';
    phoneBtn.style.cssText = 'flex:1;padding:8px 10px;border-radius:999px;border:1px solid rgba(250,204,21,0.55);background:rgba(202,138,4,0.28);color:#fef08a;font-weight:700;font-size:0.85rem;cursor:pointer;';

    const toast = document.createElement('div');
    toast.id = 'lifelineToast';
    toast.style.cssText = 'position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:950;display:none;padding:9px 16px;border-radius:999px;background:rgba(22,163,74,0.94);color:#ffffff;font-weight:700;font-size:0.88rem;box-shadow:0 8px 24px rgba(0,0,0,0.4);text-align:center;';

    btnRow.appendChild(hintBtn);
    btnRow.appendChild(phoneBtn);
    bar.appendChild(hintBanner);
    bar.appendChild(helperPicker);
    bar.appendChild(btnRow);
    document.body.appendChild(bar);
    document.body.appendChild(toast);

    function showToast(text) {
      toast.textContent = text;
      toast.style.display = 'block';
      clearTimeout(showToast._t);
      showToast._t = setTimeout(function () { toast.style.display = 'none'; }, 4200);
    }

    function renderBar() {
      const hasAny = (state.wallet.hints || 0) > 0 || (state.wallet.phoneAFriend || 0) > 0 || hintBanner.style.display === 'block';
      bar.classList.toggle('hidden', !state.questionActive || !hasAny);
      hintBtn.textContent = '💡 Hint (' + (state.wallet.hints || 0) + ')';
      hintBtn.disabled = (state.wallet.hints || 0) <= 0 || state.hintUsedSteps >= 2;
      hintBtn.style.opacity = hintBtn.disabled ? '0.45' : '1';

      phoneBtn.textContent = '📞 Co-op Friend (' + (state.wallet.phoneAFriend || 0) + ')';
      phoneBtn.disabled = (state.wallet.phoneAFriend || 0) <= 0 || state.phoneUsedThisQuestion;
      phoneBtn.style.opacity = phoneBtn.disabled ? '0.45' : '1';
    }

    hintBtn.addEventListener('click', function () {
      if (hintBtn.disabled) return;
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
      heading.textContent = 'Pick a teammate (+50% helper bonus if right, 0 pt cost):';
      heading.style.marginBottom = '6px';
      helperPicker.appendChild(heading);

      const chipRow = document.createElement('div');
      chipRow.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;justify-content:center;';
      others.forEach(function (p) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = (p.emoji || '🎮') + ' ' + p.name;
        b.style.cssText = 'padding:5px 10px;border-radius:999px;border:1px solid rgba(255,255,255,0.25);background:rgba(255,255,255,0.1);color:#fff;font-weight:600;cursor:pointer;';
        b.addEventListener('click', function () {
          helperPicker.style.display = 'none';
          socket.emit(EVENTS.PLAYER_PHONE_FRIEND, { helperId: p.id });
        });
        chipRow.appendChild(b);
      });
      helperPicker.appendChild(chipRow);
      helperPicker.style.display = 'block';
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
      helperPicker.style.display = 'none';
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

    socket.on(EVENTS.GAME_QUESTION_PLAYER, function () {
      state.questionActive = true;
      state.hintUsedSteps = 0;
      state.phoneUsedThisQuestion = false;
      hintBanner.style.display = 'none';
      helperPicker.style.display = 'none';
      renderBar();
    });

    socket.on(EVENTS.GAME_HINT_GRANTED, function (data) {
      if (!data) return;
      state.hintUsedSteps = data.step || (state.hintUsedSteps + 1);
      if (data.wallet) state.wallet = data.wallet;
      hintBanner.textContent = '💡 Hint ' + state.hintUsedSteps + ': ' + (data.hintText || '');
      hintBanner.style.display = 'block';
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

    function hideBar() {
      state.questionActive = false;
      hintBanner.style.display = 'none';
      helperPicker.style.display = 'none';
      bar.classList.add('hidden');
    }

    socket.on(EVENTS.GAME_ANSWER_RESULT, hideBar);
    socket.on(EVENTS.GAME_ROUND_RESULTS_PLAYER, hideBar);
    socket.on(EVENTS.GAME_OVER_PLAYER, hideBar);
    socket.on(EVENTS.RETURN_TO_LOBBY, hideBar);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', attachLifelineBar);
  } else {
    attachLifelineBar();
  }
})();
