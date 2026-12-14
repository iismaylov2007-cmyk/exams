/**
 * Клиентский модуль профиля студента, облачной статистики, ачивок, репортов,
 * объявлений админа и Live Kahoot-комнат (ExamStats v2).
 */

(function (global) {
  "use strict";

  const LS_STUDENT_ID = "examprep_student_id";
  const LS_STUDENT_CODE = "examprep_student_code";
  const LS_STUDENT_CODENAME = "examprep_student_codename"; // Имя по списку (1–13)
  const LS_STUDENT_NAME = "examprep_student_name"; // Отображаемое имя пользователя
  const LS_STUDENT_LOCKED = "examprep_student_locked";
  const LS_LOCAL_STATS = "examprep_local_stats_fallback";
  const LS_LOCAL_JOURNAL = "examprep_local_journal_fallback";
  const LS_MY_HISTORY = "examprep_my_personal_history"; // Личный прогресс, включая черновые тренировки (#20)

  const DEFAULT_GROUP_STUDENTS = [
    { code: "1", name: "Исмаил" },
    { code: "2", name: "Равиль" },
    { code: "3", name: "Мураз" },
    { code: "4", name: "Анар" },
    { code: "5", name: "Эльмир" },
    { code: "6", name: "Юсиф" },
    { code: "7", name: "Наргиз" },
    { code: "8", name: "Магомед" },
    { code: "9", name: "Гюлай" },
    { code: "10", name: "Кянан" },
    { code: "11", name: "Субхан" },
    { code: "12", name: "Зенфира" },
    { code: "13", name: "Саид" }
  ];

  let cachedStats = {
    configured: false,
    serverNow: Date.now(),
    students: {},
    attempts: [],
    wrongCounts: {},
    reports: [],
    announcement: { text: "", exams: [], updatedAt: null }
  };

  function getOrCreateStudentId() {
    const code = (localStorage.getItem(LS_STUDENT_CODE) || "").trim();
    if (code) {
      const codeId = `code_${code}`;
      if (localStorage.getItem(LS_STUDENT_ID) !== codeId) {
        localStorage.setItem(LS_STUDENT_ID, codeId);
      }
      return codeId;
    }
    let id = localStorage.getItem(LS_STUDENT_ID);
    if (!id) {
      id = `stu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(LS_STUDENT_ID, id);
    }
    return id;
  }

  function getMyProfile() {
    const code = (localStorage.getItem(LS_STUDENT_CODE) || "").trim();
    const codeName = (localStorage.getItem(LS_STUDENT_CODENAME) || "").trim();
    const studentId = getOrCreateStudentId();
    const name = (localStorage.getItem(LS_STUDENT_NAME) || codeName || "").trim();
    const lockedByAdmin = localStorage.getItem(LS_STUDENT_LOCKED) === "1";
    // Плашка «Создатель» видна ТОЛЬКО Исмаилу (№1) или при активной авторизации админа
    const isOwner = code === "1";
    return {
      code,
      codeName: codeName || name,
      studentId,
      name,
      isRegistered: Boolean(code && name),
      lockedByAdmin,
      isOwner
    };
  }

  function logoutCurrentProfile() {
    localStorage.removeItem(LS_STUDENT_CODE);
    localStorage.removeItem(LS_STUDENT_CODENAME);
    localStorage.removeItem(LS_STUDENT_NAME);
    localStorage.removeItem(LS_STUDENT_ID);
    localStorage.removeItem(LS_STUDENT_LOCKED);
    sessionStorage.removeItem("examprep_creator_authed");
  }

  function readLocalFallbackJournal() {
    try {
      const raw = localStorage.getItem(LS_LOCAL_JOURNAL);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.students)) {
          return {
            version: Number(parsed.version) || 1,
            updatedAt: parsed.updatedAt || new Date().toISOString(),
            students: parsed.students,
            subjects: Array.isArray(parsed.subjects) ? parsed.subjects : [],
            records: parsed.records && typeof parsed.records === "object" ? parsed.records : {}
          };
        }
      }
    } catch (_) {}
    return {
      version: 1,
      updatedAt: new Date().toISOString(),
      students: DEFAULT_GROUP_STUDENTS.map((s) => ({ ...s })),
      subjects: [],
      records: {}
    };
  }

  function writeLocalFallbackJournal(jdata) {
    try {
      localStorage.setItem(LS_LOCAL_JOURNAL, JSON.stringify(jdata));
    } catch (_) {}
  }

  function readLocalFallbackStats() {
    try {
      const raw = localStorage.getItem(LS_LOCAL_STATS);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          students: p.students || {},
          attempts: Array.isArray(p.attempts) ? p.attempts : [],
          wrongCounts: p.wrongCounts || {},
          reports: Array.isArray(p.reports) ? p.reports : [],
          announcement: p.announcement || { text: "", exams: [], updatedAt: null },
          rooms: p.rooms || {}
        };
      }
    } catch (_) {}
    return {
      students: {},
      attempts: [],
      wrongCounts: {},
      reports: [],
      announcement: { text: "", exams: [], updatedAt: null },
      rooms: {}
    };
  }

  function writeLocalFallbackStats(data) {
    try {
      localStorage.setItem(
        LS_LOCAL_STATS,
        JSON.stringify({
          students: data.students || {},
          attempts: (data.attempts || []).slice(-600),
          wrongCounts: data.wrongCounts || {},
          reports: (data.reports || []).slice(-200),
          announcement: data.announcement || { text: "", exams: [], updatedAt: null },
          rooms: data.rooms || {}
        })
      );
    } catch (_) {}
  }

  function readMyPersonalHistory() {
    try {
      const raw = localStorage.getItem(LS_MY_HISTORY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch (_) {}
    return [];
  }

  function appendMyPersonalHistory(record) {
    try {
      const list = readMyPersonalHistory();
      list.push(record);
      localStorage.setItem(LS_MY_HISTORY, JSON.stringify(list.slice(-400)));
    } catch (_) {}
  }

  function applyServerPayload(payload) {
    if (!payload || typeof payload !== "object") return cachedStats;

    if (payload.configured) {
      cachedStats = {
        configured: true,
        serverNow: payload.serverNow || Date.now(),
        students: payload.students || {},
        attempts: Array.isArray(payload.attempts) ? payload.attempts : [],
        wrongCounts: payload.wrongCounts || {},
        reports: Array.isArray(payload.reports) ? payload.reports : [],
        announcement: payload.announcement || { text: "", exams: [], updatedAt: null }
      };

      const myId = getOrCreateStudentId();
      const srvMe = cachedStats.students[myId];
      if (srvMe && srvMe.name) {
        localStorage.setItem(LS_STUDENT_NAME, srvMe.name);
        localStorage.setItem(LS_STUDENT_LOCKED, srvMe.lockedByAdmin ? "1" : "0");
      }
    } else {
      const local = readLocalFallbackStats();
      cachedStats = {
        configured: false,
        serverNow: Date.now(),
        students: local.students,
        attempts: local.attempts,
        wrongCounts: local.wrongCounts,
        reports: local.reports,
        announcement: local.announcement
      };
    }

    for (const att of cachedStats.attempts) {
      const st = cachedStats.students[att.studentId];
      if (st && st.name) att.studentName = st.name;
    }

    return cachedStats;
  }

  async function apiStatsCall(method = "GET", body = null, queryStr = "") {
    if (typeof location !== "undefined" && location.protocol === "file:") {
      return { configured: false };
    }
    try {
      const opts = {
        method,
        headers: { "Content-Type": "application/json" },
        cache: "no-store"
      };
      if (body) opts.body = JSON.stringify(body);
      const resp = await fetch(`./api/stats${queryStr}`, opts);
      if (resp.status === 404 && method === "GET" && !queryStr) {
        return { configured: false };
      }
      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data?.error || `Ошибка статистики (${resp.status})`);
      }
      return data;
    } catch (err) {
      if (err instanceof TypeError || err instanceof SyntaxError) {
        return { configured: false };
      }
      throw err;
    }
  }

  async function fetchStats() {
    const data = await apiStatsCall("GET");
    return applyServerPayload(data);
  }

  async function registerStudentName(rawName) {
    const cleanName = String(rawName || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 48);
    if (!cleanName) throw new Error("Пожалуйста, введите ваше имя.");

    const studentId = getOrCreateStudentId();
    localStorage.setItem(LS_STUDENT_NAME, cleanName);

    const local = readLocalFallbackStats();
    const now = new Date().toISOString();
    if (!local.students[studentId]?.lockedByAdmin) {
      local.students[studentId] = {
        id: studentId,
        name: cleanName,
        lockedByAdmin: false,
        registeredAt: local.students[studentId]?.registeredAt || now,
        lastSeenAt: now
      };
      for (const a of local.attempts) {
        if (a.studentId === studentId) a.studentName = cleanName;
      }
      writeLocalFallbackStats(local);
    }

    const resp = await apiStatsCall("POST", {
      action: "register_student",
      studentId,
      name: cleanName
    });
    applyServerPayload(resp);
    return getMyProfile();
  }

  async function recordAttempt(attemptInfo) {
    const profile = getMyProfile();
    const studentName = profile.name || "Гость";
    const now = new Date().toISOString();
    const score = Math.max(0, Math.round((Number(attemptInfo.score) || 0) * 100) / 100);
    const maxScore = Math.max(0.1, Math.round((Number(attemptInfo.maxScore) || 1) * 100) / 100);
    const percent = Math.min(100, Math.max(0, Math.round((score / maxScore) * 100)));
    const isDraft = Boolean(attemptInfo.isDraft);
    const wrongQuestionNumbers = Array.isArray(attemptInfo.wrongQuestionNumbers)
      ? attemptInfo.wrongQuestionNumbers
      : [];

    const payload = {
      studentId: profile.studentId,
      studentName,
      testId: attemptInfo.testId || "",
      subject: attemptInfo.subject || "Предмет",
      testType: attemptInfo.testType === "open" ? "open" : "closed",
      modeLabel: attemptInfo.modeLabel || "",
      isDraft,
      isExamSim: Boolean(attemptInfo.isExamSim),
      isKahootWin: Boolean(attemptInfo.isKahootWin),
      score,
      maxScore,
      percent,
      correctCount: Number(attemptInfo.correctCount) || 0,
      totalQuestions: Number(attemptInfo.totalQuestions) || 0,
      wrongQuestionNumbers
    };

    const personalEntry = {
      id: `my_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ...payload,
      completedAt: now
    };
    appendMyPersonalHistory(personalEntry);

    const local = readLocalFallbackStats();
    if (!local.students[profile.studentId]) {
      local.students[profile.studentId] = {
        id: profile.studentId,
        name: studentName,
        lockedByAdmin: false,
        registeredAt: now,
        lastSeenAt: now
      };
    }
    if (payload.testId && wrongQuestionNumbers.length > 0) {
      if (!local.wrongCounts[payload.testId]) local.wrongCounts[payload.testId] = {};
      for (const qn of wrongQuestionNumbers) {
        const k = String(qn);
        local.wrongCounts[payload.testId][k] = (local.wrongCounts[payload.testId][k] || 0) + 1;
      }
    }
    if (!isDraft) {
      local.attempts.push({
        id: `loc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        ...payload,
        completedAt: now
      });
    }
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "record_attempt",
      attempt: payload
    });
    return applyServerPayload(resp);
  }

  // ==================== АЧИВКИ И УДАРНЫЙ РЕЖИМ 🔥 (#12) ====================

  function computeAchievementsAndStreak(attemptsList) {
    if (!Array.isArray(attemptsList) || attemptsList.length === 0) {
      return { streakDays: 0, badges: [] };
    }

    // Считаем дни подряд (streak) по локальным датам YYYY-MM-DD
    const daySet = new Set();
    let hasSniper = false;
    let hasNightOwl = false;
    let hasMarathon = false;
    let hasAiMaster = false;
    let hasKahootChamp = false;
    let hasExamPro = false;

    for (const a of attemptsList) {
      if (a.completedAt) {
        const d = new Date(a.completedAt);
        if (!isNaN(d.getTime())) {
          const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
          daySet.add(ymd);
          const hr = d.getHours();
          if (hr >= 0 && hr < 5) hasNightOwl = true;
        }
      }
      if (a.percent === 100 && (Number(a.totalQuestions) || 0) >= 25) hasSniper = true;
      if ((Number(a.totalQuestions) || 0) >= 100) hasMarathon = true;
      if (a.testType === "open" && a.percent >= 88) hasAiMaster = true;
      if (a.isKahootWin) hasKahootChamp = true;
      if (a.isExamSim && a.percent >= 80) hasExamPro = true;
    }

    const sortedDays = Array.from(daySet).sort().reverse();
    let streakDays = 0;
    if (sortedDays.length > 0) {
      const today = new Date();
      const todayYmd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
      const yest = new Date(today.getTime() - 86400000);
      const yestYmd = `${yest.getFullYear()}-${String(yest.getMonth() + 1).padStart(2, "0")}-${String(yest.getDate()).padStart(2, "0")}`;

      if (sortedDays[0] === todayYmd || sortedDays[0] === yestYmd) {
        streakDays = 1;
        let prevDate = new Date(sortedDays[0] + "T12:00:00");
        for (let i = 1; i < sortedDays.length; i++) {
          const curDate = new Date(sortedDays[i] + "T12:00:00");
          const diffDays = Math.round((prevDate - curDate) / 86400000);
          if (diffDays === 1) {
            streakDays++;
            prevDate = curDate;
          } else {
            break;
          }
        }
      }
    }

    const badges = [];
    if (streakDays >= 2) {
      badges.push({ icon: "🔥", label: `${streakDays} дн.`, title: `Готовится ${streakDays} дн. подряд!` });
    }
    if (hasSniper) {
      badges.push({ icon: "🎯", label: "Снайпер", title: "100% точность на тесте от 25 вопросов" });
    }
    if (hasMarathon) {
      badges.push({ icon: "📚", label: "Марафонец", title: "Прорешал тест от 100 вопросов за раз" });
    }
    if (hasAiMaster) {
      badges.push({ icon: "🤖", label: "Покоритель ИИ", title: "Набрал 88%+ у строгого ИИ-экзаменатора" });
    }
    if (hasExamPro) {
      badges.push({ icon: "⏱️", label: "Сдал на время", title: "Успешно прошёл режим экзамена с таймером (80%+)" });
    }
    if (hasKahootChamp) {
      badges.push({ icon: "👑", label: "Чемпион Блица", title: "Победитель режима БЛИЦ" });
    }
    if (hasNightOwl) {
      badges.push({ icon: "🦉", label: "Ночной дозор", title: "Подготовка к экзамену глубокой ночью (00:00–05:00)" });
    }

    return { streakDays, badges };
  }

  // ==================== РЕПОРТЫ ОБ ОШИБКАХ (#19) И БАННЕР ОБЪЯВЛЕНИЙ (#7) ====================

  async function submitQuestionReport(reportPayload) {
    const prof = getMyProfile();
    const full = {
      ...reportPayload,
      studentId: prof.studentId,
      studentName: prof.name || "Студент"
    };

    const local = readLocalFallbackStats();
    local.reports.push({
      id: `lrep_${Date.now()}`,
      ...full,
      status: "open",
      createdAt: new Date().toISOString()
    });
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "submit_report",
      report: full
    });
    return applyServerPayload(resp);
  }

  async function adminResolveReport(reportId, adminPassword) {
    const local = readLocalFallbackStats();
    const r = local.reports.find((x) => x.id === reportId);
    if (r) r.status = "resolved";
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "resolve_report",
      reportId,
      adminPassword
    });
    return applyServerPayload(resp);
  }

  async function adminDeleteReport(reportId, adminPassword) {
    const local = readLocalFallbackStats();
    local.reports = local.reports.filter((x) => x.id !== reportId);
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "delete_report",
      reportId,
      adminPassword
    });
    return applyServerPayload(resp);
  }

  async function adminSaveAnnouncement(announcementObj, adminPassword) {
    const local = readLocalFallbackStats();
    local.announcement = {
      ...announcementObj,
      updatedAt: new Date().toISOString()
    };
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "save_announcement",
      announcement: announcementObj,
      adminPassword
    });
    return applyServerPayload(resp);
  }

  // ==================== УПРАВЛЕНИЕ СТУДЕНТАМИ ====================

  async function adminRenameStudent(studentId, newName, adminPassword) {
    const clean = String(newName || "").replace(/\s+/g, " ").trim().slice(0, 48);
    if (!clean) throw new Error("Имя не может быть пустым.");

    const local = readLocalFallbackStats();
    if (local.students[studentId]) {
      local.students[studentId].name = clean;
      local.students[studentId].lockedByAdmin = true;
    } else {
      local.students[studentId] = {
        id: studentId,
        name: clean,
        lockedByAdmin: true,
        registeredAt: new Date().toISOString()
      };
    }
    for (const a of local.attempts) {
      if (a.studentId === studentId) a.studentName = clean;
    }
    writeLocalFallbackStats(local);

    if (studentId === getOrCreateStudentId()) {
      localStorage.setItem(LS_STUDENT_NAME, clean);
      localStorage.setItem(LS_STUDENT_LOCKED, "1");
    }

    const resp = await apiStatsCall("POST", {
      action: "rename_student",
      studentId,
      newName: clean,
      adminPassword
    });
    return applyServerPayload(resp);
  }

  async function adminDeleteAttempt(attemptId, adminPassword) {
    const local = readLocalFallbackStats();
    local.attempts = local.attempts.filter((a) => a.id !== attemptId);
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "delete_attempt",
      attemptId,
      adminPassword
    });
    return applyServerPayload(resp);
  }

  async function adminDeleteStudent(studentId, adminPassword) {
    const local = readLocalFallbackStats();
    delete local.students[studentId];
    local.attempts = local.attempts.filter((a) => a.studentId !== studentId);
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "delete_student",
      studentId,
      adminPassword
    });
    return applyServerPayload(resp);
  }

  async function adminResetStats(clearStudents, adminPassword) {
    const local = readLocalFallbackStats();
    local.attempts = [];
    local.wrongCounts = {};
    if (clearStudents) {
      local.students = {};
    }
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "reset_stats",
      clearStudents: Boolean(clearStudents),
      adminPassword
    });
    return applyServerPayload(resp);
  }

  async function loginWithStudentCode(rawCode, rawCodeName = "", rawDisplayName = "") {
    const cleanCode = String(rawCode || "").trim();
    const cleanCodeName = String(rawCodeName || "").replace(/\s+/g, " ").trim();
    const cleanDisplay = String(rawDisplayName || "").replace(/\s+/g, " ").trim().slice(0, 48);

    if (!cleanCode) {
      throw new Error("Введите ваш код (1–13).");
    }
    if (cleanCode !== "ghrdmbd" && !cleanCodeName) {
      throw new Error("Введите ваше кодовое имя по списку группы (например: Исмаил).");
    }

    let serverPayload = null;
    if (typeof location === "undefined" || location.protocol !== "file:") {
      try {
        const resp = await fetch("./api/journal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          cache: "no-store",
          body: JSON.stringify({
            action: "student_get",
            code: cleanCode,
            codeName: cleanCodeName,
            requireCodeName: cleanCode !== "ghrdmbd"
          })
        });
        const data = await resp.json();
        if (!resp.ok) {
          throw new Error(data?.error || "Неверная пара кодового имени и кода.");
        }
        if (data && data.configured) {
          serverPayload = data;
        }
      } catch (err) {
        if (!(err instanceof TypeError) && !(err instanceof SyntaxError)) {
          throw err;
        }
      }
    }

    // Локальная проверка (фолбэк для file:// или офлайна)
    if (!serverPayload) {
      const localJ = readLocalFallbackJournal();
      if (cleanCode === "ghrdmbd") {
        const owner = localJ.students.find((s) => s.code === "1") || { code: "1", name: "Исмаил" };
        serverPayload = { isAdminLogin: true, student: owner };
      } else {
        const st = localJ.students.find((s) => String(s.code).toLowerCase() === cleanCode.toLowerCase());
        if (!st || cleanCodeName.toLowerCase() !== st.name.toLowerCase()) {
          throw new Error("Неверная пара кодового имени и кода! Проверьте своё имя по списку группы и номер (1–13).");
        }
        serverPayload = { isAdminLogin: false, student: st };
      }
    }

    const st = serverPayload.student;
    const chosenDisplayName = cleanDisplay || st.name;

    localStorage.setItem(LS_STUDENT_CODE, String(st.code));
    localStorage.setItem(LS_STUDENT_CODENAME, String(st.name));
    localStorage.setItem(LS_STUDENT_ID, `code_${st.code}`);
    localStorage.setItem(LS_STUDENT_NAME, chosenDisplayName);

    await registerStudentName(chosenDisplayName).catch(() => {});

    return {
      profile: getMyProfile(),
      isAdminLogin: Boolean(serverPayload.isAdminLogin)
    };
  }

  // ==================== KAHOOT API С ЛОКАЛЬНЫМ РЕЗЕРВОМ (#8) ====================

  async function kahootCreateRoom({ testId, subject, timePerQ, questions }) {
    const prof = getMyProfile();
    const hostName = prof.name || "Ведущий";
    const resp = await apiStatsCall("POST", {
      action: "kahoot_create",
      hostId: prof.studentId,
      hostName,
      testId,
      subject,
      timePerQ,
      questions
    });
    if (resp && resp.configured && resp.room) {
      return resp;
    }

    // Локальный фолбэк (если GITHUB_STATS_TOKEN ещё не подключён — можно играть соло или в одной вкладке/браузере!)
    const local = readLocalFallbackStats();
    const pin = String(Math.floor(1000 + Math.random() * 9000));
    const room = {
      pin,
      hostId: prof.studentId,
      hostName,
      testId,
      subject,
      timePerQ: Number(timePerQ) || 20,
      status: "lobby",
      currentQ: 0,
      questionStartedAt: 0,
      questions,
      players: {
        [prof.studentId]: {
          id: prof.studentId,
          name: hostName,
          score: 0,
          streak: 0,
          lastPoints: 0,
          answers: {}
        }
      },
      createdAt: new Date().toISOString()
    };
    local.rooms[pin] = room;
    writeLocalFallbackStats(local);
    return { configured: false, serverNow: Date.now(), room };
  }

  async function kahootJoinRoom(pin) {
    const prof = getMyProfile();
    const cleanPin = String(pin || "").trim();
    const resp = await apiStatsCall("POST", {
      action: "kahoot_join",
      pin: cleanPin,
      studentId: prof.studentId,
      studentName: prof.name || "Игрок"
    });
    if (resp && resp.configured && resp.room) {
      return resp;
    }

    const local = readLocalFallbackStats();
    const room = local.rooms[cleanPin];
    if (!room) throw new Error(`Комната с PIN-кодом ${cleanPin} не найдена.`);
    if (!room.players[prof.studentId]) {
      room.players[prof.studentId] = {
        id: prof.studentId,
        name: prof.name || "Игрок",
        score: 0,
        streak: 0,
        lastPoints: 0,
        answers: {}
      };
      writeLocalFallbackStats(local);
    }
    return { configured: false, serverNow: Date.now(), room };
  }

  async function kahootPollRoom(pin) {
    const cleanPin = String(pin || "").trim();
    const resp = await apiStatsCall("GET", null, `?pin=${encodeURIComponent(cleanPin)}`);
    if (resp && resp.configured) {
      return resp;
    }
    const local = readLocalFallbackStats();
    const room = local.rooms[cleanPin] || null;
    if (room && room.status === "question") {
      const limitMs = (Number(room.timePerQ) || 20) * 1000;
      if (Date.now() - (room.questionStartedAt || 0) > limitMs + 1000) {
        room.status = "scoreboard";
        writeLocalFallbackStats(local);
      }
    }
    return { configured: false, serverNow: Date.now(), room };
  }

  async function kahootAdvanceRoom(pin) {
    const prof = getMyProfile();
    const cleanPin = String(pin || "").trim();
    const resp = await apiStatsCall("POST", {
      action: "kahoot_advance",
      pin: cleanPin,
      hostId: prof.studentId
    });
    if (resp && resp.configured && resp.room) {
      return resp;
    }

    const local = readLocalFallbackStats();
    const room = local.rooms[cleanPin];
    if (!room) throw new Error("Комната не найдена.");
    if (room.status === "lobby") {
      room.status = "question";
      room.currentQ = 0;
      room.questionStartedAt = Date.now();
    } else if (room.status === "question") {
      room.status = "scoreboard";
    } else if (room.status === "scoreboard") {
      if (room.currentQ + 1 < room.questions.length) {
        room.currentQ += 1;
        room.status = "question";
        room.questionStartedAt = Date.now();
        for (const p of Object.values(room.players)) p.lastPoints = 0;
      } else {
        room.status = "finished";
      }
    }
    writeLocalFallbackStats(local);
    return { configured: false, serverNow: Date.now(), room };
  }

  async function kahootSubmitAnswer(pin, qIdx, optIdx) {
    const prof = getMyProfile();
    const cleanPin = String(pin || "").trim();
    const resp = await apiStatsCall("POST", {
      action: "kahoot_answer",
      pin: cleanPin,
      studentId: prof.studentId,
      studentName: prof.name || "Игрок",
      qIdx,
      optIdx
    });
    if (resp && resp.configured && resp.room) {
      return resp;
    }

    const local = readLocalFallbackStats();
    const room = local.rooms[cleanPin];
    if (!room) throw new Error("Комната не найдена.");
    const player = room.players[prof.studentId];
    if (player && room.status === "question" && qIdx === room.currentQ && !player.answers[qIdx]) {
      const q = room.questions[qIdx];
      const limitMs = (Number(room.timePerQ) || 20) * 1000;
      const elapsedMs = Math.max(0, Date.now() - (room.questionStartedAt || Date.now()));
      const isCorrect = optIdx === q.correctIndex && elapsedMs <= limitMs + 2000;
      let points = 0;
      if (isCorrect) {
        const speedRatio = Math.max(0, Math.min(1, 1 - elapsedMs / limitMs));
        player.streak = (player.streak || 0) + 1;
        points = Math.round(500 + 500 * speedRatio) + Math.min(300, (player.streak - 1) * 100);
      } else {
        player.streak = 0;
      }
      player.score += points;
      player.lastPoints = points;
      player.answers[qIdx] = { optIdx, correct: isCorrect, points, elapsedMs };
      const allPlayers = Object.values(room.players);
      if (allPlayers.every((pl) => Boolean(pl.answers?.[qIdx]))) {
        room.status = "scoreboard";
      }
      writeLocalFallbackStats(local);
    }
    return { configured: false, serverNow: Date.now(), room };
  }

  function getCachedStats() {
    return cachedStats;
  }

  function getTopWrongNumbersForTest(testId, limit = 30) {
    const counts = cachedStats.wrongCounts?.[testId] || {};
    return Object.entries(counts)
      .map(([qNum, cnt]) => ({ questionNumber: Number(qNum), count: Number(cnt) || 0 }))
      .filter((x) => x.questionNumber > 0 && x.count > 0)
      .sort((a, b) => b.count - a.count)
      .slice(0, limit);
  }

  global.ExamStats = {
    DEFAULT_GROUP_STUDENTS,
    getMyProfile,
    logoutCurrentProfile,
    loginWithStudentCode,
    readLocalFallbackJournal,
    writeLocalFallbackJournal,
    fetchStats,
    getCachedStats,
    readMyPersonalHistory,
    computeAchievementsAndStreak,
    getTopWrongNumbersForTest,
    registerStudentName,
    recordAttempt,
    submitQuestionReport,
    adminResolveReport,
    adminDeleteReport,
    adminSaveAnnouncement,
    adminRenameStudent,
    adminDeleteAttempt,
    adminDeleteStudent,
    adminResetStats,
    kahootCreateRoom,
    kahootJoinRoom,
    kahootPollRoom,
    kahootAdvanceRoom,
    kahootSubmitAnswer
  };
})(window);
