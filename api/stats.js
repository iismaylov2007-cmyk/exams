/**
 * Vercel Serverless API для общей статистики и рейтинга студентов (/api/stats).
 * Хранит данные в приватном (Secret) GitHub Gist через GITHUB_STATS_TOKEN:
 * - Не вызывает пересборку (redeploy) сайта на Vercel при каждой сдаче теста!
 * - Мгновенно синхронизирует результаты между телефонами и ноутбуками всей группы.
 * - Защищает админские действия (переименование студентов, удаление попыток) паролем создателя.
 */

const STATS_GIST_FILENAME = "examprep_group_stats.json";
const STATS_GIST_DESC = "ExamPrep — База статистики и результатов студентов";
const ADMIN_PASSWORD = process.env.CREATOR_PASSWORD || "ghrdmbd";
const MAX_ATTEMPTS_STORED = 3000;

let cachedGistId = process.env.STATS_GIST_ID || null;

function emptyStatsData() {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    students: {},
    attempts: []
  };
}

async function ghRequest(path, token, options = {}) {
  const resp = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(options.headers || {})
    }
  });
  const text = await resp.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (_) {}
  if (!resp.ok) {
    throw new Error(json?.message || `GitHub Gist API error (${resp.status})`);
  }
  return json;
}

async function findOrCreateStatsGist(token) {
  if (cachedGistId) {
    try {
      const existing = await ghRequest(`/gists/${cachedGistId}`, token);
      if (existing && existing.files && existing.files[STATS_GIST_FILENAME]) {
        return existing;
      }
    } catch (_) {
      cachedGistId = null;
    }
  }

  // Ищем среди существующих Gist аккаунта
  const gists = await ghRequest("/gists?per_page=100", token);
  if (Array.isArray(gists)) {
    const found = gists.find((g) => g.files && g.files[STATS_GIST_FILENAME]);
    if (found) {
      cachedGistId = found.id;
      return await ghRequest(`/gists/${found.id}`, token);
    }
  }

  // Автоматически создаём новый секретный Gist при самом первом обращении
  const initial = emptyStatsData();
  const created = await ghRequest("/gists", token, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      description: STATS_GIST_DESC,
      public: false,
      files: {
        [STATS_GIST_FILENAME]: {
          content: JSON.stringify(initial, null, 2)
        }
      }
    })
  });
  cachedGistId = created.id;
  return created;
}

async function readStatsFromGist(token) {
  const gist = await findOrCreateStatsGist(token);
  const fileObj = gist.files?.[STATS_GIST_FILENAME];
  let rawContent = fileObj?.content || "";

  if (fileObj?.truncated && fileObj?.raw_url) {
    const rawResp = await fetch(fileObj.raw_url, {
      headers: { Authorization: `Bearer ${token}` }
    });
    rawContent = await rawResp.text();
  }

  let parsed = emptyStatsData();
  try {
    const data = JSON.parse(rawContent);
    if (data && typeof data === "object") {
      parsed = {
        version: 1,
        updatedAt: data.updatedAt || new Date().toISOString(),
        students: data.students && typeof data.students === "object" ? data.students : {},
        attempts: Array.isArray(data.attempts) ? data.attempts : []
      };
    }
  } catch (_) {}

  return { gistId: gist.id, data: parsed };
}

async function writeStatsToGist(token, gistId, statsData) {
  statsData.updatedAt = new Date().toISOString();
  if (statsData.attempts.length > MAX_ATTEMPTS_STORED) {
    statsData.attempts = statsData.attempts.slice(-MAX_ATTEMPTS_STORED);
  }
  await ghRequest(`/gists/${gistId}`, token, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      files: {
        [STATS_GIST_FILENAME]: {
          content: JSON.stringify(statsData, null, 2)
        }
      }
    })
  });
}

