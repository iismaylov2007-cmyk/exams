/**
 * StudyTools — набор умных учебных инструментов студента:
 * - #1. Закладки «⭐ Сложные вопросы» + шкала освоения предмета (Mastery)
 * - #16. Режим «🧠 Умное покрытие 100% базы без повторов уже выученного»
 * - #2. Автосохранение незаконченного теста («▶️ Продолжить с того же вопроса»)
 * - #13. Выгрузка компактной шпаргалки для печати / PDF только по ошибкам или сложным вопросам
 * - #18. Аудио-озвучка открытых билетов и конспектов в наушниках (speechSynthesis)
 * - #21. Тренажёр «Заполни пропущенное» для дат, формул и ключевых терминов в открытых ответах
 * - #22. Личный маркер-текстовыделитель при чтении конспектов и тестов
 */

(function (global) {
  "use strict";

  const LS_STARS_PREFIX = "examprep_stars_";
  const LS_MASTERED_PREFIX = "examprep_mastered_";
  const LS_SESSION_PREFIX = "examprep_autosave_";
  const LS_HIGHLIGHTS_PREFIX = "examprep_hl_";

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

  function readNumSet(key) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return new Set(arr.map(Number).filter((n) => n > 0));
      }
    } catch (_) {}
    return new Set();
  }

  function writeNumSet(key, setObj) {
    try {
      localStorage.setItem(key, JSON.stringify(Array.from(setObj)));
    } catch (_) {}
  }

  // ==================== #1. ЗАКЛАДКИ «СЛОЖНЫЕ ВОПРОСЫ» И ОСВОЕНИЕ БАЗЫ ====================

  function getStarredSet(testId) {
    return readNumSet(LS_STARS_PREFIX + testId);
  }

  function isStarred(testId, qNumber) {
    return getStarredSet(testId).has(Number(qNumber));
  }

  function toggleStar(testId, qNumber) {
    const set = getStarredSet(testId);
    const num = Number(qNumber);
    if (set.has(num)) {
      set.delete(num);
    } else {
      set.add(num);
    }
    writeNumSet(LS_STARS_PREFIX + testId, set);
    return set.has(num);
  }

  function addManyStars(testId, qNumbers) {
    const set = getStarredSet(testId);
    for (const n of qNumbers || []) {
      const num = Number(n);
      if (num > 0) set.add(num);
    }
    writeNumSet(LS_STARS_PREFIX + testId, set);
    return set.size;
  }

  function getMasteredSet(testId) {
    return readNumSet(LS_MASTERED_PREFIX + testId);
  }

  function recordAnswerMastery(testId, qNumber, isCorrect) {
    if (!testId || !qNumber) return;
    const set = getMasteredSet(testId);
    const num = Number(qNumber);
    if (isCorrect) {
      set.add(num);
    } else {
      set.delete(num);
    }
    writeNumSet(LS_MASTERED_PREFIX + testId, set);
  }

  function resetMastery(testId) {
    try {
      localStorage.removeItem(LS_MASTERED_PREFIX + testId);
    } catch (_) {}
  }

  // ==================== #16. УМНОЕ ПОКРЫТИЕ 100% БАЗЫ БЕЗ ПОВТОРОВ ====================

  function pickSmartCoverageBatch(testId, allQuestions, batchSize = 30) {
    const mastered = getMasteredSet(testId);
    const starred = getStarredSet(testId);

    const unmasteredStarred = [];
    const unmasteredFresh = [];
    const masteredStarred = [];
    const masteredRest = [];

    allQuestions.forEach((q, idx) => {
      const num = q.number || idx + 1;
      const isMast = mastered.has(num);
      const isStar = starred.has(num);
      if (!isMast && isStar) unmasteredStarred.push(q);
      else if (!isMast) unmasteredFresh.push(q);
      else if (isStar) masteredStarred.push(q);
      else masteredRest.push(q);
    });

    const orderedPool = [
      ...shuffleArray(unmasteredStarred),
      ...shuffleArray(unmasteredFresh),
      ...shuffleArray(masteredStarred),
      ...shuffleArray(masteredRest)
    ];

    const remainingUnmasteredCount = unmasteredStarred.length + unmasteredFresh.length;
    const targetCount =
      remainingUnmasteredCount > 0
        ? Math.min(batchSize, remainingUnmasteredCount)
        : Math.min(batchSize, orderedPool.length);

    return {
      questions: orderedPool.slice(0, targetCount),
      remainingUnmasteredCount
    };
  }

  // ==================== #2. АВТОСОХРАНЕНИЕ НЕЗАВЕРШЁННОГО ТЕСТА ====================

  function saveQuizProgress(testId, sessionData) {
    if (!testId) return;
    try {
      // Чтобы не переполнять localStorage тяжёлыми картинками, сохраняем компактный снимок состояния
      const compactQuestions = (sessionData.quizQuestions || []).map((q) => ({
        quizNum: q.quizNum,
        originalNumber: q.originalNumber,
        optionTexts: (q.options || []).map((o) => o.text),
        correctOptIdx: (q.options || []).findIndex((o) => o.isCorrect),
        selectedIdx: q.selectedIdx
      }));
      localStorage.setItem(
        LS_SESSION_PREFIX + testId,
        JSON.stringify({
          testId,
          quizCurrentIdx: sessionData.quizCurrentIdx || 0,
          quizModeLabel: sessionData.quizModeLabel || "Тренировка",
          isExamSim: Boolean(sessionData.isExamSim),
          isDraft: Boolean(sessionData.isDraft),
          remainingExamSec: sessionData.remainingExamSec || null,
          compactQuestions,
          savedAt: new Date().toISOString()
        })
      );
    } catch (_) {}
  }

  function getSavedQuizProgress(testId) {
    if (!testId) return null;
    try {
      const raw = localStorage.getItem(LS_SESSION_PREFIX + testId);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.compactQuestions) || !parsed.compactQuestions.length) {
        return null;
      }
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function restoreQuizQuestionsFromSnapshot(snapshot, fullTestQuestions) {
    const byNum = new Map();
    (fullTestQuestions || []).forEach((q, idx) => {
      byNum.set(q.number || idx + 1, q);
    });

    return snapshot.compactQuestions.map((sq, idx) => {
      const orig = byNum.get(sq.originalNumber) || {};
      const origOptMap = new Map();
      (orig.options || []).forEach((txt, oIdx) => {
        origOptMap.set(txt, orig.optionsHtml?.[oIdx] || "");
      });

      return {
        quizNum: sq.quizNum || idx + 1,
        originalNumber: sq.originalNumber,
        text: orig.text || `Вопрос №${sq.originalNumber}`,
        textHtml: orig.textHtml || "",
        images: orig.images || [],
        options: (sq.optionTexts || []).map((txt, oIdx) => ({
          text: txt,
          html: origOptMap.get(txt) || "",
          isCorrect: oIdx === sq.correctOptIdx
        })),
        selectedIdx: sq.selectedIdx
      };
    });
  }

  function clearSavedQuizProgress(testId) {
    if (!testId) return;
    try {
      localStorage.removeItem(LS_SESSION_PREFIX + testId);
    } catch (_) {}
  }

  // ==================== #18. АУДИО-ОЗВУЧКА БИЛЕТОВ В НАУШНИКАХ ====================

  const audioPlayer = {
    isPlaying: false,
    isPaused: false,
    rate: 1.0,
    queue: [],
    currentIndex: 0,
    onUpdate: null
  };

  function pickRussianVoice() {
    if (typeof speechSynthesis === "undefined") return null;
    const voices = speechSynthesis.getVoices() || [];
    return (
      voices.find((v) => /^ru/i.test(v.lang) && /google|microsoft|irina|pavel|milena|yuri/i.test(v.name)) ||
      voices.find((v) => /^ru/i.test(v.lang)) ||
      null
    );
  }

  function stopAudioReading() {
    if (typeof speechSynthesis !== "undefined") {
      speechSynthesis.cancel();
    }
    audioPlayer.isPlaying = false;
    audioPlayer.isPaused = false;
    if (typeof audioPlayer.onUpdate === "function") {
      audioPlayer.onUpdate({ ...audioPlayer });
    }
  }

  function startAudioReading(items, rate = 1.0, onUpdate = null) {
    if (typeof speechSynthesis === "undefined") {
      throw new Error("Ваш браузер не поддерживает голосовую озвучку текста.");
    }
    stopAudioReading();
    audioPlayer.queue = items || [];
    audioPlayer.rate = Number(rate) || 1.0;
    audioPlayer.currentIndex = 0;
    audioPlayer.isPlaying = true;
    audioPlayer.isPaused = false;
    audioPlayer.onUpdate = onUpdate;

    const speakCurrent = () => {
      if (!audioPlayer.isPlaying) return;
      if (audioPlayer.currentIndex >= audioPlayer.queue.length) {
        stopAudioReading();
        return;
      }
      const item = audioPlayer.queue[audioPlayer.currentIndex];
      if (typeof audioPlayer.onUpdate === "function") {
        audioPlayer.onUpdate({ ...audioPlayer });
      }

      const utter = new SpeechSynthesisUtterance(item.speechText);
      utter.lang = "ru-RU";
      utter.rate = audioPlayer.rate;
      const ruVoice = pickRussianVoice();
      if (ruVoice) utter.voice = ruVoice;

      utter.onend = () => {
        if (!audioPlayer.isPlaying) return;
        audioPlayer.currentIndex += 1;
        speakCurrent();
      };
      utter.onerror = () => {
        stopAudioReading();
      };

      speechSynthesis.speak(utter);
    };

    speakCurrent();
  }

  function togglePauseAudioReading() {
    if (typeof speechSynthesis === "undefined" || !audioPlayer.isPlaying) return;
    if (audioPlayer.isPaused) {
      speechSynthesis.resume();
      audioPlayer.isPaused = false;
    } else {
      speechSynthesis.pause();
      audioPlayer.isPaused = true;
    }
    if (typeof audioPlayer.onUpdate === "function") {
      audioPlayer.onUpdate({ ...audioPlayer });
    }
  }

  function getAudioState() {
    return { ...audioPlayer };
  }

  // ==================== #21. ТРЕНАЖЁР «ЗАПОЛНИ ПРОПУЩЕННОЕ» ====================

  const RU_STOPWORDS = new Set([
    "которые", "который", "которая", "которое", "является", "являются",
    "поэтому", "однако", "также", "только", "между", "через", "после",
    "перед", "когда", "чтобы", "таким", "образом", "случае", "данный",
    "данного", "данной", "именно", "более", "менее", "очень", "всегда",
    "можно", "нужно", "должен", "должна", "может", "имеет", "вместе"
  ]);

  function buildClozeQuestions(openQuestions) {
    const exercises = [];

    for (const q of openQuestions || []) {
      const refText = (q.referenceAnswer || "").trim();
      if (refText.length < 30) continue;

      // Собираем приоритетные слова из жирного выделения в referenceAnswerHtml + годы/числа + длинные термины
      const boldCandidates = [];
      if (q.referenceAnswerHtml) {
        const bMatches = q.referenceAnswerHtml.matchAll(/<(?:b|strong|u)>([^<]{3,32})<\/(?:b|strong|u)>/gi);
        for (const m of bMatches) {
          const clean = m[1].trim().replace(/[.,;:!?()"]+$/g, "");
          if (clean.length >= 3 && !/\n/.test(clean)) boldCandidates.push(clean);
        }
      }

      // Разбиваем эталонный текст на токены (сохраняя пробелы и пунктуацию)
      const tokens = refText.split(/([А-Яа-яЁёA-Za-z0-9\-]+)/);
      const candidateIndices = [];

      tokens.forEach((tok, tIdx) => {
        if (tIdx % 2 !== 1) return; // не слово
        const lower = tok.toLowerCase();
        if (RU_STOPWORDS.has(lower)) return;

        const isYearOrNum = /^\d{2,4}$/.test(tok);
        const isInBold = boldCandidates.some((b) => b.toLowerCase() === lower);
        const isCapitalTerm = tIdx > 1 && /^[А-ЯЁA-Z][а-яёa-z]{3,}$/.test(tok) && !/[.!?]\s*$/.test(tokens[tIdx - 1] || "");
        const isLongTerm = tok.length >= 7;

        let priority = 0;
        if (isYearOrNum) priority = 4;
        else if (isInBold) priority = 3;
        else if (isCapitalTerm) priority = 2;
        else if (isLongTerm) priority = 1;

        if (priority > 0) {
          candidateIndices.push({ tIdx, word: tok, priority });
        }
      });

      if (candidateIndices.length === 0) continue;

      // Отбираем до 6 несоседних ключевых слов с максимальным приоритетом
      candidateIndices.sort((a, b) => b.priority - a.priority);
      const chosenIndices = new Set();
      const usedLower = new Set();

      for (const cand of candidateIndices) {
        if (chosenIndices.size >= 6) break;
        const lw = cand.word.toLowerCase();
        if (usedLower.has(lw)) continue;
        // Избегаем двух пропусков подряд
        if (chosenIndices.has(cand.tIdx - 2) || chosenIndices.has(cand.tIdx + 2)) continue;
        chosenIndices.add(cand.tIdx);
        usedLower.add(lw);
      }

      const blanks = [];
      let blankCounter = 0;
      const segments = [];

      tokens.forEach((tok, tIdx) => {
        if (chosenIndices.has(tIdx)) {
          const bId = blankCounter++;
          blanks.push({ index: bId, answer: tok });
          segments.push({ isBlank: true, blankIndex: bId, answer: tok });
        } else {
          segments.push({ isBlank: false, text: tok });
        }
      });

      exercises.push({
        questionNumber: q._globalNumber || q.number || exercises.length + 1,
        question: q.question,
        questionHtml: q.questionHtml || "",
        images: q.images || [],
        segments,
        blanks,
        wordBank: shuffleArray(blanks.map((b) => b.answer))
      });
    }

    return exercises;
  }

  // ==================== #22. ЛИЧНЫЙ МАРКЕР-ТЕКСТОВЫДЕЛИТЕЛЬ ====================

  function getHighlightsForItem(testId, itemKey) {
    try {
      const raw = localStorage.getItem(`${LS_HIGHLIGHTS_PREFIX}${testId}_${itemKey}`);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch (_) {}
    return [];
  }

  function addHighlightPhrase(testId, itemKey, phrase) {
    const clean = String(phrase || "").replace(/\s+/g, " ").trim();
    if (clean.length < 2 || clean.length > 260) return false;
    const list = getHighlightsForItem(testId, itemKey);
    if (!list.includes(clean)) {
      list.push(clean);
      try {
        localStorage.setItem(
          `${LS_HIGHLIGHTS_PREFIX}${testId}_${itemKey}`,
          JSON.stringify(list.slice(-40))
        );
      } catch (_) {}
    }
    return true;
  }

  function removeHighlightPhrase(testId, itemKey, phrase) {
    const clean = String(phrase || "").replace(/\s+/g, " ").trim();
    const list = getHighlightsForItem(testId, itemKey).filter((p) => p !== clean);
    try {
      if (list.length > 0) {
        localStorage.setItem(`${LS_HIGHLIGHTS_PREFIX}${testId}_${itemKey}`, JSON.stringify(list));
      } else {
        localStorage.removeItem(`${LS_HIGHLIGHTS_PREFIX}${testId}_${itemKey}`);
      }
    } catch (_) {}
  }

  function clearHighlightsForItem(testId, itemKey) {
    try {
      localStorage.removeItem(`${LS_HIGHLIGHTS_PREFIX}${testId}_${itemKey}`);
    } catch (_) {}
  }

  function applyHighlightsToHtml(safeHtml, testId, itemKey) {
    if (!safeHtml || !testId || !itemKey) return safeHtml;
    const phrases = getHighlightsForItem(testId, itemKey);
    if (!phrases.length) return safeHtml;

    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${safeHtml}</div>`, "text/html");
    const root = doc.body.firstChild;

    // Сортируем от более длинных фраз к коротким
    const sorted = [...phrases].sort((a, b) => b.length - a.length);

    function highlightInTextNodes(node) {
      if (node.nodeType === 3) {
        const val = node.nodeValue || "";
        for (const ph of sorted) {
          const idx = val.indexOf(ph);
          if (idx !== -1) {
            const before = document.createTextNode(val.slice(0, idx));
            const mark = document.createElement("mark");
            mark.className = "user-hl js-remove-hl";
            mark.setAttribute("data-hl", ph);
            mark.setAttribute("title", "Нажмите, чтобы убрать выделение маркером");
            mark.textContent = ph;
            const after = document.createTextNode(val.slice(idx + ph.length));

            const parent = node.parentNode;
            parent.insertBefore(before, node);
            parent.insertBefore(mark, node);
            parent.insertBefore(after, node);
            parent.removeChild(node);

            highlightInTextNodes(before);
            highlightInTextNodes(after);
            return;
          }
        }
      } else if (node.nodeType === 1 && node.tagName !== "MARK" && node.tagName !== "SCRIPT") {
        Array.from(node.childNodes).forEach(highlightInTextNodes);
      }
    }

    highlightInTextNodes(root);
    return root.innerHTML;
  }

  // ==================== #13. КОМПАКТНАЯ PDF-ШПАРГАЛКА ПО ОШИБКАМ И СЛОЖНЫМ ====================

  function openPrintableCheatSheet({ subject, subtitle, items }) {
    if (!items || !items.length) return;
    const win = window.open("", "_blank");
    if (!win) {
      alert("Разрешите всплывающие окна в браузере для открытия страницы печати PDF-шпаргалки.");
      return;
    }

    const rowsHtml = items
      .map(
        (it, i) => `
        <div class="sheet-item">
          <div class="sheet-q"><span class="num">№${it.number || i + 1}.</span> ${it.questionHtml || escapeHtml(it.question || "")}</div>
          <div class="sheet-a">✓ <strong>${it.answerHtml || escapeHtml(it.answer || "")}</strong></div>
        </div>
      `
      )
      .join("");

    win.document.write(`<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8" />
  <title>Шпаргалка — ${escapeHtml(subject)}</title>
  <style>
    body { font-family: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #111827; max-width: 860px; margin: 24px auto; padding: 0 18px; line-height: 1.45; }
    .toolbar { display: flex; justify-content: space-between; align-items: center; padding: 12px 16px; background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 10px; margin-bottom: 20px; }
    .print-btn { background: #3b63f6; color: #fff; border: none; padding: 10px 18px; border-radius: 8px; font-weight: 700; cursor: pointer; font-size: 14px; }
    h1 { font-size: 20px; margin: 0 0 4px; }
    .sub { color: #4b5563; font-size: 13px; margin-bottom: 16px; }
    .sheet-item { padding: 9px 0; border-bottom: 1px solid #e5e7eb; break-inside: avoid; }
    .sheet-q { font-size: 13.5px; margin-bottom: 4px; }
    .sheet-q .num { font-weight: 800; color: #3b63f6; }
    .sheet-a { font-size: 13.5px; color: #047857; background: #ecfdf5; display: inline-block; padding: 3px 9px; border-radius: 6px; }
    img { max-height: 140px; max-width: 100%; display: block; margin: 6px 0; }
    @media print {
      .toolbar { display: none !important; }
      body { margin: 0; padding: 8px; }
    }
  </style>
</head>
<body>
  <div class="toolbar">
    <div><strong>📄 Компактный лист повторения (${items.length} вопр.)</strong> — только вопросы и верные ответы</div>
    <button class="print-btn" onclick="window.print()">🖨️ Сохранить в PDF / Печать</button>
  </div>
  <h1>${escapeHtml(subject)}</h1>
  <div class="sub">${escapeHtml(subtitle || "")} • Сформировано в ExamPrep</div>
  ${rowsHtml}
</body>
</html>`);
    win.document.close();
  }

  global.StudyTools = {
    getStarredSet,
    isStarred,
    toggleStar,
    addManyStars,
    getMasteredSet,
    recordAnswerMastery,
    resetMastery,
    pickSmartCoverageBatch,
    saveQuizProgress,
    getSavedQuizProgress,
    restoreQuizQuestionsFromSnapshot,
    clearSavedQuizProgress,
    startAudioReading,
    togglePauseAudioReading,
    stopAudioReading,
    getAudioState,
    buildClozeQuestions,
    getHighlightsForItem,
    addHighlightPhrase,
    removeHighlightPhrase,
    clearHighlightsForItem,
    applyHighlightsToHtml,
    openPrintableCheatSheet
  };
})(window);
