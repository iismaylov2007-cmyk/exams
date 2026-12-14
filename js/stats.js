/**
 * Клиентский модуль профиля студента, таблицы результатов и рейтинга группы (ExamStats):
 * - Запоминает уникальный ID устройства студента и его имя при первом входе
 * - Автоматически синхронизирует имя студента, если администратор переименовал его
 * - Отправляет результаты закрытых и открытых тестов на /api/stats (с локальным резервом в localStorage)
 * - Предоставляет функции администрирования (переименование студентов, удаление попыток и профилей)
 */

(function (global) {
  "use strict";

  const LS_STUDENT_ID = "examprep_student_id";
  const LS_STUDENT_NAME = "examprep_student_name";
  const LS_STUDENT_LOCKED = "examprep_student_locked";
  const LS_LOCAL_STATS = "examprep_local_stats_fallback";

  let cachedStats = {
    configured: false,
    students: {},
    attempts: []
  };

  function getOrCreateStudentId() {
    let id = localStorage.getItem(LS_STUDENT_ID);
    if (!id) {
      id = `stu_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(LS_STUDENT_ID, id);
    }
    return id;
  }

  function getMyProfile() {
    const studentId = getOrCreateStudentId();
    const name = (localStorage.getItem(LS_STUDENT_NAME) || "").trim();
    const lockedByAdmin = localStorage.getItem(LS_STUDENT_LOCKED) === "1";
    return {
      studentId,
      name,
      isRegistered: Boolean(name),
      lockedByAdmin
    };
  }

  function readLocalFallbackStats() {
    try {
      const raw = localStorage.getItem(LS_LOCAL_STATS);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          students: parsed.students || {},
          attempts: Array.isArray(parsed.attempts) ? parsed.attempts : []
        };
      }
    } catch (_) {}
    return { students: {}, attempts: [] };
  }

  function writeLocalFallbackStats(data) {
    try {
      localStorage.setItem(
        LS_LOCAL_STATS,
        JSON.stringify({
          students: data.students || {},
          attempts: (data.attempts || []).slice(-500)
        })
      );
    } catch (_) {}
  }

  function applyServerPayload(payload) {
    if (!payload || typeof payload !== "object") return cachedStats;

    if (payload.configured) {
      cachedStats = {
        configured: true,
        students: payload.students || {},
        attempts: Array.isArray(payload.attempts) ? payload.attempts : []
      };

      // Синхронизируем собственное имя студента, если администратор переименовал его на сервере!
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
        students: local.students,
        attempts: local.attempts
      };
    }

    // Гарантируем актуальные имена студентов во всех записях попыток
    for (const att of cachedStats.attempts) {
      const st = cachedStats.students[att.studentId];
      if (st && st.name) {
        att.studentName = st.name;
      }
    }

    return cachedStats;
  }

  async function apiStatsCall(method = "GET", body = null) {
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
      const resp = await fetch("./api/stats", opts);
      if (resp.status === 404) return { configured: false };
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
    if (!cleanName) {
      throw new Error("Пожалуйста, введите ваше имя.");
    }

    const studentId = getOrCreateStudentId();
    localStorage.setItem(LS_STUDENT_NAME, cleanName);

    // Сохраняем также локально на случай работы без GITHUB_STATS_TOKEN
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

    const payload = {
      studentId: profile.studentId,
      studentName,
      testId: attemptInfo.testId || "",
      subject: attemptInfo.subject || "Предмет",
      testType: attemptInfo.testType === "open" ? "open" : "closed",
      modeLabel: attemptInfo.modeLabel || "",
      score,
      maxScore,
      percent,
      correctCount: Number(attemptInfo.correctCount) || 0,
      totalQuestions: Number(attemptInfo.totalQuestions) || 0
    };

    // Всегда дублируем в локальный резерв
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
    local.attempts.push({
      id: `loc_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      ...payload,
      completedAt: now
    });
    writeLocalFallbackStats(local);

    const resp = await apiStatsCall("POST", {
      action: "record_attempt",
      attempt: payload
    });
    return applyServerPayload(resp);
  }

  async function adminRenameStudent(studentId, newName, adminPassword) {
    const clean = String(newName || "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 48);
    if (!clean) throw new Error("Имя не может быть пустым.");

    // Локальный резерв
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

  function getCachedStats() {
    return cachedStats;
  }

  global.ExamStats = {
    getMyProfile,
    fetchStats,
    getCachedStats,
    registerStudentName,
    recordAttempt,
    adminRenameStudent,
    adminDeleteAttempt,
    adminDeleteStudent
  };
})(window);