function cleanStudentName(name) {
  return String(name || "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 48);
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
  res.setHeader("Cache-Control", "no-store");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  const token = (process.env.GITHUB_STATS_TOKEN || "").trim();
  if (!token) {
    return res.status(200).json({
      configured: false,
      ...emptyStatsData()
    });
  }

  try {
    if (req.method === "GET") {
      const { data } = await readStatsFromGist(token);
      return res.status(200).json({ configured: true, ...data });
    }

    if (req.method !== "POST") {
      return res.status(405).json({ error: "Method not allowed" });
    }

    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const action = body.action;
    const { gistId, data } = await readStatsFromGist(token);

    // 1. Регистрация студента при первом входе
    if (action === "register_student") {
      const studentId = String(body.studentId || "").trim().slice(0, 64);
      const name = cleanStudentName(body.name);
      if (!studentId || !name) {
        return res.status(400).json({ error: "Укажите корректное имя студента." });
      }
      const existing = data.students[studentId];
      const now = new Date().toISOString();
      if (existing && existing.lockedByAdmin) {
        // Если админ уже закрепил исправленное имя за этим студентом — возвращаем имя от админа
        existing.lastSeenAt = now;
      } else {
        data.students[studentId] = {
          id: studentId,
          name,
          lockedByAdmin: false,
          registeredAt: existing?.registeredAt || now,
          lastSeenAt: now
        };
      }
      await writeStatsToGist(token, gistId, data);
      return res.status(200).json({
        configured: true,
        student: data.students[studentId],
        ...data
      });
    }

    // 2. Запись результата пройденного теста или открытого билета
    if (action === "record_attempt") {
      const att = body.attempt || {};
      const studentId = String(att.studentId || "").trim().slice(0, 64);
      if (!studentId || !att.subject) {
        return res.status(400).json({ error: "Некорректные данные попытки." });
      }
      const now = new Date().toISOString();
      const knownStudent = data.students[studentId];
      const fallbackName = cleanStudentName(att.studentName) || "Студент";

      if (!knownStudent) {
        data.students[studentId] = {
          id: studentId,
          name: fallbackName,
          lockedByAdmin: false,
          registeredAt: now,
          lastSeenAt: now
        };
      } else {
        knownStudent.lastSeenAt = now;
      }

      const officialName = data.students[studentId].name;
      const score = Math.max(0, Math.round((Number(att.score) || 0) * 100) / 100);
      const maxScore = Math.max(0.1, Math.round((Number(att.maxScore) || 1) * 100) / 100);
      const percent = Math.min(100, Math.max(0, Math.round((score / maxScore) * 100)));

      const record = {
        id: `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        studentId,
        studentName: officialName,
        testId: String(att.testId || ""),
        subject: String(att.subject || "").trim().slice(0, 120),
        testType: att.testType === "open" ? "open" : "closed",
        modeLabel: String(att.modeLabel || "").trim().slice(0, 100),
        score,
        maxScore,
        percent,
        correctCount: Number(att.correctCount) || 0,
        totalQuestions: Number(att.totalQuestions) || 0,
        completedAt: now
      };

      data.attempts.push(record);
      await writeStatsToGist(token, gistId, data);
      return res.status(200).json({ configured: true, recorded: record, ...data });
    }

    // ==================== АДМИНСКИЕ ДЕЙСТВИЯ (ТРЕБУЮТ ПАРОЛЬ СОЗДАТЕЛЯ) ====================

    if (body.adminPassword !== ADMIN_PASSWORD) {
      return res.status(403).json({ error: "Неверный пароль администратора." });
    }

    if (action === "rename_student") {
      const studentId = String(body.studentId || "").trim();
      const newName = cleanStudentName(body.newName);
      if (!studentId || !newName) {
        return res.status(400).json({ error: "Укажите студента и новое имя." });
      }
      const now = new Date().toISOString();
      if (!data.students[studentId]) {
        data.students[studentId] = {
          id: studentId,
          name: newName,
          lockedByAdmin: true,
          registeredAt: now,
          lastSeenAt: now
        };
      } else {
        data.students[studentId].name = newName;
        data.students[studentId].lockedByAdmin = true;
      }

      // Обновляем имя также во всех прошлых результатах этого студента
      for (const a of data.attempts) {
        if (a.studentId === studentId) {
          a.studentName = newName;
        }
      }

      await writeStatsToGist(token, gistId, data);
      return res.status(200).json({ configured: true, ...data });
    }

    if (action === "delete_attempt") {
      const attemptId = String(body.attemptId || "").trim();
      data.attempts = data.attempts.filter((a) => a.id !== attemptId);
      await writeStatsToGist(token, gistId, data);
      return res.status(200).json({ configured: true, ...data });
    }

    if (action === "delete_student") {
      const studentId = String(body.studentId || "").trim();
      delete data.students[studentId];
      data.attempts = data.attempts.filter((a) => a.studentId !== studentId);
      await writeStatsToGist(token, gistId, data);
      return res.status(200).json({ configured: true, ...data });
    }

    return res.status(400).json({ error: "Неизвестное действие." });
  } catch (err) {
    return res.status(500).json({
      error: `Ошибка сервера статистики: ${err.message || String(err)}`
    });
  }
};
