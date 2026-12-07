/**
 * Основное приложение ExamPrep:
 * - Режим просмотра (закрытые и открытые тесты, мини-странички, мгновенная проверка, сдача билетов ИИ)
 * - Режим создателя (пароль "ghrdmbd", сканер .docx, редактор вопросов и картинок, публикация в GitHub)
 */

(function () {
  "use strict";

  const CREATOR_PASSWORD = "ghrdmbd";
  const MINI_PAGE_SIZE = 25;
  const EDITOR_PAGE_SIZE = 15;
  const LETTERS = ["A", "B", "C", "D", "E", "F", "G", "H"];

  const state = {
    mode: "viewer", // 'viewer' | 'creator'
    isCreatorAuthed: sessionStorage.getItem("examprep_creator_authed") === "1",
    summaries: [],
    selectedSubjectFilter: "ALL",
    viewerSearchQuery: "",

    // Состояние панели создателя
    creatorTab: "create", // 'create' | 'list' | 'publish'
    lastUploadedBuffer: null,
    lastUploadedFileName: "",
    editorPage: 0,
    editorFilterUnresolved: false,
    draftTest: createEmptyDraft(),

    // Текущий открытый тест в режиме просмотра
    activeTest: null,
    viewerSubscreen: "home", // 'home' | 'closed_hub' | 'closed_read' | 'closed_quiz' | 'closed_result' | 'open_hub' | 'open_read_tickets' | 'open_read_questions' | 'open_exam' | 'open_result'

    // Закрытый тест — чтение и тренировка
    readPage: 0,
    readSearch: "",
    shuffleOptionsInQuiz: true,
    quizQuestions: [], // [{ originalNumber, text, images, options: [{text, isCorrect}], selectedIdx: null }]
    quizCurrentIdx: 0,
    quizMiniPage: 0,

    // Открытый тест — чтение и экзамен с ИИ
    openReadTicketIdx: 0,
    openHideAnswers: false,
    openExamTitle: "",
    openExamQuestions: [], // [{ originalNumber, question, referenceAnswer, images, studentAnswer }]
    openGradingInProgress: false,
    openGradingReport: null
  };

  function createEmptyDraft() {
    return {
      id: null,
      subject: "",
      title: "",
      type: "closed", // 'closed' | 'open'
      closedVariant: "A", // 'A' | 'mixed'
      openVariant: "tickets", // 'tickets' | 'questions'
      pointsPerQuestion: 1,
      questionsPerTicket: 5,
      splitStrategy: "auto",
      questions: []
    };
  }

  // ==================== УТИЛИТЫ ====================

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

  function formatScore(num) {
    const rounded = Math.round(Number(num) * 100) / 100;
    return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1).replace(/\.0$/, "");
  }

  function showToast(message, type = "info") {
    const container = document.getElementById("toastContainer");
    if (!container) return;
    const el = document.createElement("div");
    el.className = `toast ${type}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 4200);
  }

  function openImageZoom(src) {
    const modal = document.getElementById("imageZoomModal");
    const img = document.getElementById("zoomedImageEl");
    if (modal && img) {
      img.src = src;
      modal.classList.remove("hidden");
    }
  }

  function renderImagesHtml(images, extraClass = "") {
    if (!Array.isArray(images) || images.length === 0) return "";
    return `
      <div class="question-images ${extraClass}">
        ${images
          .map(
            (src, idx) =>
              `<img src="${src}" alt="Рисунок ${idx + 1}" class="question-img-thumb js-zoomable-img" />`
          )
          .join("")}
      </div>
    `;
  }

  async function refreshSummaries() {
    state.summaries = await window.ExamStorage.loadAllSummaries();
  }

  // ==================== ИНИЦИАЛИЗАЦИЯ И ТЕМА ====================

  function initTheme() {
    const saved = localStorage.getItem("examprep_theme") || "light";
    document.documentElement.setAttribute("data-theme", saved);
    const btn = document.getElementById("btnThemeToggle");
    if (btn) btn.textContent = saved === "dark" ? "☀️" : "🌙";
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute("data-theme") || "light";
    const next = current === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", next);
    localStorage.setItem("examprep_theme", next);
    const btn = document.getElementById("btnThemeToggle");
    if (btn) btn.textContent = next === "dark" ? "☀️" : "🌙";
  }

  function updateModeHeaderUI() {
    document.getElementById("btnViewerMode")?.classList.toggle("active", state.mode === "viewer");
    document.getElementById("btnCreatorMode")?.classList.toggle("active", state.mode === "creator");
  }

  function openPasswordModal() {
    const modal = document.getElementById("passwordModal");
    const input = document.getElementById("creatorPasswordInput");
    const err = document.getElementById("passwordErrorMsg");
    if (err) err.classList.add("hidden");
    if (input) input.value = "";
    modal?.classList.remove("hidden");
    setTimeout(() => input?.focus(), 40);
  }

  function closePasswordModal() {
    document.getElementById("passwordModal")?.classList.add("hidden");
  }

  // ==================== ГЛАВНЫЙ РЕНДЕР ====================

  function render() {
    updateModeHeaderUI();
    const root = document.getElementById("appRoot");
    if (!root) return;

    if (state.mode === "creator") {
      renderCreatorMode(root);
    } else {
      renderViewerMode(root);
    }
  }

  // ==================== РЕЖИМ ПРОСМОТРА (ДЛЯ ОДНОГРУППНИКОВ) ====================

  function renderViewerMode(root) {
    switch (state.viewerSubscreen) {
      case "closed_hub":
        return renderClosedTestHub(root);
      case "closed_read":
        return renderClosedReadScreen(root);
      case "closed_quiz":
        return renderClosedQuizScreen(root);
      case "closed_result":
        return renderClosedResultScreen(root);
      case "open_hub":
        return renderOpenTestHub(root);
      case "open_read_tickets":
        return renderOpenReadTicketsScreen(root);
      case "open_read_questions":
        return renderOpenReadQuestionsScreen(root);
      case "open_exam":
        return renderOpenExamScreen(root);
      case "open_result":
        return renderOpenResultScreen(root);
      case "home":
      default:
        return renderViewerHome(root);
    }
  }

  function renderViewerHome(root) {
    const allSubjects = Array.from(new Set(state.summaries.map((s) => s.subject))).sort((a, b) =>
      a.localeCompare(b, "ru")
    );

    if (
      state.selectedSubjectFilter !== "ALL" &&
      !allSubjects.includes(state.selectedSubjectFilter)
    ) {
      state.selectedSubjectFilter = "ALL";
    }

    const qLower = state.viewerSearchQuery.trim().toLowerCase();
    const filtered = state.summaries.filter((item) => {
      if (state.selectedSubjectFilter !== "ALL" && item.subject !== state.selectedSubjectFilter) {
        return false;
      }
      if (qLower) {
        const hay = `${item.subject} ${item.title || ""}`.toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });

    const closedTests = filtered.filter((t) => t.type === "closed");
    const openTests = filtered.filter((t) => t.type === "open");

    if (state.summaries.length === 0) {
      root.innerHTML = `
        <div class="card" style="text-align:center; padding: 48px 24px;">
          <div style="font-size: 3rem; margin-bottom: 12px;">📚</div>
          <h2 class="page-title" style="margin-bottom: 8px;">Пока нет добавленных предметов</h2>
          <p class="muted-text" style="max-width: 520px; margin: 0 auto 22px;">
            Перейдите в <strong>Режим создателя</strong>, чтобы загрузить закрытые тесты или открытые экзаменационные билеты в формате <code>.docx</code>.
          </p>
          <button type="button" class="btn btn-primary" id="emptyGoCreatorBtn">
            🛠️ Перейти в режим создателя
          </button>
        </div>
      `;
      document.getElementById("emptyGoCreatorBtn")?.addEventListener("click", requestCreatorMode);
      return;
    }

    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">Список предметов и экзаменов</h1>
          <p class="page-desc">Выберите предмет в плашке закрытых тестов или открытых экзаменов для чтения и самопроверки.</p>
        </div>
        <div style="min-width: 260px;">
          <input
            type="search"
            id="viewerSubjectSearch"
            class="input-control"
            placeholder="🔍 Поиск по названию предмета..."
            value="${escapeHtml(state.viewerSearchQuery)}"
          />
        </div>
      </div>

      <div class="subject-chips">
        <button type="button" class="chip ${state.selectedSubjectFilter === "ALL" ? "active" : ""}" data-subject="ALL">
          Все предметы (${allSubjects.length})
        </button>
        ${allSubjects
          .map(
            (subj) => `
            <button type="button" class="chip ${state.selectedSubjectFilter === subj ? "active" : ""}" data-subject="${escapeHtml(subj)}">
              ${escapeHtml(subj)}
            </button>
          `
          )
          .join("")}
      </div>

      <div class="plaque-grid">
        <!-- Плашка закрытых тестов -->
        <section class="plaque-section closed-plaque">
          <div class="plaque-header">
            <h2 class="plaque-title">📝 Закрытые тесты</h2>
            <span class="badge badge-closed">${closedTests.length} шт.</span>
          </div>
          ${
            closedTests.length === 0
              ? `<p class="muted-text">По выбранному фильтру закрытых тестов пока нет.</p>`
              : `<div class="test-list">
                  ${closedTests
                    .map(
                      (t) => `
                    <div class="test-item-card js-open-test" data-id="${escapeHtml(t.id)}">
                      <div>
                        <div class="test-item-subject">${escapeHtml(t.subject)}</div>
                        ${
                          t.title && t.title !== t.subject
                            ? `<div style="font-size:0.86rem; color:var(--text-secondary); margin-bottom:4px;">${escapeHtml(t.title)}</div>`
                            : ""
                        }
                        <div class="test-item-meta">
                          <span>📋 Вопросов: <strong>${t.questionCount}</strong></span>
                          <span>⭐ За вопрос: <strong>${formatScore(t.pointsPerQuestion)} б.</strong></span>
                        </div>
                      </div>
                      <span class="btn btn-primary btn-sm">Открыть →</span>
                    </div>
                  `
                    )
                    .join("")}
                </div>`
          }
        </section>

        <!-- Плашка открытых экзаменов -->
        <section class="plaque-section open-plaque">
          <div class="plaque-header">
            <h2 class="plaque-title">🎤 Открытые экзамены</h2>
            <span class="badge badge-open">${openTests.length} шт.</span>
          </div>
          ${
            openTests.length === 0
              ? `<p class="muted-text">По выбранному фильтру открытых экзаменов пока нет.</p>`
              : `<div class="test-list">
                  ${openTests
                    .map(
                      (t) => `
                    <div class="test-item-card js-open-test" data-id="${escapeHtml(t.id)}">
                      <div>
                        <div class="test-item-subject">${escapeHtml(t.subject)}</div>
                        ${
                          t.title && t.title !== t.subject
                            ? `<div style="font-size:0.86rem; color:var(--text-secondary); margin-bottom:4px;">${escapeHtml(t.title)}</div>`
                            : ""
                        }
                        <div class="test-item-meta">
                          ${
                            t.openVariant === "tickets"
                              ? `<span>🎟️ Билетов: <strong>${t.ticketCount}</strong> (по ${t.questionsPerTicket || 5} вопр.)</span>`
                              : `<span>❓ Общий список вопросов: <strong>${t.questionCount}</strong></span>`
                          }
                          <span>🤖 ИИ-экзаменатор (${formatScore(t.pointsPerQuestion || 10)} б./вопр.)</span>
                        </div>
                      </div>
                      <span class="btn btn-open btn-sm">Открыть →</span>
                    </div>
                  `
                    )
                    .join("")}
                </div>`
          }
        </section>
      </div>
    `;

    const searchInput = document.getElementById("viewerSubjectSearch");
    searchInput?.addEventListener("input", (e) => {
      state.viewerSearchQuery = e.target.value;
      const pos = e.target.selectionStart;
      renderViewerHome(root);
      const nextInput = document.getElementById("viewerSubjectSearch");
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(pos, pos);
      }
    });

    root.querySelectorAll(".chip[data-subject]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.selectedSubjectFilter = btn.getAttribute("data-subject");
        renderViewerHome(root);
      });
    });

    root.querySelectorAll(".js-open-test").forEach((card) => {
      card.addEventListener("click", async () => {
        const id = card.getAttribute("data-id");
        await openTestInViewer(id);
      });
    });
  }

  async function openTestInViewer(testId) {
    const root = document.getElementById("appRoot");
    if (root) {
      root.innerHTML = `
        <div class="loading-state">
          <div class="spinner"></div>
          <p>Загружаем вопросы предмета...</p>
        </div>
      `;
    }
    const full = await window.ExamStorage.getFullTest(testId);
    if (!full) {
      showToast("Не удалось загрузить выбранный тест.", "error");
      state.viewerSubscreen = "home";
      render();
      return;
    }
    state.activeTest = full;
    state.viewerSubscreen = full.type === "open" ? "open_hub" : "closed_hub";
    render();
  }

  // ==================== ЗАКРЫТЫЙ ТЕСТ: МЕНЮ, ЧТЕНИЕ, ТРЕНИРОВКА И РЕЗУЛЬТАТ ====================

  function renderClosedTestHub(root) {
    const t = state.activeTest;
    const totalQ = t.questions.length;
    const pts = Number(t.pointsPerQuestion) || 1;

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="backToSubjectsBtn" style="margin-bottom: 10px;">
            ← К списку предметов
          </button>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <h1 class="page-title">${escapeHtml(t.subject)}</h1>
            <span class="badge badge-closed">Закрытый тест</span>
          </div>
          <p class="page-desc">
            Всего вопросов: <strong>${totalQ}</strong> • За 1 правильный ответ: <strong>${formatScore(pts)} балл(а)</strong> • Максимум: <strong>${formatScore(totalQ * pts)} баллов</strong>
          </p>
        </div>
      </div>

      <div class="card" style="margin-bottom: 18px;">
        <label style="display:flex; align-items:center; gap:10px; cursor:pointer; font-weight:600; font-size:0.94rem;">
          <input type="checkbox" id="chkShuffleOptions" ${state.shuffleOptionsInQuiz ? "checked" : ""} style="width:18px; height:18px;" />
          <span>Перемешивать варианты ответов (A–E) местами во время тренировки</span>
        </label>
        <p class="muted-text" style="margin-top:4px; margin-left:28px;">
          Особенно полезно для базы А-варианта, чтобы правильный ответ каждый раз оказывался на случайной позиции.
        </p>
      </div>

      <div class="mode-options-grid">
        <button type="button" class="action-tile" id="btnClosedReadAll">
          <span class="action-tile-icon">📖</span>
          <span class="action-tile-title">Прочитать тест с ответами</span>
          <span class="action-tile-desc">Все ${totalQ} вопросов с подсвеченными правильными ответами, поиском и удобными мини-страничками.</span>
        </button>

        <button type="button" class="action-tile" id="btnClosedWorkSequential">
          <span class="action-tile-icon">▶️</span>
          <span class="action-tile-title">Поработать всё подряд</span>
          <span class="action-tile-desc">Пройти все ${totalQ} вопросов строго по порядку от №1 до №${totalQ}.</span>
        </button>

        <button type="button" class="action-tile" id="btnClosedWorkShuffled">
          <span class="action-tile-icon">🔀</span>
          <span class="action-tile-title">Поработать всё вперемешку</span>
          <span class="action-tile-desc">Все ${totalQ} вопросов теста в случайном перемешанном порядке.</span>
        </button>

        <button type="button" class="action-tile" id="btnClosedToggleCustom">
          <span class="action-tile-icon">🎯</span>
          <span class="action-tile-title">Индивидуальное количество</span>
          <span class="action-tile-desc">Выбрать своё количество случайных вопросов или конкретный диапазон (например, с 1 по 50).</span>
        </button>
      </div>

      <!-- Панель настройки индивидуального количества -->
      <div class="card hidden" id="customCountPanel" style="margin-top: 18px;">
        <h3 style="margin-bottom: 12px;">🎯 Настройка индивидуальной тренировки</h3>
        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Случайная выборка (количество вопросов)</label>
            <div style="display:flex; gap:8px;">
              <input type="number" id="customRandomCountInput" class="input-control" min="1" max="${totalQ}" value="${Math.min(25, totalQ)}" />
              <button type="button" class="btn btn-primary" id="startCustomRandomBtn" style="white-space:nowrap;">
                Начать случайные
              </button>
            </div>
            <div style="display:flex; gap:6px; margin-top:6px; flex-wrap:wrap;">
              ${[15, 25, 50, 100]
                .filter((n) => n <= totalQ)
                .map(
                  (n) =>
                    `<button type="button" class="btn btn-secondary btn-sm js-preset-count" data-n="${n}">${n} вопр.</button>`
                )
                .join("")}
            </div>
          </div>

          <div class="form-group">
            <label class="form-label">Или тренировать блок по номерам (с № по №)</label>
            <div style="display:flex; align-items:center; gap:8px;">
              <input type="number" id="customRangeFrom" class="input-control" min="1" max="${totalQ}" value="1" />
              <span>—</span>
              <input type="number" id="customRangeTo" class="input-control" min="1" max="${totalQ}" value="${Math.min(50, totalQ)}" />
              <button type="button" class="btn btn-secondary" id="startCustomRangeBtn" style="white-space:nowrap;">
                Начать диапазон
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    document.getElementById("backToSubjectsBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "home";
      render();
    });

    document.getElementById("chkShuffleOptions")?.addEventListener("change", (e) => {
      state.shuffleOptionsInQuiz = e.target.checked;
    });

    document.getElementById("btnClosedReadAll")?.addEventListener("click", () => {
      state.readPage = 0;
      state.readSearch = "";
      state.viewerSubscreen = "closed_read";
      render();
    });

    document.getElementById("btnClosedWorkSequential")?.addEventListener("click", () => {
      startClosedQuiz(t.questions, false);
    });

    document.getElementById("btnClosedWorkShuffled")?.addEventListener("click", () => {
      startClosedQuiz(t.questions, true);
    });

    document.getElementById("btnClosedToggleCustom")?.addEventListener("click", () => {
      document.getElementById("customCountPanel")?.classList.toggle("hidden");
    });

    root.querySelectorAll(".js-preset-count").forEach((btn) => {
      btn.addEventListener("click", () => {
        const input = document.getElementById("customRandomCountInput");
        if (input) input.value = btn.getAttribute("data-n");
      });
    });

    document.getElementById("startCustomRandomBtn")?.addEventListener("click", () => {
      const count = Math.max(
        1,
        Math.min(totalQ, parseInt(document.getElementById("customRandomCountInput")?.value || "25", 10) || 1)
      );
      const picked = shuffleArray(t.questions).slice(0, count);
      startClosedQuiz(picked, false);
    });

    document.getElementById("startCustomRangeBtn")?.addEventListener("click", () => {
      let from = parseInt(document.getElementById("customRangeFrom")?.value || "1", 10) || 1;
      let to = parseInt(document.getElementById("customRangeTo")?.value || String(totalQ), 10) || totalQ;
      from = Math.max(1, Math.min(totalQ, from));
      to = Math.max(from, Math.min(totalQ, to));
      const slice = t.questions.slice(from - 1, to);
      startClosedQuiz(slice, false);
    });
  }

  function renderClosedReadScreen(root) {
    const t = state.activeTest;
    const query = state.readSearch.trim().toLowerCase();

    const filtered = t.questions
      .map((q, idx) => ({ ...q, _origNum: idx + 1 }))
      .filter((q) => {
        if (!query) return true;
        const inQ = (q.text || "").toLowerCase().includes(query);
        const inOpts = (q.options || []).some((o) => (o || "").toLowerCase().includes(query));
        return inQ || inOpts || String(q._origNum) === query;
      });

    const totalPages = Math.max(1, Math.ceil(filtered.length / MINI_PAGE_SIZE));
    if (state.readPage >= totalPages) state.readPage = totalPages - 1;
    if (state.readPage < 0) state.readPage = 0;

    const start = state.readPage * MINI_PAGE_SIZE;
    const pageItems = filtered.slice(start, start + MINI_PAGE_SIZE);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="backToClosedHubBtn" style="margin-bottom: 10px;">
            ← Назад к режимам теста
          </button>
          <h1 class="page-title">📖 ${escapeHtml(t.subject)} — Чтение с ответами</h1>
          <p class="page-desc">Найдено вопросов: <strong>${filtered.length}</strong> из ${t.questions.length}</p>
        </div>
        <div style="min-width: 270px;">
          <input
            type="search"
            id="closedReadSearchInput"
            class="input-control"
            placeholder="🔍 Поиск по тексту вопроса или ответа..."
            value="${escapeHtml(state.readSearch)}"
          />
        </div>
      </div>

      ${renderMiniPagesBarHtml(totalPages, state.readPage, filtered.length, MINI_PAGE_SIZE, "js-read-page")}

      ${
        pageItems.length === 0
          ? `<div class="card"><p class="muted-text">По вашему запросу ничего не найдено.</p></div>`
          : pageItems
              .map(
                (q) => `
              <div class="card">
                <div style="display:flex; justify-content:space-between; margin-bottom:8px;">
                  <span class="badge badge-closed">Вопрос №${q._origNum}</span>
                </div>
                <div class="question-text-box" style="font-size:1.02rem; margin-bottom:12px;">${escapeHtml(q.text)}</div>
                ${renderImagesHtml(q.images)}
                <div class="options-list">
                  ${(q.options || [])
                    .map((optText, oIdx) => {
                      const isRight = oIdx === q.correctIndex;
                      return `
                        <div class="option-btn ${isRight ? "correct" : ""}" style="cursor:default;">
                          <span class="option-letter">${LETTERS[oIdx] || oIdx + 1}</span>
                          <span style="flex:1;">${escapeHtml(optText)}</span>
                          ${isRight ? `<strong style="color:var(--success);">✓ Правильный</strong>` : ""}
                        </div>
                      `;
                    })
                    .join("")}
                </div>
              </div>
            `
              )
              .join("")
      }

      <div style="margin-top: 18px;">
        ${renderMiniPagesBarHtml(totalPages, state.readPage, filtered.length, MINI_PAGE_SIZE, "js-read-page")}
      </div>
    `;

    document.getElementById("backToClosedHubBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "closed_hub";
      render();
    });

    document.getElementById("closedReadSearchInput")?.addEventListener("input", (e) => {
      state.readSearch = e.target.value;
      state.readPage = 0;
      const pos = e.target.selectionStart;
      renderClosedReadScreen(root);
      const next = document.getElementById("closedReadSearchInput");
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });

    root.querySelectorAll(".js-read-page").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.readPage = parseInt(btn.getAttribute("data-page"), 10) || 0;
        renderClosedReadScreen(root);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });
  }

  function renderMiniPagesBarHtml(totalPages, activePage, totalItems, pageSize, btnClass) {
    if (totalPages <= 1) return "";
    const buttons = [];
    for (let p = 0; p < totalPages; p++) {
      const from = p * pageSize + 1;
      const to = Math.min(totalItems, (p + 1) * pageSize);
      buttons.push(`
        <button type="button" class="minipage-tab ${p === activePage ? "active" : ""} ${btnClass}" data-page="${p}">
          ${from}–${to}
        </button>
      `);
    }
    return `<div class="minipages-bar">${buttons.join("")}</div>`;
  }

  function startClosedQuiz(sourceQuestions, shuffleQuestionsOrder) {
    const ordered = shuffleQuestionsOrder ? shuffleArray(sourceQuestions) : [...sourceQuestions];

    state.quizQuestions = ordered.map((q, idx) => {
      const rawOpts = (q.options || []).map((optText, oIdx) => ({
        text: optText,
        isCorrect: oIdx === (q.correctIndex >= 0 ? q.correctIndex : 0)
      }));
      const preparedOpts = state.shuffleOptionsInQuiz ? shuffleArray(rawOpts) : rawOpts;
      return {
        quizNum: idx + 1,
        originalNumber: q.number || idx + 1,
        text: q.text,
        images: q.images || [],
        options: preparedOpts,
        selectedIdx: null
      };
    });

    state.quizCurrentIdx = 0;
    state.quizMiniPage = 0;
    state.viewerSubscreen = "closed_quiz";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderClosedQuizScreen(root) {
    const t = state.activeTest;
    const list = state.quizQuestions;
    const total = list.length;
    const ptsPerQ = Number(t.pointsPerQuestion) || 1;
    const cur = list[state.quizCurrentIdx];

    const answeredCount = list.filter((q) => q.selectedIdx !== null).length;
    const correctCount = list.filter(
      (q) => q.selectedIdx !== null && q.options[q.selectedIdx]?.isCorrect
    ).length;
    const currentPoints = correctCount * ptsPerQ;

    // Мини-странички навигации по 25 вопросов
    const totalMiniPages = Math.ceil(total / MINI_PAGE_SIZE);
    if (state.quizMiniPage >= totalMiniPages) state.quizMiniPage = 0;
    const mpStart = state.quizMiniPage * MINI_PAGE_SIZE;
    const mpSlice = list.slice(mpStart, mpStart + MINI_PAGE_SIZE);

    const isAnswered = cur.selectedIdx !== null;
    const isCurCorrect = isAnswered && cur.options[cur.selectedIdx]?.isCorrect;

    root.innerHTML = `
      <div class="quiz-statusbar">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="quizExitToHubBtn">
            ← Выйти в меню
          </button>
        </div>
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
          <span class="badge badge-closed">Отвечено: ${answeredCount} / ${total}</span>
          <span class="badge badge-success">Баллы: ${formatScore(currentPoints)} / ${formatScore(total * ptsPerQ)}</span>
          <button type="button" class="btn btn-danger btn-sm" id="quizFinishEarlyBtn">
            🏁 Завершить тест досрочно
          </button>
        </div>
      </div>

      <!-- Панель мини-страничек для массивных тестов (100-300 вопросов) -->
      <div class="card" style="padding: 16px; margin-bottom: 18px;">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; flex-wrap:wrap; gap:6px;">
          <span style="font-size:0.84rem; font-weight:700; color:var(--text-secondary);">
            Навигация по вопросам ${totalMiniPages > 1 ? `(Страница ${state.quizMiniPage + 1} из ${totalMiniPages})` : ""}
          </span>
          <span class="muted-text" style="font-size:0.78rem;">
            Зелёный — верно • Красный — ошибка • Серый — не отвечен
          </span>
        </div>

        ${renderMiniPagesBarHtml(totalMiniPages, state.quizMiniPage, total, MINI_PAGE_SIZE, "js-quiz-minipage")}

        <div class="question-pills-grid">
          ${mpSlice
            .map((item, offset) => {
              const absIdx = mpStart + offset;
              let statusCls = "";
              if (item.selectedIdx !== null) {
                statusCls = item.options[item.selectedIdx]?.isCorrect
                  ? "answered-correct"
                  : "answered-wrong";
              }
              if (absIdx === state.quizCurrentIdx) {
                statusCls += " current";
              }
              return `
                <button type="button" class="q-pill ${statusCls} js-jump-question" data-idx="${absIdx}">
                  ${absIdx + 1}
                </button>
              `;
            })
            .join("")}
        </div>
      </div>

      <!-- Карточка текущего вопроса -->
      <div class="card">
        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom: 12px; flex-wrap:wrap; gap:8px;">
          <span class="badge badge-closed">
            Вопрос ${state.quizCurrentIdx + 1} из ${total}
            ${cur.originalNumber !== state.quizCurrentIdx + 1 ? ` (в базе №${cur.originalNumber})` : ""}
          </span>
          <span class="muted-text" style="font-size:0.84rem;">Стоимость: ${formatScore(ptsPerQ)} б.</span>
        </div>

        <div class="question-text-box">${escapeHtml(cur.text)}</div>
        ${renderImagesHtml(cur.images)}

        <div class="options-list">
          ${cur.options
            .map((opt, oIdx) => {
              let cls = "";
              let statusTag = "";
              if (isAnswered) {
                if (opt.isCorrect) {
                  cls = "correct";
                  statusTag = `<strong style="color:var(--success); margin-left:auto;">✓ Правильный ответ</strong>`;
                } else if (oIdx === cur.selectedIdx) {
                  cls = "wrong";
                  statusTag = `<strong style="color:var(--danger); margin-left:auto;">✕ Ваш выбор</strong>`;
                }
              }
              return `
                <button
                  type="button"
                  class="option-btn ${cls} js-pick-option"
                  data-opt="${oIdx}"
                  ${isAnswered ? "disabled" : ""}
                >
                  <span class="option-letter">${LETTERS[oIdx] || oIdx + 1}</span>
                  <span style="flex:1;">${escapeHtml(opt.text)}</span>
                  ${statusTag}
                </button>
              `;
            })
            .join("")}
        </div>

        ${
          isAnswered
            ? `<div style="margin-top: 14px; padding: 10px 14px; border-radius: 8px; font-weight:600; background: ${
                isCurCorrect ? "var(--success-bg)" : "var(--danger-bg)"
              }; color: ${isCurCorrect ? "var(--success)" : "var(--danger)"};">
                ${
                  isCurCorrect
                    ? `✅ Верно! Вы получаете +${formatScore(ptsPerQ)} балл(а).`
                    : `❌ Неверно. Правильный ответ подсвечен зелёным цветом.`
                }
              </div>`
            : ""
        }

        <div class="quiz-nav-footer">
          <button
            type="button"
            class="btn btn-secondary"
            id="quizPrevBtn"
            ${state.quizCurrentIdx === 0 ? "disabled" : ""}
          >
            ← Предыдущий
          </button>

          ${
            state.quizCurrentIdx < total - 1
              ? `<button type="button" class="btn btn-primary" id="quizNextBtn">
                  Следующий вопрос →
                </button>`
              : `<button type="button" class="btn btn-success" id="quizFinishFinalBtn">
                  🏁 Завершить тест и узнать баллы
                </button>`
          }
        </div>
      </div>
    `;

    document.getElementById("quizExitToHubBtn")?.addEventListener("click", () => {
      if (answeredCount > 0 && !confirm("Прервать текущую попытку и выйти в меню предмета?")) {
        return;
      }
      state.viewerSubscreen = "closed_hub";
      render();
    });

    document.getElementById("quizFinishEarlyBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "closed_result";
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    document.getElementById("quizFinishFinalBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "closed_result";
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    root.querySelectorAll(".js-quiz-minipage").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.quizMiniPage = parseInt(btn.getAttribute("data-page"), 10) || 0;
        renderClosedQuizScreen(root);
      });
    });

    root.querySelectorAll(".js-jump-question").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-idx"), 10) || 0;
        goToQuizQuestion(idx);
      });
    });

    root.querySelectorAll(".js-pick-option").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (cur.selectedIdx !== null) return;
        const optIdx = parseInt(btn.getAttribute("data-opt"), 10);
        cur.selectedIdx = optIdx;
        renderClosedQuizScreen(root);
      });
    });

    document.getElementById("quizPrevBtn")?.addEventListener("click", () => {
      if (state.quizCurrentIdx > 0) goToQuizQuestion(state.quizCurrentIdx - 1);
    });

    document.getElementById("quizNextBtn")?.addEventListener("click", () => {
      if (state.quizCurrentIdx < total - 1) goToQuizQuestion(state.quizCurrentIdx + 1);
    });
  }

  function goToQuizQuestion(targetIdx) {
    state.quizCurrentIdx = targetIdx;
    state.quizMiniPage = Math.floor(targetIdx / MINI_PAGE_SIZE);
    render();
  }

  function renderClosedResultScreen(root) {
    const t = state.activeTest;
    const list = state.quizQuestions;
    const total = list.length;
    const ptsPerQ = Number(t.pointsPerQuestion) || 1;

    const correctList = list.filter(
      (q) => q.selectedIdx !== null && q.options[q.selectedIdx]?.isCorrect
    );
    const wrongList = list.filter(
      (q) => q.selectedIdx !== null && !q.options[q.selectedIdx]?.isCorrect
    );
    const skippedList = list.filter((q) => q.selectedIdx === null);

    const earnedPoints = correctList.length * ptsPerQ;
    const maxPoints = total * ptsPerQ;
    const percent = total > 0 ? Math.round((correctList.length / total) * 100) : 0;

    root.innerHTML = `
      <div class="card">
        <div class="score-hero">
          <div class="muted-text" style="font-weight:600; margin-bottom:6px;">ИТОГОВЫЙ РЕЗУЛЬТАТ ТЕСТА</div>
          <div class="score-big">${formatScore(earnedPoints)} / ${formatScore(maxPoints)} баллов</div>
          <div style="font-size:1.05rem; font-weight:600; margin-top:6px;">
            Точность: ${percent}% (${correctList.length} из ${total} правильных)
          </div>
          <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap; margin-top:14px;">
            <span class="badge badge-success">✓ Верно: ${correctList.length}</span>
            <span class="badge badge-danger">✕ Ошибок: ${wrongList.length}</span>
            <span class="badge badge-closed">Пропущено: ${skippedList.length}</span>
          </div>
        </div>

        <div style="display:flex; justify-content:center; gap:12px; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary" id="resBackHubBtn">
            ← В меню предмета
          </button>
          <button type="button" class="btn btn-primary" id="resRetrySameBtn">
            🔄 Пройти заново
          </button>
          ${
            wrongList.length > 0
              ? `<button type="button" class="btn btn-danger" id="resRetryMistakesBtn">
                  🎯 Проработать только ошибки (${wrongList.length})
                </button>`
              : ""
          }
        </div>
      </div>

      ${
        wrongList.length > 0
          ? `<div class="card">
              <h3 style="margin-bottom: 14px;">🧐 Разбор допущенных ошибок (${wrongList.length})</h3>
              ${wrongList
                .map((q) => {
                  const rightOpt = q.options.find((o) => o.isCorrect);
                  const chosenOpt = q.options[q.selectedIdx];
                  return `
                    <div style="padding:14px 0; border-bottom:1px solid var(--border);">
                      <div class="badge badge-closed" style="margin-bottom:6px;">Вопрос №${q.originalNumber}</div>
                      <div style="font-weight:600; margin-bottom:10px; white-space:pre-line;">${escapeHtml(q.text)}</div>
                      ${renderImagesHtml(q.images)}
                      <div style="font-size:0.92rem; color:var(--danger); margin-bottom:4px;">
                        ✕ Ваш ответ: <strong>${escapeHtml(chosenOpt?.text || "—")}</strong>
                      </div>
                      <div style="font-size:0.92rem; color:var(--success);">
                        ✓ Правильный ответ: <strong>${escapeHtml(rightOpt?.text || "—")}</strong>
                      </div>
                    </div>
                  `;
                })
                .join("")}
            </div>`
          : ""
      }
    `;

    document.getElementById("resBackHubBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "closed_hub";
      render();
    });

    document.getElementById("resRetrySameBtn")?.addEventListener("click", () => {
      const resetSource = list.map((q) => {
        const correctIndex = q.options.findIndex((o) => o.isCorrect);
        return {
          number: q.originalNumber,
          text: q.text,
          images: q.images,
          options: q.options.map((o) => o.text),
          correctIndex
        };
      });
      startClosedQuiz(resetSource, true);
    });

    document.getElementById("resRetryMistakesBtn")?.addEventListener("click", () => {
      const mistakesSource = wrongList.map((q) => {
        const correctIndex = q.options.findIndex((o) => o.isCorrect);
        return {
          number: q.originalNumber,
          text: q.text,
          images: q.images,
          options: q.options.map((o) => o.text),
          correctIndex
        };
      });
      startClosedQuiz(mistakesSource, false);
    });
  }

  // ==================== ОТКРЫТЫЙ ЭКЗАМЕН: ХАБ, ЧТЕНИЕ И СДАЧА ИИ-ЭКЗАМЕНАТОРУ ====================

  function groupQuestionsIntoTickets(test) {
    const perTicket = Number(test.questionsPerTicket) || 5;
    const ticketsMap = new Map();

    test.questions.forEach((q, idx) => {
      const tNum = Number(q.ticketNumber) || Math.floor(idx / perTicket) + 1;
      if (!ticketsMap.has(tNum)) ticketsMap.set(tNum, []);
      ticketsMap.get(tNum).push({ ...q, _globalNumber: idx + 1 });
    });

    return Array.from(ticketsMap.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([ticketNumber, questions]) => ({ ticketNumber, questions }));
  }

  function renderOpenTestHub(root) {
    const t = state.activeTest;
    const isTicketsMode = t.openVariant === "tickets";
    const pts = Number(t.pointsPerQuestion) || 10;
    const perTicket = Number(t.questionsPerTicket) || 5;
    const tickets = isTicketsMode ? groupQuestionsIntoTickets(t) : [];

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="backToHomeFromOpenBtn" style="margin-bottom: 10px;">
            ← К списку предметов
          </button>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <h1 class="page-title">${escapeHtml(t.subject)}</h1>
            <span class="badge badge-open">
              ${isTicketsMode ? `Открытый экзамен (по билетам)` : `Открытый экзамен (общий список вопросов)`}
            </span>
          </div>
          <p class="page-desc">
            ${
              isTicketsMode
                ? `Билетов: <strong>${tickets.length}</strong> • Всего вопросов: <strong>${t.questions.length}</strong> • 1 вопрос = <strong>${formatScore(pts)} баллов</strong> (полный билет: <strong>${formatScore(perTicket * pts)} баллов</strong>)`
                : `Всего вопросов: <strong>${t.questions.length}</strong> • 1 вопрос = <strong>${formatScore(pts)} баллов</strong> (тренировочный сет из 5 вопросов = <strong>${formatScore(5 * pts)} баллов</strong>)`
            }
          </p>
        </div>
      </div>

      ${
        isTicketsMode
          ? `
            <!-- 4 режима для открытого теста С БИЛЕТАМИ -->
            <div class="mode-options-grid">
              <button type="button" class="action-tile" id="btnOpenReadTickets">
                <span class="action-tile-icon">📚</span>
                <span class="action-tile-title">Читать все билеты подряд</span>
                <span class="action-tile-desc">Чтение билетов с эталонными ответами и картинками с удобным переключением между билетами.</span>
              </button>

              <button type="button" class="action-tile" id="btnOpenRandomTicket">
                <span class="action-tile-icon">🎲</span>
                <span class="action-tile-title">Работать случайный билет</span>
                <span class="action-tile-desc">Вам выпадет случайный билет из ${tickets.length}. Запишите ответы в 5 полей, а ИИ-экзаменатор проверит и выставит баллы.</span>
              </button>

              <button type="button" class="action-tile" id="btnOpenTogglePickTicket">
                <span class="action-tile-icon">🎟️</span>
                <span class="action-tile-title">Выбрать билет по номеру</span>
                <span class="action-tile-desc">Сдать конкретный билет под выбранным вами номером строгому ИИ-экзаменатору.</span>
              </button>

              <button type="button" class="action-tile" id="btnOpenToggleSingleQuestion">
                <span class="action-tile-icon">💬</span>
                <span class="action-tile-title">Спросить отдельный вопрос</span>
                <span class="action-tile-desc">Выбрать любой отдельный вопрос из списка и сдать ответ на проверку ИИ (от 0 до ${formatScore(pts)} баллов).</span>
              </button>
            </div>

            <!-- Панель выбора номера билета -->
            <div class="card hidden" id="pickTicketPanel" style="margin-top: 18px;">
              <h3 style="margin-bottom: 12px;">🎟️ Выберите номер билета</h3>
              <div style="display:flex; flex-wrap:wrap; gap:8px;">
                ${tickets
                  .map(
                    (tk, idx) => `
                  <button type="button" class="btn btn-secondary js-start-ticket" data-tidx="${idx}">
                    Билет №${tk.ticketNumber}
                  </button>
                `
                  )
                  .join("")}
              </div>
            </div>
          `
          : `
            <!-- 3 режима для открытого теста БЕЗ БИЛЕТОВ -->
            <div class="mode-options-grid">
              <button type="button" class="action-tile" id="btnOpenReadAllQuestions">
                <span class="action-tile-icon">📚</span>
                <span class="action-tile-title">Читать все вопросы</span>
                <span class="action-tile-desc">Просмотр всех ${t.questions.length} вопросов с эталонными ответами, поиском и переключением страниц.</span>
              </button>

              <button type="button" class="action-tile" id="btnOpenRandomFive">
                <span class="action-tile-icon">🎲</span>
                <span class="action-tile-title">Работать 5 случайных вопросов</span>
                <span class="action-tile-desc">Экзаменационная тренировка из 5 случайных вопросов (${formatScore(5 * pts)} баллов) с проверкой ИИ-ботом.</span>
              </button>

              <button type="button" class="action-tile" id="btnOpenToggleSingleQuestion">
                <span class="action-tile-icon">💬</span>
                <span class="action-tile-title">Спросить любой отдельный вопрос</span>
                <span class="action-tile-desc">Выберите интересующий вопрос из списка, напишите ответ и получите разбор и оценку от 0 до ${formatScore(pts)}.</span>
              </button>
            </div>
          `
      }

      <!-- Панель выбора любого отдельного вопроса -->
      <div class="card hidden" id="pickSingleQuestionPanel" style="margin-top: 18px;">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:12px; flex-wrap:wrap;">
          <h3>💬 Выберите вопрос для сдачи ИИ-экзаменатору</h3>
          <input type="search" id="singleQuestionFilterInput" class="input-control" style="max-width:300px;" placeholder="🔍 Поиск вопроса..." />
        </div>
        <div id="singleQuestionsListContainer" style="max-height: 360px; overflow-y: auto; display:flex; flex-direction:column; gap:8px;">
          ${renderSingleQuestionPickerItems(t.questions, "")}
        </div>
      </div>
    `;

    document.getElementById("backToHomeFromOpenBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "home";
      render();
    });

    // Обработчики для билетов
    document.getElementById("btnOpenReadTickets")?.addEventListener("click", () => {
      state.openReadTicketIdx = 0;
      state.openHideAnswers = false;
      state.viewerSubscreen = "open_read_tickets";
      render();
    });

    document.getElementById("btnOpenRandomTicket")?.addEventListener("click", () => {
      if (!tickets.length) return;
      const randIdx = Math.floor(Math.random() * tickets.length);
      const chosen = tickets[randIdx];
      startOpenExamSession(`Билет №${chosen.ticketNumber} (случайный выбор)`, chosen.questions);
    });

    document.getElementById("btnOpenTogglePickTicket")?.addEventListener("click", () => {
      document.getElementById("pickSingleQuestionPanel")?.classList.add("hidden");
      document.getElementById("pickTicketPanel")?.classList.toggle("hidden");
    });

    root.querySelectorAll(".js-start-ticket").forEach((btn) => {
      btn.addEventListener("click", () => {
        const tidx = parseInt(btn.getAttribute("data-tidx"), 10) || 0;
        const chosen = tickets[tidx];
        if (chosen) {
          startOpenExamSession(`Экзаменационный билет №${chosen.ticketNumber}`, chosen.questions);
        }
      });
    });

    // Обработчики для режима без билетов
    document.getElementById("btnOpenReadAllQuestions")?.addEventListener("click", () => {
      state.readPage = 0;
      state.readSearch = "";
      state.openHideAnswers = false;
      state.viewerSubscreen = "open_read_questions";
      render();
    });

    document.getElementById("btnOpenRandomFive")?.addEventListener("click", () => {
      const picked = shuffleArray(
        t.questions.map((q, idx) => ({ ...q, _globalNumber: idx + 1 }))
      ).slice(0, Math.min(5, t.questions.length));
      startOpenExamSession("5 случайных вопросов", picked);
    });

    // Выбор отдельного вопроса (общий для обоих вариантов открытого экзамена)
    document.getElementById("btnOpenToggleSingleQuestion")?.addEventListener("click", () => {
      document.getElementById("pickTicketPanel")?.classList.add("hidden");
      document.getElementById("pickSingleQuestionPanel")?.classList.toggle("hidden");
    });

    const bindSingleQuestionButtons = () => {
      root.querySelectorAll(".js-pick-single-open-q").forEach((btn) => {
        btn.addEventListener("click", () => {
          const qIdx = parseInt(btn.getAttribute("data-qidx"), 10) || 0;
          const qObj = t.questions[qIdx];
          if (qObj) {
            startOpenExamSession(`Отдельный вопрос №${qIdx + 1}`, [
              { ...qObj, _globalNumber: qIdx + 1 }
            ]);
          }
        });
      });
    };
    bindSingleQuestionButtons();

    document.getElementById("singleQuestionFilterInput")?.addEventListener("input", (e) => {
      const container = document.getElementById("singleQuestionsListContainer");
      if (container) {
        container.innerHTML = renderSingleQuestionPickerItems(t.questions, e.target.value);
        bindSingleQuestionButtons();
      }
    });
  }

  function renderSingleQuestionPickerItems(questions, filterText) {
    const qLower = (filterText || "").trim().toLowerCase();
    const matched = questions
      .map((q, idx) => ({ q, idx }))
      .filter(({ q, idx }) => {
        if (!qLower) return true;
        return (
          (q.question || "").toLowerCase().includes(qLower) || String(idx + 1) === qLower
        );
      });

    if (!matched.length) {
      return `<p class="muted-text">Вопросы по запросу не найдены.</p>`;
    }

    return matched
      .map(
        ({ q, idx }) => `
        <div class="test-item-card js-pick-single-open-q" data-qidx="${idx}" style="padding:11px 14px;">
          <div style="font-size:0.93rem;">
            <strong>№${idx + 1}.</strong> ${escapeHtml(q.question)}
            ${q.images && q.images.length ? `<span class="badge badge-open" style="margin-left:6px;">🖼️ С картинкой</span>` : ""}
          </div>
          <span class="btn btn-open btn-sm" style="flex-shrink:0;">Сдать →</span>
        </div>
      `
      )
      .join("");
  }

  function renderOpenReadTicketsScreen(root) {
    const t = state.activeTest;
    const tickets = groupQuestionsIntoTickets(t);
    if (!tickets.length) {
      state.viewerSubscreen = "open_hub";
      return render();
    }
    if (state.openReadTicketIdx >= tickets.length) state.openReadTicketIdx = tickets.length - 1;
    if (state.openReadTicketIdx < 0) state.openReadTicketIdx = 0;

    const currentTicket = tickets[state.openReadTicketIdx];

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="backFromReadTicketsBtn" style="margin-bottom: 10px;">
            ← Назад в меню экзамена
          </button>
          <h1 class="page-title">📚 ${escapeHtml(t.subject)} — Чтение билетов</h1>
        </div>
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:0.9rem; font-weight:600;">
            <input type="checkbox" id="chkHideRefAnswers" ${state.openHideAnswers ? "checked" : ""} />
            Скрыть ответы для самопроверки
          </label>
          <button type="button" class="btn btn-open btn-sm" id="practiceThisTicketBtn">
            ✍️ Сдать этот билет ИИ
          </button>
        </div>
      </div>

      <!-- Переключатель билетов -->
      <div class="card" style="padding: 14px 16px; margin-bottom: 18px;">
        <div style="font-size:0.84rem; font-weight:700; color:var(--text-secondary); margin-bottom:8px;">
          Переключение между билетами (всего ${tickets.length}):
        </div>
        <div class="minipages-bar" style="border-bottom:none; margin-bottom:0; padding-bottom:0;">
          ${tickets
            .map(
              (tk, idx) => `
              <button type="button" class="minipage-tab ${idx === state.openReadTicketIdx ? "active" : ""} js-switch-read-ticket" data-idx="${idx}">
                Билет №${tk.ticketNumber}
              </button>
            `
            )
            .join("")}
        </div>
      </div>

      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px;">
          <h2>🎟️ Билет №${currentTicket.ticketNumber}</h2>
          <span class="badge badge-open">Вопросов: ${currentTicket.questions.length}</span>
        </div>

        ${currentTicket.questions
          .map(
            (q, qIdx) => `
            <div class="ticket-question-block">
              <div class="ticket-q-header">
                <span class="badge badge-open">Вопрос ${qIdx + 1} (в базе №${q._globalNumber})</span>
              </div>
              <div style="font-weight:700; font-size:1.05rem; white-space:pre-line;">${escapeHtml(q.question)}</div>
              ${renderImagesHtml(q.images)}
              ${
                state.openHideAnswers
                  ? `<details style="margin-top:10px;">
                      <summary style="cursor:pointer; font-weight:600; color:var(--open-accent);">Показать эталонный ответ</summary>
                      <div class="reference-answer-box">${escapeHtml(q.referenceAnswer || "Эталонный ответ не указан в документе.")}</div>
                    </details>`
                  : `<div class="reference-answer-box">${escapeHtml(q.referenceAnswer || "Эталонный ответ не указан в документе.")}</div>`
              }
            </div>
          `
          )
          .join("")}

        <div class="quiz-nav-footer">
          <button type="button" class="btn btn-secondary" id="prevTicketReadBtn" ${state.openReadTicketIdx === 0 ? "disabled" : ""}>
            ← Предыдущий билет
          </button>
          <button type="button" class="btn btn-primary" id="nextTicketReadBtn" ${state.openReadTicketIdx >= tickets.length - 1 ? "disabled" : ""}>
            Следующий билет →
          </button>
        </div>
      </div>
    `;

    document.getElementById("backFromReadTicketsBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "open_hub";
      render();
    });

    document.getElementById("chkHideRefAnswers")?.addEventListener("change", (e) => {
      state.openHideAnswers = e.target.checked;
      renderOpenReadTicketsScreen(root);
    });

    document.getElementById("practiceThisTicketBtn")?.addEventListener("click", () => {
      startOpenExamSession(
        `Экзаменационный билет №${currentTicket.ticketNumber}`,
        currentTicket.questions
      );
    });

    root.querySelectorAll(".js-switch-read-ticket").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.openReadTicketIdx = parseInt(btn.getAttribute("data-idx"), 10) || 0;
        renderOpenReadTicketsScreen(root);
      });
    });

    document.getElementById("prevTicketReadBtn")?.addEventListener("click", () => {
      if (state.openReadTicketIdx > 0) {
        state.openReadTicketIdx--;
        renderOpenReadTicketsScreen(root);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });

    document.getElementById("nextTicketReadBtn")?.addEventListener("click", () => {
      if (state.openReadTicketIdx < tickets.length - 1) {
        state.openReadTicketIdx++;
        renderOpenReadTicketsScreen(root);
        window.scrollTo({ top: 0, behavior: "smooth" });
      }
    });
  }

  function renderOpenReadQuestionsScreen(root) {
    const t = state.activeTest;
    const query = state.readSearch.trim().toLowerCase();

    const filtered = t.questions
      .map((q, idx) => ({ ...q, _globalNumber: idx + 1 }))
      .filter((q) => {
        if (!query) return true;
        return (
          (q.question || "").toLowerCase().includes(query) ||
          (q.referenceAnswer || "").toLowerCase().includes(query) ||
          String(q._globalNumber) === query
        );
      });

    const pageSize = 15;
    const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
    if (state.readPage >= totalPages) state.readPage = totalPages - 1;
    if (state.readPage < 0) state.readPage = 0;

    const slice = filtered.slice(state.readPage * pageSize, (state.readPage + 1) * pageSize);

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="backFromOpenReadQBtn" style="margin-bottom: 10px;">
            ← Назад в меню экзамена
          </button>
          <h1 class="page-title">📚 ${escapeHtml(t.subject)} — Все вопросы и ответы</h1>
          <p class="page-desc">Показано вопросов: <strong>${filtered.length}</strong> из ${t.questions.length}</p>
        </div>
        <div style="display:flex; flex-direction:column; gap:8px; min-width:270px;">
          <input
            type="search"
            id="openReadSearchInput"
            class="input-control"
            placeholder="🔍 Поиск по вопросам и ответам..."
            value="${escapeHtml(state.readSearch)}"
          />
          <label style="display:flex; align-items:center; gap:8px; cursor:pointer; font-size:0.86rem; font-weight:600;">
            <input type="checkbox" id="chkHideOpenQAnswers" ${state.openHideAnswers ? "checked" : ""} />
            Скрыть эталонные ответы для самопроверки
          </label>
        </div>
      </div>

      ${renderMiniPagesBarHtml(totalPages, state.readPage, filtered.length, pageSize, "js-open-q-page")}

      ${
        slice.length === 0
          ? `<div class="card"><p class="muted-text">По запросу ничего не найдено.</p></div>`
          : slice
              .map(
                (q) => `
              <div class="ticket-question-block">
                <div class="ticket-q-header">
                  <span class="badge badge-open">Вопрос №${q._globalNumber}</span>
                  <button type="button" class="btn btn-open btn-sm js-practice-one-from-read" data-gnum="${q._globalNumber}">
                    ✍️ Ответить ИИ
                  </button>
                </div>
                <div style="font-weight:700; font-size:1.05rem; white-space:pre-line;">${escapeHtml(q.question)}</div>
                ${renderImagesHtml(q.images)}
                ${
                  state.openHideAnswers
                    ? `<details style="margin-top:10px;">
                        <summary style="cursor:pointer; font-weight:600; color:var(--open-accent);">Показать эталонный ответ</summary>
                        <div class="reference-answer-box">${escapeHtml(q.referenceAnswer || "Эталонный ответ не указан.")}</div>
                      </details>`
                    : `<div class="reference-answer-box">${escapeHtml(q.referenceAnswer || "Эталонный ответ не указан.")}</div>`
                }
              </div>
            `
              )
              .join("")
      }

      ${renderMiniPagesBarHtml(totalPages, state.readPage, filtered.length, pageSize, "js-open-q-page")}
    `;

    document.getElementById("backFromOpenReadQBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "open_hub";
      render();
    });

    document.getElementById("chkHideOpenQAnswers")?.addEventListener("change", (e) => {
      state.openHideAnswers = e.target.checked;
      renderOpenReadQuestionsScreen(root);
    });

    document.getElementById("openReadSearchInput")?.addEventListener("input", (e) => {
      state.readSearch = e.target.value;
      state.readPage = 0;
      const pos = e.target.selectionStart;
      renderOpenReadQuestionsScreen(root);
      const next = document.getElementById("openReadSearchInput");
      if (next) {
        next.focus();
        next.setSelectionRange(pos, pos);
      }
    });

    root.querySelectorAll(".js-open-q-page").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.readPage = parseInt(btn.getAttribute("data-page"), 10) || 0;
        renderOpenReadQuestionsScreen(root);
        window.scrollTo({ top: 0, behavior: "smooth" });
      });
    });

    root.querySelectorAll(".js-practice-one-from-read").forEach((btn) => {
      btn.addEventListener("click", () => {
        const gnum = parseInt(btn.getAttribute("data-gnum"), 10) || 1;
        const qObj = t.questions[gnum - 1];
        if (qObj) {
          startOpenExamSession(`Отдельный вопрос №${gnum}`, [{ ...qObj, _globalNumber: gnum }]);
        }
      });
    });
  }

  function startOpenExamSession(title, questionsList) {
    const pts = Number(state.activeTest?.pointsPerQuestion) || 10;
    state.openExamTitle = title;
    state.openExamQuestions = questionsList.map((q, idx) => ({
      questionNumber: idx + 1,
      globalNumber: q._globalNumber || q.number || idx + 1,
      question: q.question,
      referenceAnswer: q.referenceAnswer || "",
      images: q.images || [],
      maxPoints: pts,
      studentAnswer: ""
    }));
    state.openGradingInProgress = false;
    state.openGradingReport = null;
    state.viewerSubscreen = "open_exam";
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderOpenExamScreen(root) {
    const t = state.activeTest;
    const qs = state.openExamQuestions;
    const maxTotal = qs.reduce((acc, q) => acc + q.maxPoints, 0);

    if (state.openGradingInProgress) {
      root.innerHTML = `
        <div class="card loading-state" style="padding: 64px 24px;">
          <div class="spinner"></div>
          <h2>🤖 Строгий экзаменатор проверяет ваши ответы...</h2>
          <p class="muted-text" style="max-width: 520px;">
            Модель <code>gemini-3.5-flash-lite</code> внимательно читает каждый ответ до конца, проверяет фактическую точность, даты, определения и выставляет объективные баллы.
          </p>
        </div>
      `;
      return;
    }

    root.innerHTML = `
      <div class="page-header">
        <div>
          <button type="button" class="btn btn-secondary btn-sm" id="exitOpenExamBtn" style="margin-bottom: 10px;">
            ← Выйти в меню предмета
          </button>
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <h1 class="page-title">${escapeHtml(t.subject)} — ${escapeHtml(state.openExamTitle)}</h1>
            <span class="badge badge-open">Максимум: ${formatScore(maxTotal)} баллов</span>
          </div>
          <p class="page-desc">
            Запишите развёрнутые ответы в поля ниже. Дословного совпадения с конспектом не требуется — главное точно передать смысл, ключевые определения, даты, имена и термины.
          </p>
        </div>
      </div>

      <!-- Список вопросов билета + поля для ввода ответа -->
      ${qs
        .map(
          (q, idx) => `
          <div class="ticket-question-block">
            <div class="ticket-q-header">
              <span class="badge badge-open">
                Вопрос ${idx + 1} из ${qs.length} (№${q.globalNumber} в базе)
              </span>
              <span class="muted-text" style="font-size:0.84rem; font-weight:600;">
                От 0 до ${formatScore(q.maxPoints)} баллов
              </span>
            </div>

            <div style="font-size:1.08rem; font-weight:700; margin-bottom: 12px; white-space:pre-line;">${escapeHtml(q.question)}</div>
            ${renderImagesHtml(q.images)}

            <div class="form-group" style="margin-bottom:0;">
              <label class="form-label" for="openAnsInput_${idx}">Ваш ответ на вопрос №${idx + 1}:</label>
              <textarea
                id="openAnsInput_${idx}"
                class="textarea-control js-open-answer-textarea"
                data-idx="${idx}"
                rows="6"
                placeholder="Введите ваш подробный ответ (определения, ключевые тезисы, даты, имена, примеры)..."
              >${escapeHtml(q.studentAnswer)}</textarea>
            </div>
          </div>
        `
        )
        .join("")}

      <div class="card" style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px;">
        <div class="muted-text">
          Проверьте, что ответили на все вопросы перед завершением.
        </div>
        <button type="button" class="btn btn-open btn-lg" id="submitOpenExamToAiBtn">
          🤖 Завершить и отправить на проверку ИИ
        </button>
      </div>
    `;

    document.getElementById("exitOpenExamBtn")?.addEventListener("click", () => {
      const hasTyped = qs.some((q) => q.studentAnswer.trim().length > 0);
      if (hasTyped && !confirm("Выйти? Введённые ответы не будут сохранены.")) return;
      state.viewerSubscreen = "open_hub";
      render();
    });

    root.querySelectorAll(".js-open-answer-textarea").forEach((ta) => {
      ta.addEventListener("input", () => {
        const idx = parseInt(ta.getAttribute("data-idx"), 10) || 0;
        if (state.openExamQuestions[idx]) {
          state.openExamQuestions[idx].studentAnswer = ta.value;
        }
      });
    });

    document.getElementById("submitOpenExamToAiBtn")?.addEventListener("click", async () => {
      state.openGradingInProgress = true;
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });

      try {
        const report = await window.AIGrader.gradeExamAnswers(state.openExamQuestions);
        state.openGradingReport = report;
        state.openGradingInProgress = false;
        state.viewerSubscreen = "open_result";
        render();
        window.scrollTo({ top: 0, behavior: "smooth" });
      } catch (err) {
        state.openGradingInProgress = false;
        render();
        showToast(err.message || "Ошибка при обращении к ИИ-экзаменатору.", "error");
      }
    });
  }

  function renderOpenResultScreen(root) {
    const t = state.activeTest;
    const rep = state.openGradingReport;
    if (!rep) {
      state.viewerSubscreen = "open_hub";
      return render();
    }

    const percent =
      rep.maxTotalScore > 0 ? Math.round((rep.totalScore / rep.maxTotalScore) * 100) : 0;

    root.innerHTML = `
      <div class="card">
        <div class="score-hero">
          <div class="muted-text" style="font-weight:700; margin-bottom:6px;">
            ОЦЕНКА СТРОГОГО ЭКЗАМЕНАТОРА (${escapeHtml(state.openExamTitle)})
          </div>
          <div class="score-big" style="color:var(--open-accent);">
            ${formatScore(rep.totalScore)} / ${formatScore(rep.maxTotalScore)} баллов
          </div>
          <div style="font-size:1rem; font-weight:600; margin-top:4px;">
            Результат: ${percent}% • Модель: <code>${escapeHtml(rep.modelUsed)}</code>
          </div>
          <p style="max-width:740px; margin:14px auto 0; color:var(--text-secondary); font-size:0.95rem;">
            ${escapeHtml(rep.overallSummary)}
          </p>
        </div>

        <div style="display:flex; justify-content:center; gap:12px; flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary" id="openResBackHubBtn">
            ← В меню экзамена
          </button>
          <button type="button" class="btn btn-primary" id="openResEditRetryBtn">
            ✍️ Доработать свои ответы и пересдать
          </button>
          ${
            t.openVariant === "tickets"
              ? `<button type="button" class="btn btn-open" id="openResNextRandomTicketBtn">
                  🎲 Следующий случайный билет
                </button>`
              : `<button type="button" class="btn btn-open" id="openResNextRandomFiveBtn">
                  🎲 Новые 5 случайных вопросов
                </button>`
          }
        </div>
      </div>

      ${rep.results
        .map((item, idx) => {
          const scoreBadgeClass =
            item.score >= item.maxPoints * 0.75
              ? "badge-success"
              : item.score >= item.maxPoints * 0.4
              ? "badge-warning"
              : "badge-danger";

          return `
            <div class="card">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:10px;">
                <span class="badge badge-open">Вопрос ${idx + 1}</span>
                <div style="display:flex; align-items:center; gap:8px;">
                  <span style="font-weight:700; font-size:0.9rem;">${escapeHtml(item.verdict)}</span>
                  <span class="badge ${scoreBadgeClass}" style="font-size:0.92rem; padding:6px 12px;">
                    Оценка: ${formatScore(item.score)} / ${formatScore(item.maxPoints)}
                  </span>
                </div>
              </div>

              <div style="font-weight:700; font-size:1.05rem; margin-bottom:10px; white-space:pre-line;">${escapeHtml(item.question)}</div>
              ${renderImagesHtml(item.images)}

              <div style="padding:12px 14px; border-radius:8px; background:var(--bg-subtle); margin-bottom:12px;">
                <div style="font-size:0.8rem; font-weight:700; color:var(--text-muted); margin-bottom:4px;">ВАШ ОТВЕТ:</div>
                <div style="white-space:pre-line; font-size:0.93rem;">${
                  item.studentAnswer && item.studentAnswer.trim()
                    ? escapeHtml(item.studentAnswer)
                    : "<em>(Ответ не был записан)</em>"
                }</div>
              </div>

              <div class="ai-feedback-grid">
                <div class="feedback-panel good">
                  <div class="feedback-panel-title">✅ Что написано верно:</div>
                  <div>${escapeHtml(item.correctPoints)}</div>
                </div>

                <div class="feedback-panel missed">
                  <div class="feedback-panel-title">⚠️ Что упущено (определения, даты, имена, термины):</div>
                  <div>${escapeHtml(item.missedDetails)}</div>
                </div>

                <div class="feedback-panel errors">
                  <div class="feedback-panel-title">🔧 Ошибки и что нужно исправить / подучить:</div>
                  <div>${escapeHtml(item.errorsToFix)}</div>
                </div>

                ${
                  item.detailedFeedback
                    ? `<div class="feedback-panel comment">
                        <div class="feedback-panel-title">🎓 Итоговый комментарий экзаменатора:</div>
                        <div>${escapeHtml(item.detailedFeedback)}</div>
                      </div>`
                    : ""
                }
              </div>

              ${
                item.referenceAnswer
                  ? `<details style="margin-top: 14px;">
                      <summary style="cursor:pointer; font-weight:700; color:var(--open-accent);">
                        📖 Сверить с эталонным ответом из конспекта
                      </summary>
                      <div class="reference-answer-box">${escapeHtml(item.referenceAnswer)}</div>
                    </details>`
                  : ""
              }
            </div>
          `;
        })
        .join("")}
    `;

    document.getElementById("openResBackHubBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "open_hub";
      render();
    });

    document.getElementById("openResEditRetryBtn")?.addEventListener("click", () => {
      state.viewerSubscreen = "open_exam";
      render();
      window.scrollTo({ top: 0, behavior: "smooth" });
    });

    document.getElementById("openResNextRandomTicketBtn")?.addEventListener("click", () => {
      const tickets = groupQuestionsIntoTickets(t);
      if (!tickets.length) return;
      const chosen = tickets[Math.floor(Math.random() * tickets.length)];
      startOpenExamSession(`Билет №${chosen.ticketNumber} (случайный выбор)`, chosen.questions);
    });

    document.getElementById("openResNextRandomFiveBtn")?.addEventListener("click", () => {
      const picked = shuffleArray(
        t.questions.map((q, idx) => ({ ...q, _globalNumber: idx + 1 }))
      ).slice(0, Math.min(5, t.questions.length));
      startOpenExamSession("5 случайных вопросов", picked);
    });
  }

  // ==================== РЕЖИМ СОЗДАТЕЛЯ (ПАРОЛЬ: ghrdmbd) ====================

  function requestCreatorMode() {
    if (state.isCreatorAuthed) {
      state.mode = "creator";
      render();
    } else {
      openPasswordModal();
    }
  }

  function renderCreatorMode(root) {
    root.innerHTML = `
      <div class="page-header">
        <div>
          <h1 class="page-title">🛠️ Панель создателя</h1>
          <p class="page-desc">Добавляйте закрытые и открытые тесты из <code>.docx</code>, редактируйте вопросы и публикуйте их для одногруппников.</p>
        </div>
        <button type="button" class="btn btn-secondary btn-sm" id="logoutCreatorBtn">
          🔒 Выйти из режима создателя
        </button>
      </div>

      <div class="tabs-nav">
        <button type="button" class="tab-btn ${state.creatorTab === "create" ? "active" : ""}" data-tab="create">
          ➕ ${state.draftTest.id ? "Редактирование теста" : "Добавить тест (.docx)"}
        </button>
        <button type="button" class="tab-btn ${state.creatorTab === "list" ? "active" : ""}" data-tab="list">
          📚 Созданные тесты (${state.summaries.length})
        </button>
        <button type="button" class="tab-btn ${state.creatorTab === "publish" ? "active" : ""}" data-tab="publish">
          🌐 Публикация для одногруппников и настройки ИИ
        </button>
      </div>

      <div id="creatorTabContainer"></div>
    `;

    document.getElementById("logoutCreatorBtn")?.addEventListener("click", () => {
      state.isCreatorAuthed = false;
      sessionStorage.removeItem("examprep_creator_authed");
      state.mode = "viewer";
      state.viewerSubscreen = "home";
      showToast("Вы вышли из режима создателя.");
      render();
    });

    root.querySelectorAll(".tab-btn[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.creatorTab = btn.getAttribute("data-tab");
        renderCreatorMode(root);
      });
    });

    const container = document.getElementById("creatorTabContainer");
    if (state.creatorTab === "create") {
      renderCreatorEditorTab(container);
    } else if (state.creatorTab === "list") {
      renderCreatorListTab(container);
    } else if (state.creatorTab === "publish") {
      renderCreatorPublishTab(container);
    }
  }

  function renderCreatorEditorTab(container) {
    const d = state.draftTest;
    const existingSubjects = Array.from(new Set(state.summaries.map((s) => s.subject)));
    const unresolvedQuestions =
      d.type === "closed" ? d.questions.filter((q) => q.correctIndex < 0) : [];

    // Фильтруем список вопросов в редакторе
    const indexedQuestions = d.questions
      .map((q, realIdx) => ({ q, realIdx }))
      .filter(({ q }) => {
        if (d.type === "closed" && state.editorFilterUnresolved) {
          return q.correctIndex < 0;
        }
        return true;
      });

    const totalEditorPages = Math.max(1, Math.ceil(indexedQuestions.length / EDITOR_PAGE_SIZE));
    if (state.editorPage >= totalEditorPages) state.editorPage = totalEditorPages - 1;
    if (state.editorPage < 0) state.editorPage = 0;

    const pageSlice = indexedQuestions.slice(
      state.editorPage * EDITOR_PAGE_SIZE,
      (state.editorPage + 1) * EDITOR_PAGE_SIZE
    );

    container.innerHTML = `
      <div class="card">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:16px; flex-wrap:wrap; gap:10px;">
          <h3>${d.id ? `✏️ Редактирование: ${escapeHtml(d.subject)}` : "1. Параметры нового теста"}</h3>
          ${
            d.id || d.questions.length > 0
              ? `<button type="button" class="btn btn-secondary btn-sm" id="resetDraftBtn">Сбросить форму / Новый тест</button>`
              : ""
          }
        </div>

        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Название предмета *</label>
            <input
              type="text"
              id="draftSubjectInput"
              list="existingSubjectsDatalist"
              class="input-control"
              placeholder="Например: Мультикультурализм"
              value="${escapeHtml(d.subject)}"
            />
            <datalist id="existingSubjectsDatalist">
              ${existingSubjects.map((s) => `<option value="${escapeHtml(s)}"></option>`).join("")}
            </datalist>
          </div>

          <div class="form-group">
            <label class="form-label">Дополнительная подпись (необязательно)</label>
            <input
              type="text"
              id="draftTitleInput"
              class="input-control"
              placeholder="Например: Сессия 2026 / Коллоквиум"
              value="${escapeHtml(d.title)}"
            />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Тип теста *</label>
          <div class="radio-cards">
            <div class="radio-card ${d.type === "closed" ? "selected" : ""}" id="pickTypeClosed">
              <div class="radio-card-title">📝 Закрытый тест</div>
              <div class="radio-card-desc">Вопросы с вариантами ответов (A, B, C, D, E) и мгновенной проверкой.</div>
            </div>
            <div class="radio-card ${d.type === "open" ? "selected" : ""}" id="pickTypeOpen">
              <div class="radio-card-title">🎤 Открытый экзамен (с ИИ)</div>
              <div class="radio-card-desc">Экзаменационные билеты или устные вопросы с письменным вводом и проверкой ИИ-экзаменатором.</div>
            </div>
          </div>
        </div>

        ${
          d.type === "closed"
            ? `
              <div class="form-group">
                <label class="form-label">Формат правильных ответов в документе .docx *</label>
                <div class="radio-cards">
                  <div class="radio-card ${d.closedVariant === "A" ? "selected" : ""}" id="pickClosedVarA">
                    <div class="radio-card-title">🅰️ А-вариант</div>
                    <div class="radio-card-desc">У каждого вопроса 5 вариантов ответа, и правильным ответом в исходном документе везде является вариант A.</div>
                  </div>
                  <div class="radio-card ${d.closedVariant === "mixed" ? "selected" : ""}" id="pickClosedVarMixed">
                    <div class="radio-card-title">🔀 Перемешанный (чёрный жирный Aptos)</div>
                    <div class="radio-card-desc">Правильные ответы перемешаны: система сама найдёт правильный ответ, выделенный чёрным жирным шрифтом Aptos.</div>
                  </div>
                </div>
              </div>

              <div class="form-grid">
                <div class="form-group">
                  <label class="form-label">Сколько баллов даёт 1 правильный вопрос</label>
                  <input
                    type="number"
                    id="draftPointsInput"
                    class="input-control"
                    min="0.1"
                    step="0.1"
                    value="${d.pointsPerQuestion}"
                  />
                </div>
              </div>
            `
            : `
              <div class="form-group">
                <label class="form-label">Структура открытого экзамена *</label>
                <div class="radio-cards">
                  <div class="radio-card ${d.openVariant === "tickets" ? "selected" : ""}" id="pickOpenVarTickets">
                    <div class="radio-card-title">🎟️ Билеты идут подряд</div>
                    <div class="radio-card-desc">Например, вопросы 1–5 — Билет №1, вопросы 6–10 — Билет №2 и т.д. (полный билет = 50 баллов).</div>
                  </div>
                  <div class="radio-card ${d.openVariant === "questions" ? "selected" : ""}" id="pickOpenVarQuestions">
                    <div class="radio-card-title">❓ Билеты неизвестны (просто вопросы)</div>
                    <div class="radio-card-desc">Общий список вопросов с ответами: чтение всех вопросов, сдача 5 случайных или любого отдельного вопроса.</div>
                  </div>
                </div>
              </div>

              <div class="form-grid">
                ${
                  d.openVariant === "tickets"
                    ? `<div class="form-group">
                        <label class="form-label">Количество вопросов в 1 билете</label>
                        <input
                          type="number"
                          id="draftQPerTicketInput"
                          class="input-control"
                          min="1"
                          max="20"
                          value="${d.questionsPerTicket}"
                        />
                      </div>`
                    : ""
                }
                <div class="form-group">
                  <label class="form-label">Баллов за 1 открытый вопрос</label>
                  <input
                    type="number"
                    id="draftPointsInput"
                    class="input-control"
                    min="1"
                    step="1"
                    value="${d.pointsPerQuestion}"
                  />
                </div>
                <div class="form-group">
                  <label class="form-label">Распознавание вопросов и ответов в .docx</label>
                  <select id="draftSplitStrategySelect" class="select-control">
                    <option value="auto" ${d.splitStrategy === "auto" ? "selected" : ""}>Автоматически (умное определение)</option>
                    <option value="bold_numbered" ${d.splitStrategy === "bold_numbered" ? "selected" : ""}>Вопрос = жирный с номером (1., 2.), ниже ответ</option>
                    <option value="bold" ${d.splitStrategy === "bold" ? "selected" : ""}>Вопрос = жирный абзац, ниже обычный текст ответа</option>
                    <option value="numbered" ${d.splitStrategy === "numbered" ? "selected" : ""}>По любой нумерации (1., 2., 3...)</option>
                  </select>
                </div>
              </div>
            `
        }

        <!-- Загрузка файла .docx -->
        <div class="form-group" style="margin-top: 8px;">
          <label class="form-label">2. Сканирование документа Word (.docx)</label>
          <div class="dropzone" id="docxDropzone">
            <div style="font-size: 2.1rem; margin-bottom: 6px;">📄</div>
            <div style="font-weight: 700; font-size: 1rem;">
              Перетащите файл <code>.docx</code> сюда или нажмите для выбора
            </div>
            <p class="muted-text" style="margin-top: 4px;">
              ${
                d.type === "closed"
                  ? d.closedVariant === "A"
                    ? "Будут считаны вопросы 1, 2, 3... и варианты A–E (вариант A автоматически отметится правильным)."
                    : "Будут считаны вопросы 1, 2, 3..., варианты A–E, картинки и найден правильный ответ с чёрным жирным шрифтом Aptos."
                  : "Будут считаны вопросы, эталонные ответы под ними и встроенные в документ картинки."
              }
            </p>
            ${
              state.lastUploadedFileName
                ? `<div style="margin-top:10px;"><span class="badge badge-success">Загружен файл: ${escapeHtml(state.lastUploadedFileName)}</span></div>`
                : ""
            }
            <input type="file" id="docxFileInput" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" class="hidden" />
          </div>

          <div style="display:flex; gap:10px; flex-wrap:wrap; margin-top:10px;">
            ${
              state.lastUploadedBuffer
                ? `<button type="button" class="btn btn-secondary btn-sm" id="rescanDocxBtn">
                    🔄 Пересканировать загруженный .docx с текущими настройками
                  </button>`
                : ""
            }
            <button type="button" class="btn btn-secondary btn-sm" id="addManualQuestionBtn">
              ➕ Добавить вопрос вручную
            </button>
          </div>
        </div>
      </div>

      <!-- Предпросмотр и редактор распознанных вопросов -->
      <div class="card">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px; margin-bottom:14px;">
          <div>
            <h3>3. Предпросмотр и редактор вопросов (${d.questions.length})</h3>
            ${
              d.type === "open" && d.openVariant === "tickets" && d.questions.length > 0
                ? `<p class="muted-text">Автоматически сформировано билетов: <strong>${Math.ceil(d.questions.length / (Number(d.questionsPerTicket) || 5))}</strong> (по ${d.questionsPerTicket} вопр.)</p>`
                : ""
            }
          </div>

          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            ${
              d.type === "closed" && unresolvedQuestions.length > 0
                ? `<button type="button" class="btn btn-danger btn-sm" id="toggleUnresolvedFilterBtn">
                    ${
                      state.editorFilterUnresolved
                        ? `Показать все вопросы (${d.questions.length})`
                        : `⚠️ Требуют выбора ответа: ${unresolvedQuestions.length}`
                    }
                  </button>`
                : ""
            }
            <button type="button" class="btn btn-success" id="saveDraftTestBtn" ${d.questions.length === 0 ? "disabled" : ""}>
              💾 Сохранить тест в базу
            </button>
          </div>
        </div>

        ${
          d.type === "closed" && unresolvedQuestions.length > 0
            ? `<div style="padding:12px 14px; border-radius:8px; background:var(--warning-bg); border:1px solid var(--warning-border); margin-bottom:14px; font-size:0.9rem;">
                ⚠️ В <strong>${unresolvedQuestions.length}</strong> вопросах в Word не был найден выделенный жирным ответ. Нажмите кнопку фильтра выше и кликните правильный вариант вручную.
              </div>`
            : ""
        }

        ${renderMiniPagesBarHtml(totalEditorPages, state.editorPage, indexedQuestions.length, EDITOR_PAGE_SIZE, "js-editor-page")}

        ${
          pageSlice.length === 0
            ? `<p class="muted-text" style="padding: 16px 0;">Загрузите файл <code>.docx</code> выше или нажмите «Добавить вопрос вручную».</p>`
            : pageSlice
                .map(({ q, realIdx }) => renderEditorQuestionItemHtml(d, q, realIdx))
                .join("")
        }

        ${renderMiniPagesBarHtml(totalEditorPages, state.editorPage, indexedQuestions.length, EDITOR_PAGE_SIZE, "js-editor-page")}
      </div>
    `;

    // Привязка полей формы
    document.getElementById("draftSubjectInput")?.addEventListener("input", (e) => {
      d.subject = e.target.value;
    });
    document.getElementById("draftTitleInput")?.addEventListener("input", (e) => {
      d.title = e.target.value;
    });

    document.getElementById("resetDraftBtn")?.addEventListener("click", () => {
      state.draftTest = createEmptyDraft();
      state.lastUploadedBuffer = null;
      state.lastUploadedFileName = "";
      state.editorPage = 0;
      state.editorFilterUnresolved = false;
      renderCreatorEditorTab(container);
    });

    document.getElementById("pickTypeClosed")?.addEventListener("click", () => {
      if (d.type !== "closed") {
        d.type = "closed";
        d.pointsPerQuestion = 1;
        d.questions = [];
        state.editorPage = 0;
        renderCreatorEditorTab(container);
      }
    });

    document.getElementById("pickTypeOpen")?.addEventListener("click", () => {
      if (d.type !== "open") {
        d.type = "open";
        d.pointsPerQuestion = 10;
        d.questions = [];
        state.editorPage = 0;
        renderCreatorEditorTab(container);
      }
    });

    document.getElementById("pickClosedVarA")?.addEventListener("click", () => {
      d.closedVariant = "A";
      // Если вопросы уже загружены, можем сразу проставить A
      if (d.questions.length > 0 && state.lastUploadedBuffer) {
        handleDocxBufferScan(state.lastUploadedBuffer, state.lastUploadedFileName, container);
      } else {
        renderCreatorEditorTab(container);
      }
    });

    document.getElementById("pickClosedVarMixed")?.addEventListener("click", () => {
      d.closedVariant = "mixed";
      if (d.questions.length > 0 && state.lastUploadedBuffer) {
        handleDocxBufferScan(state.lastUploadedBuffer, state.lastUploadedFileName, container);
      } else {
        renderCreatorEditorTab(container);
      }
    });

    document.getElementById("pickOpenVarTickets")?.addEventListener("click", () => {
      d.openVariant = "tickets";
      recalculateTicketNumbers(d);
      renderCreatorEditorTab(container);
    });

    document.getElementById("pickOpenVarQuestions")?.addEventListener("click", () => {
      d.openVariant = "questions";
      renderCreatorEditorTab(container);
    });

    document.getElementById("draftPointsInput")?.addEventListener("input", (e) => {
      d.pointsPerQuestion = parseFloat(e.target.value) || (d.type === "open" ? 10 : 1);
    });

    document.getElementById("draftQPerTicketInput")?.addEventListener("input", (e) => {
      d.questionsPerTicket = Math.max(1, parseInt(e.target.value, 10) || 5);
      recalculateTicketNumbers(d);
      renderCreatorEditorTab(container);
    });

    document.getElementById("draftSplitStrategySelect")?.addEventListener("change", (e) => {
      d.splitStrategy = e.target.value;
      if (state.lastUploadedBuffer) {
        handleDocxBufferScan(state.lastUploadedBuffer, state.lastUploadedFileName, container);
      }
    });

    // Dropzone & File Input
    const dropzone = document.getElementById("docxDropzone");
    const fileInput = document.getElementById("docxFileInput");

    dropzone?.addEventListener("click", () => fileInput?.click());
    dropzone?.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone?.addEventListener("dragleave", () => dropzone.classList.remove("dragover"));
    dropzone?.addEventListener("drop", async (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      const file = e.dataTransfer?.files?.[0];
      if (file) await processUploadedDocxFile(file, container);
    });

    fileInput?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (file) await processUploadedDocxFile(file, container);
    });

    document.getElementById("rescanDocxBtn")?.addEventListener("click", async () => {
      if (state.lastUploadedBuffer) {
        await handleDocxBufferScan(state.lastUploadedBuffer, state.lastUploadedFileName, container);
      }
    });

    document.getElementById("addManualQuestionBtn")?.addEventListener("click", () => {
      if (d.type === "closed") {
        d.questions.push({
          id: `q_${Date.now()}`,
          number: d.questions.length + 1,
          text: "",
          images: [],
          options: ["", "", "", "", ""],
          correctIndex: 0
        });
      } else {
        d.questions.push({
          id: `oq_${Date.now()}`,
          number: d.questions.length + 1,
          ticketNumber: Math.floor(d.questions.length / (Number(d.questionsPerTicket) || 5)) + 1,
          question: "",
          referenceAnswer: "",
          images: []
        });
      }
      state.editorPage = Math.max(0, Math.ceil(d.questions.length / EDITOR_PAGE_SIZE) - 1);
      renderCreatorEditorTab(container);
    });

    document.getElementById("toggleUnresolvedFilterBtn")?.addEventListener("click", () => {
      state.editorFilterUnresolved = !state.editorFilterUnresolved;
      state.editorPage = 0;
      renderCreatorEditorTab(container);
    });

    container.querySelectorAll(".js-editor-page").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.editorPage = parseInt(btn.getAttribute("data-page"), 10) || 0;
        renderCreatorEditorTab(container);
      });
    });

    bindQuestionEditorControls(container, d);

    document.getElementById("saveDraftTestBtn")?.addEventListener("click", async () => {
      await saveCurrentDraftTest(container);
    });
  }

  function recalculateTicketNumbers(draft) {
    const per = Number(draft.questionsPerTicket) || 5;
    draft.questions.forEach((q, idx) => {
      q.number = idx + 1;
      q.ticketNumber = Math.floor(idx / per) + 1;
    });
  }

  function renderEditorQuestionItemHtml(draft, q, realIdx) {
    if (draft.type === "closed") {
      return `
        <div class="ticket-question-block" data-qidx="${realIdx}">
          <div class="ticket-q-header">
            <div style="display:flex; align-items:center; gap:8px;">
              <span class="badge badge-closed">Вопрос №${realIdx + 1}</span>
              ${
                q.correctIndex < 0
                  ? `<span class="badge badge-danger">⚠️ Выберите правильный ответ</span>`
                  : `<span class="badge badge-success">Правильный: ${LETTERS[q.correctIndex] || q.correctIndex + 1}</span>`
              }
            </div>
            <div style="display:flex; gap:8px;">
              <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
                🖼️ + Картинка
                <input type="file" accept="image/*" class="hidden js-attach-q-img" data-qidx="${realIdx}" />
              </label>
              <button type="button" class="btn btn-danger btn-sm js-delete-q" data-qidx="${realIdx}">🗑️</button>
            </div>
          </div>

          <div class="form-group">
            <textarea class="textarea-control js-edit-closed-text" data-qidx="${realIdx}" rows="2" placeholder="Текст вопроса...">${escapeHtml(q.text)}</textarea>
          </div>

          ${renderEditorImagesHtml(q.images, realIdx)}

          <div style="display:flex; flex-direction:column; gap:8px;">
            ${(q.options || [])
              .map(
                (optText, oIdx) => `
                <div style="display:flex; align-items:center; gap:8px;">
                  <button
                    type="button"
                    class="btn btn-sm ${q.correctIndex === oIdx ? "btn-success" : "btn-secondary"} js-set-correct-opt"
                    data-qidx="${realIdx}"
                    data-oidx="${oIdx}"
                    title="Сделать этот вариант правильным"
                    style="min-width: 42px;"
                  >
                    ${LETTERS[oIdx] || oIdx + 1} ${q.correctIndex === oIdx ? "✓" : ""}
                  </button>
                  <input
                    type="text"
                    class="input-control js-edit-opt-text"
                    data-qidx="${realIdx}"
                    data-oidx="${oIdx}"
                    value="${escapeHtml(optText)}"
                    placeholder="Вариант ${LETTERS[oIdx] || oIdx + 1}..."
                  />
                </div>
              `
              )
              .join("")}
          </div>
        </div>
      `;
    }

    // Открытый вопрос в редакторе
    const ticketBadge =
      draft.openVariant === "tickets"
        ? `<span class="badge badge-open">Билет №${q.ticketNumber || Math.floor(realIdx / (draft.questionsPerTicket || 5)) + 1}</span>`
        : "";

    return `
      <div class="ticket-question-block" data-qidx="${realIdx}">
        <div class="ticket-q-header">
          <div style="display:flex; align-items:center; gap:8px;">
            <span class="badge badge-open">Вопрос №${realIdx + 1}</span>
            ${ticketBadge}
          </div>
          <div style="display:flex; gap:8px;">
            <label class="btn btn-secondary btn-sm" style="cursor:pointer;">
              🖼️ + Картинка
              <input type="file" accept="image/*" class="hidden js-attach-q-img" data-qidx="${realIdx}" />
            </label>
            <button type="button" class="btn btn-danger btn-sm js-delete-q" data-qidx="${realIdx}">🗑️</button>
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Формулировка вопроса</label>
          <textarea class="textarea-control js-edit-open-q" data-qidx="${realIdx}" rows="2" placeholder="Текст вопроса билета...">${escapeHtml(q.question)}</textarea>
        </div>

        ${renderEditorImagesHtml(q.images, realIdx)}

        <div class="form-group" style="margin-bottom:0;">
          <label class="form-label">Эталонный ответ (для чтения студентами и ориентира ИИ-экзаменатора)</label>
          <textarea class="textarea-control js-edit-open-ref" data-qidx="${realIdx}" rows="4" placeholder="Эталонный ответ из лекций / учебника...">${escapeHtml(q.referenceAnswer)}</textarea>
        </div>
      </div>
    `;
  }

  function renderEditorImagesHtml(images, qIdx) {
    if (!Array.isArray(images) || !images.length) return "";
    return `
      <div class="question-images">
        ${images
          .map(
            (src, imgIdx) => `
            <div style="position:relative; display:inline-block;">
              <img src="${src}" class="question-img-thumb js-zoomable-img" style="max-height:160px;" alt="Изображение" />
              <button
                type="button"
                class="btn btn-danger btn-sm js-remove-q-img"
                data-qidx="${qIdx}"
                data-imgidx="${imgIdx}"
                style="position:absolute; top:6px; right:6px; padding:2px 8px;"
                title="Удалить картинку"
              >✕</button>
            </div>
          `
          )
          .join("")}
      </div>
    `;
  }

  function bindQuestionEditorControls(container, draft) {
    container.querySelectorAll(".js-edit-closed-text").forEach((el) => {
      el.addEventListener("input", () => {
        const idx = parseInt(el.getAttribute("data-qidx"), 10);
        if (draft.questions[idx]) draft.questions[idx].text = el.value;
      });
    });

    container.querySelectorAll(".js-edit-opt-text").forEach((el) => {
      el.addEventListener("input", () => {
        const qIdx = parseInt(el.getAttribute("data-qidx"), 10);
        const oIdx = parseInt(el.getAttribute("data-oidx"), 10);
        if (draft.questions[qIdx]) draft.questions[qIdx].options[oIdx] = el.value;
      });
    });

    container.querySelectorAll(".js-set-correct-opt").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qIdx = parseInt(btn.getAttribute("data-qidx"), 10);
        const oIdx = parseInt(btn.getAttribute("data-oidx"), 10);
        if (draft.questions[qIdx]) {
          draft.questions[qIdx].correctIndex = oIdx;
          renderCreatorEditorTab(container);
        }
      });
    });

    container.querySelectorAll(".js-edit-open-q").forEach((el) => {
      el.addEventListener("input", () => {
        const idx = parseInt(el.getAttribute("data-qidx"), 10);
        if (draft.questions[idx]) draft.questions[idx].question = el.value;
      });
    });

    container.querySelectorAll(".js-edit-open-ref").forEach((el) => {
      el.addEventListener("input", () => {
        const idx = parseInt(el.getAttribute("data-qidx"), 10);
        if (draft.questions[idx]) draft.questions[idx].referenceAnswer = el.value;
      });
    });

    container.querySelectorAll(".js-delete-q").forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = parseInt(btn.getAttribute("data-qidx"), 10);
        draft.questions.splice(idx, 1);
        recalculateTicketNumbers(draft);
        renderCreatorEditorTab(container);
      });
    });

    container.querySelectorAll(".js-remove-q-img").forEach((btn) => {
      btn.addEventListener("click", () => {
        const qIdx = parseInt(btn.getAttribute("data-qidx"), 10);
        const imgIdx = parseInt(btn.getAttribute("data-imgidx"), 10);
        if (draft.questions[qIdx]?.images) {
          draft.questions[qIdx].images.splice(imgIdx, 1);
          renderCreatorEditorTab(container);
        }
      });
    });

    container.querySelectorAll(".js-attach-q-img").forEach((input) => {
      input.addEventListener("change", (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const qIdx = parseInt(input.getAttribute("data-qidx"), 10);
        const reader = new FileReader();
        reader.onload = () => {
          if (draft.questions[qIdx]) {
            draft.questions[qIdx].images = draft.questions[qIdx].images || [];
            draft.questions[qIdx].images.push(reader.result);
            renderCreatorEditorTab(container);
          }
        };
        reader.readAsDataURL(file);
      });
    });
  }

  async function processUploadedDocxFile(file, container) {
    if (!file.name.toLowerCase().endsWith(".docx")) {
      showToast("Пожалуйста, выберите файл в формате .docx (Word).", "error");
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      state.lastUploadedBuffer = buffer;
      state.lastUploadedFileName = file.name;

      // Если предмет ещё не вписан — аккуратно подставим имя файла без расширения
      if (!state.draftTest.subject.trim()) {
        state.draftTest.subject = file.name.replace(/\.docx$/i, "").trim();
      }
      await handleDocxBufferScan(buffer, file.name, container);
    } catch (err) {
      showToast(`Ошибка чтения файла: ${err.message || err}`, "error");
    }
  }

  async function handleDocxBufferScan(buffer, fileName, container) {
    try {
      const d = state.draftTest;
      if (d.type === "closed") {
        const { questions, unresolvedCount } = await window.DocxExamParser.parseClosedTestDocx(
          buffer,
          d.closedVariant
        );
        d.questions = questions;
        state.editorPage = 0;
        state.editorFilterUnresolved = false;
        if (questions.length === 0) {
          showToast("В документе не удалось найти закрытые вопросы с вариантами ответов.", "error");
        } else if (unresolvedCount > 0) {
          showToast(
            `Распознано ${questions.length} вопр. Проверьте ${unresolvedCount} вопр. без выделенного ответа.`,
            "info"
          );
        } else {
          showToast(`Отлично! Распознано вопросов: ${questions.length}.`, "success");
        }
      } else {
        const { questions, ticketCount } = await window.DocxExamParser.parseOpenTestDocx(buffer, {
          questionsPerTicket: d.questionsPerTicket,
          splitStrategy: d.splitStrategy
        });
        d.questions = questions;
        state.editorPage = 0;
        if (questions.length === 0) {
          showToast("В документе не найдено открытых вопросов.", "error");
        } else {
          const extra =
            d.openVariant === "tickets" ? ` (билетов: ${ticketCount})` : "";
          showToast(`Распознано открытых вопросов: ${questions.length}${extra}.`, "success");
        }
      }
      renderCreatorEditorTab(container);
    } catch (err) {
      showToast(`Ошибка парсинга .docx: ${err.message || err}`, "error");
    }
  }

  async function saveCurrentDraftTest(container) {
    const d = state.draftTest;
    if (!d.subject.trim()) {
      showToast("Пожалуйста, укажите название предмета!", "error");
      document.getElementById("draftSubjectInput")?.focus();
      return;
    }
    if (!d.questions.length) {
      showToast("Добавьте или загрузите хотя бы один вопрос.", "error");
      return;
    }

    if (d.type === "closed") {
      const unresolved = d.questions.filter((q) => q.correctIndex < 0);
      if (unresolved.length > 0) {
        const proceed = confirm(
          `В ${unresolved.length} вопросах не отмечен правильный ответ (по умолчанию для них будет выбран вариант A). Продолжить сохранение?`
        );
        if (!proceed) return;
        d.questions.forEach((q) => {
          if (q.correctIndex < 0) q.correctIndex = 0;
        });
      }
    } else {
      recalculateTicketNumbers(d);
    }

    await window.ExamStorage.saveTest({
      id: d.id,
      subject: d.subject.trim(),
      title: d.title.trim() || d.subject.trim(),
      type: d.type,
      closedVariant: d.type === "closed" ? d.closedVariant : null,
      openVariant: d.type === "open" ? d.openVariant : null,
      pointsPerQuestion: Number(d.pointsPerQuestion) || (d.type === "open" ? 10 : 1),
      questionsPerTicket: Number(d.questionsPerTicket) || 5,
      questions: d.questions
    });

    // Тихо обновляем public_tests/ на диске, если сайт запущен через local_server.py
    try {
      await window.ExamStorage.publishToLocalDisk();
    } catch (_) {}

    await refreshSummaries();
    showToast(`Тест по предмету «${d.subject.trim()}» успешно сохранён!`, "success");

    state.draftTest = createEmptyDraft();
    state.lastUploadedBuffer = null;
    state.lastUploadedFileName = "";
    state.creatorTab = "list";
    render();
  }

  function renderCreatorListTab(container) {
    if (state.summaries.length === 0) {
      container.innerHTML = `
        <div class="card">
          <p class="muted-text">Вы ещё не добавили ни одного теста. Перейдите во вкладку «Добавить тест (.docx)».</p>
        </div>
      `;
      return;
    }

    container.innerHTML = `
      <div class="card">
        <h3 style="margin-bottom: 14px;">Все тесты в базе (${state.summaries.length})</h3>
        <div class="test-list">
          ${state.summaries
            .map(
              (t) => `
              <div class="test-item-card" style="cursor:default; flex-wrap:wrap;">
                <div>
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:4px;">
                    <span class="test-item-subject" style="margin-bottom:0;">${escapeHtml(t.subject)}</span>
                    <span class="badge ${t.type === "open" ? "badge-open" : "badge-closed"}">
                      ${
                        t.type === "open"
                          ? t.openVariant === "tickets"
                            ? `Открытый • ${t.ticketCount} бил.`
                            : `Открытый • Без билетов`
                          : `Закрытый • ${t.closedVariant === "A" ? "А-вариант" : "Жирный Aptos"}`
                      }
                    </span>
                    ${
                      t.source === "local"
                        ? `<span class="badge badge-warning" title="Пока сохранено только в вашем браузере — опубликуйте во вкладке Публикация">Локально (не опубликовано)</span>`
                        : `<span class="badge badge-success">Опубликовано</span>`
                    }
                  </div>
                  <div class="test-item-meta">
                    <span>Вопросов: <strong>${t.questionCount}</strong></span>
                    <span>Балл за вопрос: <strong>${formatScore(t.pointsPerQuestion)}</strong></span>
                  </div>
                </div>

                <div style="display:flex; gap:8px; flex-wrap:wrap;">
                  <button type="button" class="btn btn-secondary btn-sm js-creator-preview" data-id="${escapeHtml(t.id)}">
                    👁️ Открыть
                  </button>
                  <button type="button" class="btn btn-primary btn-sm js-creator-edit" data-id="${escapeHtml(t.id)}">
                    ✏️ Редактировать
                  </button>
                  <button type="button" class="btn btn-danger btn-sm js-creator-delete" data-id="${escapeHtml(t.id)}">
                    🗑️ Удалить
                  </button>
                </div>
              </div>
            `
            )
            .join("")}
        </div>
      </div>
    `;

    container.querySelectorAll(".js-creator-preview").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-id");
        state.mode = "viewer";
        await openTestInViewer(id);
      });
    });

    container.querySelectorAll(".js-creator-edit").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-id");
        const full = await window.ExamStorage.getFullTest(id);
        if (!full) return showToast("Не удалось загрузить тест для редактирования.", "error");
        state.draftTest = {
          id: full.id,
          subject: full.subject || "",
          title: full.title || "",
          type: full.type || "closed",
          closedVariant: full.closedVariant || "A",
          openVariant: full.openVariant || "tickets",
          pointsPerQuestion: full.pointsPerQuestion || (full.type === "open" ? 10 : 1),
          questionsPerTicket: full.questionsPerTicket || 5,
          splitStrategy: "auto",
          questions: JSON.parse(JSON.stringify(full.questions || []))
        };
        state.lastUploadedBuffer = null;
        state.lastUploadedFileName = "";
        state.editorPage = 0;
        state.creatorTab = "create";
        render();
      });
    });

    container.querySelectorAll(".js-creator-delete").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const id = btn.getAttribute("data-id");
        if (!confirm("Точно удалить этот тест?")) return;
        await window.ExamStorage.deleteTest(id);
        try {
          await window.ExamStorage.publishToLocalDisk();
        } catch (_) {}
        await refreshSummaries();
        showToast("Тест удалён.", "info");
        render();
      });
    });
  }

  async function renderCreatorPublishTab(container) {
    const ghRepo = await window.ExamStorage.getSetting("gh_repo", "");
    const ghBranch = await window.ExamStorage.getSetting("gh_branch", "main");
    const ghToken = await window.ExamStorage.getSetting("gh_token", "");

    const aiKey = await window.ExamStorage.getSetting(
      "ai_api_key",
      window.AIGrader.DEFAULT_API_KEY
    );
    const aiModel = await window.ExamStorage.getSetting(
      "ai_model",
      window.AIGrader.DEFAULT_MODEL
    );
    const aiInstruction = await window.ExamStorage.getSetting(
      "ai_system_instruction",
      window.AIGrader.DEFAULT_SYSTEM_INSTRUCTION
    );

    container.innerHTML = `
      <div class="card">
        <h3 style="margin-bottom: 8px;">🚀 Публикация тестов для одногруппников (GitHub Pages / Vercel)</h3>
        <p class="muted-text" style="margin-bottom: 16px;">
          Чтобы тесты, которые вы загрузили в своём браузере, сразу появились по общей ссылке у всех одногруппников на <strong>Vercel</strong> или <strong>GitHub Pages</strong>, нажмите публикацию в ваш GitHub-репозиторий (или скачайте файл <code>tests-data.json</code> и положите его в папку <code>public_tests/</code>).
        </p>

        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">GitHub репозиторий (username/repo)</label>
            <input type="text" id="ghRepoInput" class="input-control" placeholder="Например: ismay/exam-portal" value="${escapeHtml(ghRepo)}" />
          </div>
          <div class="form-group">
            <label class="form-label">Ветка</label>
            <input type="text" id="ghBranchInput" class="input-control" placeholder="main" value="${escapeHtml(ghBranch)}" />
          </div>
          <div class="form-group">
            <label class="form-label">GitHub Personal Access Token (с правом Contents: Write)</label>
            <input type="password" id="ghTokenInput" class="input-control" placeholder="ghp_... или github_pat_..." value="${escapeHtml(ghToken)}" />
          </div>
        </div>

        <div style="display:flex; gap:10px; flex-wrap:wrap; align-items:center;">
          <button type="button" class="btn btn-primary" id="btnPublishGitHub">
            🌐 Опубликовать все тесты в GitHub в 1 клик
          </button>
          <button type="button" class="btn btn-secondary" id="btnExportJsonFile">
            ⬇️ Скачать файл tests-data.json
          </button>
          <label class="btn btn-secondary" style="cursor:pointer;">
            ⬆️ Импортировать базу JSON
            <input type="file" id="importJsonInput" accept=".json,application/json" class="hidden" />
          </label>
        </div>

        <div id="ghPublishStatus" class="muted-text" style="margin-top: 10px; font-weight:600;"></div>
      </div>

      <div class="card">
        <h3 style="margin-bottom: 8px;">🤖 Настройки ИИ-экзаменатора (для открытых билетов)</h3>
        <p class="muted-text" style="margin-bottom: 16px;">
          Ваш ключ и инструкция строгого университетского экзаменатора уже преднастроены и готовы к работе.
        </p>

        <div class="form-grid">
          <div class="form-group">
            <label class="form-label">Модель Gemini</label>
            <input type="text" id="aiModelInput" class="input-control" value="${escapeHtml(aiModel)}" />
          </div>
          <div class="form-group">
            <label class="form-label">API Ключ (Vertex AI Express / Gemini API)</label>
            <input type="password" id="aiKeyInput" class="input-control" value="${escapeHtml(aiKey)}" />
          </div>
        </div>

        <div class="form-group">
          <label class="form-label">Системная инструкция экзаменатора</label>
          <textarea id="aiInstructionInput" class="textarea-control" rows="10">${escapeHtml(aiInstruction)}</textarea>
        </div>

        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" id="saveAiSettingsBtn">
            💾 Сохранить настройки ИИ
          </button>
          <button type="button" class="btn btn-secondary" id="resetAiSettingsBtn">
            Сбросить к стандартным
          </button>
        </div>
      </div>
    `;

    document.getElementById("btnPublishGitHub")?.addEventListener("click", async () => {
      const repo = document.getElementById("ghRepoInput")?.value.trim() || "";
      const branch = document.getElementById("ghBranchInput")?.value.trim() || "main";
      const token = document.getElementById("ghTokenInput")?.value.trim() || "";
      const statusEl = document.getElementById("ghPublishStatus");
      const btn = document.getElementById("btnPublishGitHub");

      await window.ExamStorage.setSetting("gh_repo", repo);
      await window.ExamStorage.setSetting("gh_branch", branch);
      await window.ExamStorage.setSetting("gh_token", token);

      try {
        if (btn) btn.disabled = true;
        const res = await window.ExamStorage.publishToGitHub({
          repo,
          branch,
          token,
          onProgress: (msg) => {
            if (statusEl) statusEl.textContent = msg;
          }
        });
        await refreshSummaries();
        showToast(`Успешно опубликовано тестов: ${res.publishedCount}!`, "success");
      } catch (err) {
        if (statusEl) statusEl.textContent = `Ошибка: ${err.message}`;
        showToast(err.message || "Ошибка публикации в GitHub", "error");
      } finally {
        if (btn) btn.disabled = false;
      }
    });

    document.getElementById("btnExportJsonFile")?.addEventListener("click", async () => {
      const blob = await window.ExamStorage.exportAllToJsonBlob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "tests-data.json";
      a.click();
      URL.revokeObjectURL(url);
      showToast("Файл tests-data.json скачан!", "success");
    });

    document.getElementById("importJsonInput")?.addEventListener("change", async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const count = await window.ExamStorage.importFromJsonText(text);
        await refreshSummaries();
        showToast(`Импортировано тестов: ${count}!`, "success");
        render();
      } catch (err) {
        showToast(`Ошибка импорта: ${err.message}`, "error");
      }
    });

    document.getElementById("saveAiSettingsBtn")?.addEventListener("click", async () => {
      await window.ExamStorage.setSetting(
        "ai_model",
        document.getElementById("aiModelInput")?.value.trim() || window.AIGrader.DEFAULT_MODEL
      );
      await window.ExamStorage.setSetting(
        "ai_api_key",
        document.getElementById("aiKeyInput")?.value.trim() || window.AIGrader.DEFAULT_API_KEY
      );
      await window.ExamStorage.setSetting(
        "ai_system_instruction",
        document.getElementById("aiInstructionInput")?.value.trim() ||
          window.AIGrader.DEFAULT_SYSTEM_INSTRUCTION
      );
      showToast("Настройки ИИ-экзаменатора сохранены!", "success");
    });

    document.getElementById("resetAiSettingsBtn")?.addEventListener("click", async () => {
      await window.ExamStorage.setSetting("ai_model", window.AIGrader.DEFAULT_MODEL);
      await window.ExamStorage.setSetting("ai_api_key", window.AIGrader.DEFAULT_API_KEY);
      await window.ExamStorage.setSetting(
        "ai_system_instruction",
        window.AIGrader.DEFAULT_SYSTEM_INSTRUCTION
      );
      showToast("Восстановлены исходные настройки ИИ.", "info");
      renderCreatorPublishTab(container);
    });
  }

  // ==================== ГЛОБАЛЬНЫЕ СОБЫТИЯ И СТАРТ ====================

  function bindGlobalEvents() {
    document.getElementById("btnThemeToggle")?.addEventListener("click", toggleTheme);

    document.getElementById("brandHomeBtn")?.addEventListener("click", () => {
      state.mode = "viewer";
      state.viewerSubscreen = "home";
      render();
    });

    document.getElementById("btnViewerMode")?.addEventListener("click", () => {
      state.mode = "viewer";
      state.viewerSubscreen = "home";
      render();
    });

    document.getElementById("btnCreatorMode")?.addEventListener("click", requestCreatorMode);

    document.getElementById("closePasswordModal")?.addEventListener("click", closePasswordModal);
    document.getElementById("cancelPasswordBtn")?.addEventListener("click", closePasswordModal);

    document.getElementById("passwordForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const entered = document.getElementById("creatorPasswordInput")?.value || "";
      if (entered === CREATOR_PASSWORD) {
        state.isCreatorAuthed = true;
        sessionStorage.setItem("examprep_creator_authed", "1");
        closePasswordModal();
        state.mode = "creator";
        showToast("Добро пожаловать в режим создателя!", "success");
        render();
      } else {
        document.getElementById("passwordErrorMsg")?.classList.remove("hidden");
      }
    });

    // Закрытие модалки зума картинки
    const zoomModal = document.getElementById("imageZoomModal");
    document.getElementById("closeImageZoomBtn")?.addEventListener("click", () => {
      zoomModal?.classList.add("hidden");
    });
    zoomModal?.addEventListener("click", (e) => {
      if (e.target === zoomModal) zoomModal.classList.add("hidden");
    });

    // Делегирование клика по картинкам для зума
    document.body.addEventListener("click", (e) => {
      const target = e.target;
      if (target && target.classList && target.classList.contains("js-zoomable-img")) {
        openImageZoom(target.getAttribute("src"));
      }
    });

    // Горячие клавиши во время закрытого теста (стрелки влево/вправо и цифры 1-5)
    document.addEventListener("keydown", (e) => {
      if (state.mode !== "viewer" || state.viewerSubscreen !== "closed_quiz") return;
      if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;

      if (e.key === "ArrowRight" && state.quizCurrentIdx < state.quizQuestions.length - 1) {
        goToQuizQuestion(state.quizCurrentIdx + 1);
      } else if (e.key === "ArrowLeft" && state.quizCurrentIdx > 0) {
        goToQuizQuestion(state.quizCurrentIdx - 1);
      } else if (/^[1-5]$/.test(e.key)) {
        const cur = state.quizQuestions[state.quizCurrentIdx];
        const idx = parseInt(e.key, 10) - 1;
        if (cur && cur.selectedIdx === null && cur.options[idx]) {
          cur.selectedIdx = idx;
          render();
        }
      }
    });
  }

  async function bootstrap() {
    initTheme();
    bindGlobalEvents();
    await refreshSummaries();
    render();
  }

  document.addEventListener("DOMContentLoaded", bootstrap);
})();
