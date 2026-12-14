/**
 * KahootBattle (Feature #8 — Top Priority):
 * Живой соревновательный режим в стиле Kahoot по 4-значному PIN-коду или ссылке:
 * - Лобби ожидания одногруппников
 * - Таймер обратного отсчёта на каждый вопрос (очки от 500 до 1000 за скорость + бонус за комбо-серию 🔥)
 * - Промежуточный экран после КАЖДОГО вопроса: правильный ответ, заработанные очки и текущая таблица лидеров
 * - Финальный пьедестал победителей 🥇🥈🥉 и медаль «👑 Чемпион Баттла»
 */

(function (global) {
  "use strict";

  const KAHOOT_SHAPES = ["▲", "◆", "●", "■", "★"];
  const KAHOOT_COLORS = ["kahoot-opt-0", "kahoot-opt-1", "kahoot-opt-2", "kahoot-opt-3", "kahoot-opt-4"];
  const LETTERS = ["A", "B", "C", "D", "E"];

  let activeRoom = null;
  let serverTimeOffsetMs = 0; // serverNow - Date.now()
  let pollIntervalId = null;
  let timerTickId = null;
  let currentContainer = null;
  let recordedWinForPin = null;
  let submittingAnswer = false;

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function shuffleArray(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function stopTimers() {
    if (pollIntervalId) {
      clearInterval(pollIntervalId);
      pollIntervalId = null;
    }
    if (timerTickId) {
      clearInterval(timerTickId);
      timerTickId = null;
    }
  }

  function leaveRoom() {
    stopTimers();
    activeRoom = null;
    submittingAnswer = false;
    // Очищаем ?pin= из адресной строки, если он там был
    if (window.history && location.search.includes("pin=")) {
      window.history.replaceState({}, "", location.pathname);
    }
  }

  function syncRoomState(resp, onToast) {
    if (!resp || !resp.room) return;
    if (resp.serverNow) {
      serverTimeOffsetMs = resp.serverNow - Date.now();
    }
    const prevStatus = activeRoom?.status;
    const prevQ = activeRoom?.currentQ;
    const prevPlayerCount = activeRoom ? Object.keys(activeRoom.players || {}).length : 0;

    activeRoom = resp.room;

    const nextPlayerCount = Object.keys(activeRoom.players || {}).length;
    const myId = global.ExamStats.getMyProfile().studentId;
    const prevAnswered =
      activeRoom.status === "question"
        ? Object.values(activeRoom.players || {}).filter((p) => p.answers?.[activeRoom.currentQ]).length
        : 0;

    // Перерисовываем при смене фазы раунда, вопроса или состава игроков
    if (
      currentContainer &&
      (prevStatus !== activeRoom.status ||
        prevQ !== activeRoom.currentQ ||
        prevPlayerCount !== nextPlayerCount ||
        activeRoom.status === "lobby" ||
        activeRoom.status === "scoreboard")
    ) {
      renderActiveRoom(currentContainer, onToast);
    } else if (currentContainer && activeRoom.status === "question") {
      const answeredEl = document.getElementById("kahootAnsweredCounter");
      if (answeredEl) {
        answeredEl.textContent = `Ответили: ${prevAnswered} / ${nextPlayerCount}`;
      }
    }

    // Если игра завершилась и я занял 1 место — фиксируем ачивку Чемпиона Kahoot
    if (
      activeRoom.status === "finished" &&
      recordedWinForPin !== activeRoom.pin
    ) {
      recordedWinForPin = activeRoom.pin;
      const sorted = getSortedPlayers(activeRoom);
      const me = activeRoom.players?.[myId];
      if (me && sorted.length > 0) {
        const isWinner = sorted[0].id === myId && me.score > 0;
        const correctCnt = Object.values(me.answers || {}).filter((a) => a.correct).length;
        const totalQs = activeRoom.questions.length;
        global.ExamStats.recordAttempt({
          testId: activeRoom.testId,
          subject: activeRoom.subject,
          testType: "closed",
          modeLabel: `🎮 Kahoot #${activeRoom.pin} (${me.score} очк.)`,
          isKahootWin: isWinner,
          score: correctCnt,
          maxScore: totalQs,
          correctCount: correctCnt,
          totalQuestions: totalQs
        }).catch(() => {});
      }
    }
  }

  function startRoomPolling(onToast) {
    stopTimers();
    if (!activeRoom) return;

    pollIntervalId = setInterval(async () => {
      if (!activeRoom || !currentContainer || !document.body.contains(currentContainer)) {
        stopTimers();
        return;
      }
      if (activeRoom.status === "finished") {
        stopTimers();
        return;
      }
      try {
        const resp = await global.ExamStats.kahootPollRoom(activeRoom.pin);
        if (resp && resp.room) {
          syncRoomState(resp, onToast);
        }
      } catch (_) {}
    }, 1700);

    // Плавный локальный тикер таймера (10 раз в секунду) во время фазы вопроса
    timerTickId = setInterval(() => {
      if (!activeRoom || activeRoom.status !== "question") return;
      const bar = document.getElementById("kahootTimerBarFill");
      const numEl = document.getElementById("kahootTimerSecLeft");
      if (!bar && !numEl) return;

      const limitMs = (Number(activeRoom.timePerQ) || 20) * 1000;
      const nowServer = Date.now() + serverTimeOffsetMs;
      const elapsed = Math.max(0, nowServer - (activeRoom.questionStartedAt || nowServer));
      const leftMs = Math.max(0, limitMs - elapsed);
      const pct = Math.max(0, Math.min(100, (leftMs / limitMs) * 100));

      if (bar) bar.style.width = `${pct}%`;
      if (numEl) numEl.textContent = `${Math.ceil(leftMs / 1000)} с`;
    }, 100);
  }

  function getSortedPlayers(room) {
    return Object.values(room?.players || {}).sort(
      (a, b) => (b.score || 0) - (a.score || 0) || (a.name || "").localeCompare(b.name || "", "ru")
    );
  }

  // ==================== РЕНДЕР ХАБА KAHOOT (ВХОД ПО PIN ИЛИ СОЗДАНИЕ КОМНАТЫ) ====================

  function renderKahootRoot(container, closedSummaries, preselectTestId, onToast) {
    currentContainer = container;

    if (activeRoom) {
      renderActiveRoom(container, onToast);
      startRoomPolling(onToast);
      return;
    }

    stopTimers();

    container.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🎮 Kahoot-Баттл группы</h1>
          <p class="page-desc">Соревнуйтесь с одногруппниками в реальном времени на таймер: зарабатывайте до 1000 очков за скорость + бонусы за серию ответов подряд!</p>
        </div>
      </div>

      <div class="plaque-grid">
        <!-- Вход по PIN-коду -->
        <div class="card" style="border-top: 4px solid var(--open-accent);">
          <h2 style="margin-bottom: 8px;">🔑 Войти в комнату по PIN-коду</h2>
          <p class="muted-text" style="margin-bottom: 16px;">
            Введите 4-значный PIN-код, который скинул ведущий в чат группы:
          </p>
          <form id="kahootJoinForm" style="display:flex; gap:10px; flex-wrap:wrap;">
            <input
              type="text"
              id="kahootPinInput"
              class="input-control"
              placeholder="PIN (напр. 4829)"
              maxlength="6"
              inputmode="numeric"
              style="font-size:1.25rem; font-weight:800; letter-spacing:0.15em; text-align:center; max-width:190px;"
              required
            />
            <button type="submit" class="btn btn-open btn-lg" id="kahootJoinBtn">
              🚀 Войти в игру
            </button>
          </form>
        </div>

        <!-- Создание новой комнаты -->
        <div class="card" style="border-top: 4px solid var(--primary);">
          <h2 style="margin-bottom: 8px;">👑 Создать новую комнату</h2>
          <p class="muted-text" style="margin-bottom: 16px;">
            Выберите предмет, создайте игру и отправьте PIN-код или ссылку друзьям (можно тренироваться на скорость и одному!):
          </p>

          ${
            closedSummaries.length === 0
              ? `<p class="muted-text">Сначала добавьте хотя бы один закрытый тест в режиме создателя.</p>`
              : `
                <form id="kahootCreateForm">
                  <div class="form-group">
                    <label class="form-label">Предмет для баттла</label>
                    <select id="kahootTestSelect" class="select-control">
                      ${closedSummaries
                        .map(
                          (t) =>
                            `<option value="${escapeHtml(t.id)}" ${t.id === preselectTestId ? "selected" : ""}>${escapeHtml(t.subject)} (${t.questionCount} вопр.)</option>`
                        )
                        .join("")}
                    </select>
                  </div>

                  <div class="form-grid">
                    <div class="form-group">
                      <label class="form-label">Количество вопросов</label>
                      <select id="kahootCountSelect" class="select-control">
                        <option value="10">10 вопросов (быстрый раунд)</option>
                        <option value="15" selected>15 вопросов (стандарт)</option>
                        <option value="20">20 вопросов</option>
                        <option value="30">30 вопросов (марафон)</option>
                      </select>
                    </div>

                    <div class="form-group">
                      <label class="form-label">Таймер на 1 вопрос</label>
                      <select id="kahootTimeSelect" class="select-control">
                        <option value="12">12 секунд (блиц)</option>
                        <option value="20" selected>20 секунд (как в Kahoot)</option>
                        <option value="30">30 секунд (вдумчиво)</option>
                        <option value="45">45 секунд (сложные задачи)</option>
                      </select>
                    </div>
                  </div>

                  <button type="submit" class="btn btn-primary btn-lg" id="kahootCreateBtn" style="width:100%;">
                    ⚡ Создать Kahoot-комнату
                  </button>
                </form>
              `
          }
        </div>
      </div>
    `;

    document.getElementById("kahootJoinForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const pin = (document.getElementById("kahootPinInput")?.value || "").trim();
      if (!pin) return;
      await joinByPin(pin, container, onToast);
    });

    document.getElementById("kahootCreateForm")?.addEventListener("submit", async (e) => {
      e.preventDefault();
      const testId = document.getElementById("kahootTestSelect")?.value;
      const qCount = parseInt(document.getElementById("kahootCountSelect")?.value || "15", 10);
      const timePerQ = parseInt(document.getElementById("kahootTimeSelect")?.value || "20", 10);
      const btn = document.getElementById("kahootCreateBtn");
      if (!testId) return;

      try {
        if (btn) btn.disabled = true;
        const fullTest = await global.ExamStorage.getFullTest(testId);
        if (!fullTest || !fullTest.questions?.length) {
          throw new Error("Не удалось загрузить вопросы выбранного предмета.");
        }

        // Выбираем случайные вопросы и перемешиваем варианты ответов A-E внутри каждого вопроса
        const picked = shuffleArray(fullTest.questions)
          .slice(0, Math.min(qCount, fullTest.questions.length))
          .map((q) => {
            const paired = (q.options || []).map((optTxt, oIdx) => ({
              text: optTxt,
              isCorrect: oIdx === (q.correctIndex >= 0 ? q.correctIndex : 0)
            }));
            const mixed = shuffleArray(paired);
            return {
              number: q.number,
              text: q.text,
              options: mixed.map((m) => m.text),
              correctIndex: Math.max(0, mixed.findIndex((m) => m.isCorrect))
            };
          });

        const resp = await global.ExamStats.kahootCreateRoom({
          testId: fullTest.id,
          subject: fullTest.subject,
          timePerQ,
          questions: picked
        });
        syncRoomState(resp, onToast);
        renderActiveRoom(container, onToast);
        startRoomPolling(onToast);
      } catch (err) {
        if (onToast) onToast(err.message || "Ошибка создания комнаты", "error");
      } finally {
        if (btn) btn.disabled = false;
      }
    });
  }

  async function joinByPin(pin, container, onToast) {
    try {
      const resp = await global.ExamStats.kahootJoinRoom(pin);
      syncRoomState(resp, onToast);
      if (container) {
        renderActiveRoom(container, onToast);
        startRoomPolling(onToast);
      }
    } catch (err) {
      if (onToast) onToast(err.message || "Не удалось войти в комнату", "error");
    }
  }

  // ==================== РЕНДЕР АКТИВНОЙ КОМНАТЫ (ЛОББИ / ВОПРОС / ТАБЛИЦА ОЧКОВ / ПЬЕДЕСТАЛ) ====================

  function renderActiveRoom(container, onToast) {
    if (!activeRoom) return;
    const r = activeRoom;
    const myId = global.ExamStats.getMyProfile().studentId;
    const isHost = r.hostId === myId;
    const players = getSortedPlayers(r);
    const me = r.players?.[myId];

    // 1. ЭКРАН ЛОББИ
    if (r.status === "lobby") {
      const shareUrl = `${location.origin}${location.pathname}?pin=${encodeURIComponent(r.pin)}`;
      container.innerHTML = `
        <div class="card" style="text-align:center; padding: 32px 20px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:14px;">
            <button type="button" class="btn btn-secondary btn-sm" id="kahootLeaveBtn">← Выйти из комнаты</button>
            <span class="badge badge-open">Предмет: ${escapeHtml(r.subject)} • ${r.questions.length} вопр. по ${r.timePerQ} сек</span>
          </div>

          <div class="muted-text" style="font-weight:700; text-transform:uppercase; letter-spacing:0.06em;">PIN-КОД ИГРЫ ДЛЯ ОДНОГРУППНИКОВ</div>
          <div class="kahoot-pin-hero">${escapeHtml(r.pin)}</div>

          <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap; margin-bottom:24px;">
            <button type="button" class="btn btn-secondary btn-sm" id="kahootCopyLinkBtn" data-link="${escapeHtml(shareUrl)}">
              📋 Скопировать прямую ссылку на комнату
            </button>
          </div>

          <h3 style="margin-bottom: 12px;">👥 Игроки в лобби (${players.length})</h3>
          <div style="display:flex; justify-content:center; flex-wrap:wrap; gap:10px; margin-bottom:26px;">
            ${players
              .map(
                (p) => `
                <div class="kahoot-player-chip ${p.id === myId ? "me" : ""}">
                  ${p.id === r.hostId ? "👑" : "👤"} ${escapeHtml(p.name)}
                </div>
              `
              )
              .join("")}
          </div>

          ${
            isHost
              ? `<button type="button" class="btn btn-open btn-lg" id="kahootStartMatchBtn">
                  🚀 Начать игру для всех!
                </button>`
              : `<div class="muted-text" style="font-weight:600;">⏳ Ждём, пока ведущий (${escapeHtml(r.hostName)}) запустит первый вопрос...</div>`
          }
        </div>
      `;

      bindCommonRoomButtons(container, onToast);
      document.getElementById("kahootCopyLinkBtn")?.addEventListener("click", (e) => {
        const link = e.currentTarget.getAttribute("data-link");
        navigator.clipboard?.writeText(link);
        if (onToast) onToast("Ссылка на Kahoot-комнату скопирована! Отправь её в чат группы.", "success");
      });
      return;
    }

    // 2. ЭКРАН ВОПРОСА НА ТАЙМЕР
    if (r.status === "question") {
      const qIdx = r.currentQ;
      const q = r.questions[qIdx];
      const myAns = me?.answers?.[qIdx];
      const answeredCount = players.filter((p) => Boolean(p.answers?.[qIdx])).length;

      const limitMs = (Number(r.timePerQ) || 20) * 1000;
      const nowServer = Date.now() + serverTimeOffsetMs;
      const leftMs = Math.max(0, limitMs - Math.max(0, nowServer - (r.questionStartedAt || nowServer)));
      const pct = Math.max(0, Math.min(100, (leftMs / limitMs) * 100));

      container.innerHTML = `
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:10px;">
            <span class="badge badge-open">Раунд ${qIdx + 1} из ${r.questions.length} • PIN #${escapeHtml(r.pin)}</span>
            <div style="display:flex; align-items:center; gap:12px;">
              <span class="badge badge-closed" id="kahootAnsweredCounter">Ответили: ${answeredCount} / ${players.length}</span>
              <span class="kahoot-timer-pill" id="kahootTimerSecLeft">${Math.ceil(leftMs / 1000)} с</span>
              ${
                isHost
                  ? `<button type="button" class="btn btn-secondary btn-sm" id="kahootSkipToScoreBtn">Итоги раунда →</button>`
                  : ""
              }
            </div>
          </div>

          <div class="kahoot-timer-track">
            <div class="kahoot-timer-fill" id="kahootTimerBarFill" style="width:${pct}%;"></div>
          </div>

          <div class="kahoot-question-box">${escapeHtml(q?.text || "")}</div>

          ${
            myAns
              ? `
                <div class="score-hero" style="margin-bottom:0;">
                  <div style="font-size:2.2rem; margin-bottom:8px;">⚡</div>
                  <h3>Ваш ответ принят!</h3>
                  <p class="muted-text">Ожидаем остальных одногруппников или окончания таймера...</p>
                </div>
              `
              : `
                <div class="kahoot-options-grid">
                  ${(q?.options || [])
                    .map(
                      (optText, oIdx) => `
                      <button
                        type="button"
                        class="kahoot-answer-card ${KAHOOT_COLORS[oIdx % KAHOOT_COLORS.length]} js-kahoot-pick"
                        data-oidx="${oIdx}"
                      >
                        <span class="kahoot-shape">${KAHOOT_SHAPES[oIdx] || "•"} ${LETTERS[oIdx] || ""}</span>
                        <span class="kahoot-opt-label">${escapeHtml(optText)}</span>
                      </button>
                    `
                    )
                    .join("")}
                </div>
              `
          }
        </div>
      `;

      document.getElementById("kahootSkipToScoreBtn")?.addEventListener("click", async () => {
        const resp = await global.ExamStats.kahootAdvanceRoom(r.pin);
        syncRoomState(resp, onToast);
      });

      container.querySelectorAll(".js-kahoot-pick").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (submittingAnswer) return;
          submittingAnswer = true;
          const oIdx = parseInt(btn.getAttribute("data-oidx"), 10);
          try {
            const resp = await global.ExamStats.kahootSubmitAnswer(r.pin, qIdx, oIdx);
            syncRoomState(resp, onToast);
            renderActiveRoom(container, onToast);
          } catch (err) {
            if (onToast) onToast(err.message || "Ошибка отправки ответа", "error");
          } finally {
            submittingAnswer = false;
          }
        });
      });
      return;
    }

    // 3. ЭКРАН ОЧКОВ И ТАБЛИЦЫ ЛИДЕРОВ ПОСЛЕ КАЖДОГО ВОПРОСА (SCOREBOARD)
    if (r.status === "scoreboard") {
      const qIdx = r.currentQ;
      const q = r.questions[qIdx];
      const myAns = me?.answers?.[qIdx];
      const rightIdx = q?.correctIndex ?? 0;
      const rightText = q?.options?.[rightIdx] || "";
      const isLastQuestion = qIdx + 1 >= r.questions.length;

      container.innerHTML = `
        <div class="card">
          <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:10px; margin-bottom:14px;">
            <span class="badge badge-open">Итоги вопроса ${qIdx + 1} из ${r.questions.length}</span>
            <button type="button" class="btn btn-secondary btn-sm" id="kahootLeaveBtn">Покинуть игру</button>
          </div>

          <div class="score-hero" style="background:${
            myAns?.correct ? "var(--success-bg)" : "var(--danger-bg)"
          }; border: 1.5px solid ${myAns?.correct ? "var(--success-border)" : "var(--danger-border)"};">
            <div style="font-size:1.5rem; font-weight:800; color:${
              myAns?.correct ? "var(--success)" : "var(--danger)"
            };">
              ${
                myAns?.correct
                  ? `✅ ВЕРНО! +${myAns.points} очков`
                  : myAns
                  ? `❌ НЕВЕРНО (+0 очков)`
                  : `⏰ ВРЕМЯ ВЫШЛО (+0 очков)`
              }
            </div>
            ${
              (me?.streak || 0) >= 2 && myAns?.correct
                ? `<div style="margin-top:6px; font-weight:700; color:var(--warning);">🔥 Ударная серия: ${me.streak} правильных подряд!</div>`
                : ""
            }
            <div style="margin-top:10px; font-size:0.95rem;">
              Правильный ответ: <strong>${LETTERS[rightIdx] || "A"}) ${escapeHtml(rightText)}</strong>
            </div>
          </div>

          <h3 style="margin-bottom: 12px;">📊 Текущие очки игроков после ${qIdx + 1}-го вопроса:</h3>
          <div class="stats-table-wrap">
            <table class="stats-table">
              <thead>
                <tr>
                  <th>Место</th>
                  <th>Игрок</th>
                  <th>За этот раунд</th>
                  <th>Серия</th>
                  <th>Всего очков</th>
                </tr>
              </thead>
              <tbody>
                ${players
                  .map((p, idx) => {
                    const pAns = p.answers?.[qIdx];
                    return `
                      <tr class="${p.id === myId ? "stats-me-row" : ""}">
                        <td><span class="rank-medal">${idx === 0 ? "🥇" : idx === 1 ? "🥈" : idx === 2 ? "🥉" : idx + 1}</span></td>
                        <td><strong>${escapeHtml(p.name)}</strong> ${p.id === myId ? `<span class="badge badge-closed">Вы</span>` : ""}</td>
                        <td style="color:${pAns?.correct ? "var(--success)" : "var(--text-muted)"}; font-weight:700;">
                          ${pAns?.correct ? `+${pAns.points}` : "+0"}
                        </td>
                        <td>${(p.streak || 0) >= 2 ? `🔥 x${p.streak}` : "—"}</td>
                        <td><strong style="font-size:1.05rem;">${p.score || 0}</strong></td>
                      </tr>
                    `;
                  })
                  .join("")}
              </tbody>
            </table>
          </div>

          <div style="display:flex; justify-content:flex-end; margin-top:18px;">
            ${
              isHost
                ? `<button type="button" class="btn btn-open btn-lg" id="kahootNextQuestionBtn">
                    ${isLastQuestion ? "🏆 Показать финальный пьедестал!" : "Следующий вопрос →"}
                  </button>`
                : `<span class="muted-text" style="font-weight:600;">⏳ Ждём переключения на следующий вопрос от ведущего...</span>`
            }
          </div>
        </div>
      `;

      bindCommonRoomButtons(container, onToast);
      return;
    }

    // 4. ФИНАЛЬНЫЙ ПЬЕДЕСТАЛ ПОБЕДИТЕЛЕЙ
    if (r.status === "finished") {
      container.innerHTML = `
        <div class="card" style="text-align:center;">
          <div style="font-size:2.8rem; margin-bottom:6px;">🏆</div>
          <h1 class="page-title">Финальный пьедестал Kahoot-Баттла!</h1>
          <p class="page-desc" style="margin-bottom:22px;">Предмет: <strong>${escapeHtml(r.subject)}</strong> • Вопросов: ${r.questions.length}</p>

          <div class="kahoot-podium">
            ${players
              .slice(0, 3)
              .map((p, idx) => {
                const medals = ["🥇 1 место", "🥈 2 место", "🥉 3 место"];
                const correctCnt = Object.values(p.answers || {}).filter((a) => a.correct).length;
                return `
                  <div class="kahoot-podium-card place-${idx + 1}">
                    <div style="font-size:1.25rem; font-weight:800; margin-bottom:4px;">${medals[idx]}</div>
                    <div style="font-size:1.1rem; font-weight:700;">${escapeHtml(p.name)}</div>
                    <div style="font-size:1.6rem; font-weight:800; color:var(--primary); margin:6px 0;">${p.score} очк.</div>
                    <div class="muted-text" style="font-size:0.82rem;">Верно: ${correctCnt} из ${r.questions.length}</div>
                  </div>
                `;
              })
              .join("")}
          </div>

          ${
            players.length > 3
              ? `<div class="stats-table-wrap" style="margin-top:20px; text-align:left;">
                  <table class="stats-table">
                    <thead><tr><th>Место</th><th>Игрок</th><th>Очки</th></tr></thead>
                    <tbody>
                      ${players
                        .slice(3)
                        .map(
                          (p, idx) =>
                            `<tr><td>${idx + 4}</td><td><strong>${escapeHtml(p.name)}</strong></td><td><strong>${p.score}</strong></td></tr>`
                        )
                        .join("")}
                    </tbody>
                  </table>
                </div>`
              : ""
          }

          <div style="margin-top: 24px;">
            <button type="button" class="btn btn-primary btn-lg" id="kahootLeaveBtn">
              🎮 Вернуться в лобби баттлов
            </button>
          </div>
        </div>
      `;

      bindCommonRoomButtons(container, onToast);
    }
  }

  function bindCommonRoomButtons(container, onToast) {
    document.getElementById("kahootLeaveBtn")?.addEventListener("click", () => {
      leaveRoom();
      if (typeof global.onKahootExitToMenu === "function") {
        global.onKahootExitToMenu();
      }
    });

    const advBtn =
      document.getElementById("kahootStartMatchBtn") ||
      document.getElementById("kahootNextQuestionBtn");
    advBtn?.addEventListener("click", async () => {
      if (!activeRoom) return;
      advBtn.disabled = true;
      try {
        const resp = await global.ExamStats.kahootAdvanceRoom(activeRoom.pin);
        syncRoomState(resp, onToast);
        renderActiveRoom(container, onToast);
      } catch (err) {
        if (onToast) onToast(err.message || "Ошибка переключения раунда", "error");
      } finally {
        advBtn.disabled = false;
      }
    });
  }

  global.KahootBattle = {
    renderKahootRoot,
    joinByPin,
    leaveRoom,
    hasActiveRoom: () => Boolean(activeRoom)
  };
})(window);
