/**
 * Модуль проверки открытых экзаменационных билетов и вопросов с помощью ИИ (gemini-3.5-flash-lite).
 * Автоматически использует серверный прокси /api/grade (на Vercel и локальном сервере)
 * с прямым клиентским фолбэком для статического хостинга.
 */

(function (global) {
  "use strict";

  const DEFAULT_API_KEY = "";
  const DEFAULT_MODEL = "gemini-3.5-flash-lite";

  const DEFAULT_SYSTEM_INSTRUCTION = `Ты — строгий экзаменатор университета.

Я буду записывать ответы на экзаменационные билеты.

Твои обязанности:

1. Внимательно читать мой ответ до конца.
2. Проверять фактическую правильность написанного.
3. Отмечать пропущенные важные определения, даты, имена и термины.
4. Не требовать дословного воспроизведения эталонного ответа, если смысл передан правильно.
5. Не засчитывать неправильные утверждения только потому, что остальная часть ответа верна.
6. После завершения ответа выставлять оценку от 0 до 10.
7. Объяснять, что именно я упустил и что нужно исправить.

Будь строгим и объективным. Не завышай оценки ради поддержки.`;

  const FALLBACK_MODELS = [
    "gemini-3.5-flash-lite",
    "gemini-3.5-flash-lite-preview",
    "gemini-3.1-flash-lite",
    "gemini-3.1-flash-lite-preview",
    "gemini-2.5-flash-lite"
  ];

  function parseDataUrl(dataUrl) {
    if (!dataUrl || typeof dataUrl !== "string") return null;
    const m = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
    if (!m) return null;
    return { mimeType: m[1], data: m[2].replace(/\s+/g, "") };
  }

  function buildDirectPayload(items, systemInstruction) {
    const parts = [
      {
        text:
          "Проверь письменные ответы студента на экзаменационные вопросы ниже строго по твоей инструкции.\n" +
          "Верни ответ СТРОГО в формате JSON объекта со структурой:\n" +
          '{\n' +
          '  "results": [\n' +
          '    {\n' +
          '      "index": <число index из вопроса>,\n' +
          '      "score": <оценка от 0 до maxPoints>,\n' +
          '      "verdict": "<краткий вердикт в 3-7 слов>",\n' +
          '      "correctPoints": "<что в ответе студента раскрыто верно по смыслу>",\n' +
          '      "missedDetails": "<какие важные определения, даты, имена, факты и термины упущены>",\n' +
          '      "errorsToFix": "<фактические ошибки/неточности и что конкретно нужно исправить и подучить>",\n' +
          '      "detailedFeedback": "<объективное итоговое объяснение оценки от лица строгого экзаменатора>"\n' +
          '    }\n' +
          '  ],\n' +
          '  "overallSummary": "<общее резюме экзаменатора по всей работе и рекомендации для подготовки>"\n' +
          '}\n' +
          "Пиши все поля на русском языке. Не завышай оценки."
      }
    ];

    for (const item of items) {
      const maxPts = Number(item.maxPoints) || 10;
      const refText =
        item.referenceAnswer && item.referenceAnswer.trim()
          ? item.referenceAnswer.trim()
          : "(Эталонный ответ в документе отсутствует — проверяй по строгим академическим знаниям университетского курса)";

      let block =
        `\n--- ВОПРОС (index: ${item.index}, Номер: ${item.questionNumber || item.index + 1}, Максимум баллов: ${maxPts}) ---\n` +
        `Формулировка вопроса:\n${item.question || ""}\n\n` +
        `Эталонный ответ (для сверки фактов, дат, имён, определений и смысла):\n${refText}\n\n` +
        `Ответ студента:\n${item.studentAnswer || ""}\n`;

      const imgs = Array.isArray(item.images) ? item.images : [];
      if (imgs.length > 0) {
        block += `(К этому вопросу прикреплено изображений: ${imgs.length})\n`;
      }
      parts.push({ text: block });

      for (const imgUrl of imgs) {
        const parsed = parseDataUrl(imgUrl);
        if (parsed) {
          parts.push({ inlineData: parsed });
        }
      }
    }

    return {
      systemInstruction: {
        role: "system",
        parts: [{ text: (systemInstruction && systemInstruction.trim()) || DEFAULT_SYSTEM_INSTRUCTION }]
      },
      contents: [{ role: "user", parts }],
      generationConfig: {
        temperature: 0.15,
        responseMimeType: "application/json"
      }
    };
  }

  function extractJsonText(rawData) {
    const parts = rawData?.candidates?.[0]?.content?.parts || [];
    let txt = "";
    for (const p of parts) {
      if (typeof p.text === "string" && !p.thought) txt += p.text;
    }
    if (!txt && parts[0]?.text) txt = parts[0].text;
    txt = txt.trim();
    const m = txt.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (m) txt = m[1].trim();
    return JSON.parse(txt);
  }

  async function callDirectBrowserFallback(items, config) {
    const apiKey = (config.apiKey && config.apiKey.trim()) || DEFAULT_API_KEY;
    const requestedModel = (config.model && config.model.trim()) || DEFAULT_MODEL;
    const models = [requestedModel, ...FALLBACK_MODELS.filter((m) => m !== requestedModel)];
    const payloadStr = JSON.stringify(buildDirectPayload(items, config.systemInstruction));

    let lastErr = null;
    for (const model of models) {
      const baseUrl = apiKey.startsWith("AIza")
        ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`
        : `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

      try {
        const resp = await fetch(baseUrl, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: payloadStr
        });

        const text = await resp.text();
        if (resp.ok) {
          const parsed = extractJsonText(JSON.parse(text));
          return { modelUsed: model, ...parsed };
        }
        if (resp.status === 404) {
          lastErr = new Error(`Модель ${model} не найдена (404)`);
          continue;
        }
        let msg = text;
        try {
          msg = JSON.parse(text)?.error?.message || text;
        } catch (_) {}
        throw new Error(`Ошибка API (${resp.status}): ${msg}`);
      } catch (err) {
        lastErr = err;
        // Если сетевая/CORS ошибка на GitHub Pages, даём понятную подсказку про Vercel
        if (err instanceof TypeError && /fetch|network/i.test(err.message)) {
          throw new Error(
            "Браузер заблокировал прямой CORS-запрос к Vertex AI на статическом хостинге. " +
              "Для работы ИИ-проверки разверните этот же GitHub-репозиторий на Vercel (там автоматически заработает встроенный серверный прокси /api/grade) или запустите local_server.py."
          );
        }
        break;
      }
    }
    throw lastErr || new Error("Не удалось получить ответ от ИИ.");
  }

  async function gradeExamAnswers(submissions) {
    const customApiKey = await global.ExamStorage.getSetting("ai_api_key", DEFAULT_API_KEY);
    const customModel = await global.ExamStorage.getSetting("ai_model", DEFAULT_MODEL);
    const customInstruction = await global.ExamStorage.getSetting(
      "ai_system_instruction",
      DEFAULT_SYSTEM_INSTRUCTION
    );

    const nonEmptyItems = [];
    const resultsByIndex = new Map();

    submissions.forEach((sub, idx) => {
      const maxPts = Number(sub.maxPoints) || 10;
      const ans = (sub.studentAnswer || "").trim();
      if (!ans) {
        resultsByIndex.set(idx, {
          index: idx,
          score: 0,
          maxPoints: maxPts,
          verdict: "Ответ не дан",
          correctPoints: "Поле ответа оставлено пустым.",
          missedDetails: "Пропущен весь материал по вопросу: ключевые определения, факты, даты и термины.",
          errorsToFix: "Внимательно изучите эталонный ответ ниже и попробуйте сдать вопрос повторно.",
          detailedFeedback: "Ответ отсутствует, поэтому строго выставляется 0 баллов."
        });
      } else {
        nonEmptyItems.push({
          index: idx,
          questionNumber: sub.questionNumber || idx + 1,
          question: sub.question,
          referenceAnswer: sub.referenceAnswer || "",
          studentAnswer: ans,
          images: sub.images || [],
          maxPoints: maxPts
        });
      }
    });

    let overallSummary = "Все поля ответов были оставлены пустыми. Изучите эталонные ответы и попробуйте снова.";
    let modelUsed = customModel || DEFAULT_MODEL;

    if (nonEmptyItems.length > 0) {
      let aiResponse = null;
      let shouldFallbackDirect = false;

      try {
        const proxyResp = await fetch("./api/grade", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            apiKey: customApiKey,
            model: customModel,
            systemInstruction: customInstruction,
            items: nonEmptyItems
          })
        });

        if (proxyResp.status === 404 || proxyResp.status === 405) {
          shouldFallbackDirect = true;
        } else {
          const data = await proxyResp.json();
          if (!proxyResp.ok) {
            throw new Error(data?.error || `Ошибка проверки (${proxyResp.status})`);
          }
          aiResponse = data;
        }
      } catch (err) {
        if (err instanceof SyntaxError) {
          shouldFallbackDirect = true;
        } else if (!shouldFallbackDirect) {
          // Если локально открыт file:// без сервера
          if (location.protocol === "file:") {
            shouldFallbackDirect = true;
          } else {
            throw err;
          }
        }
      }

      if (shouldFallbackDirect) {
        aiResponse = await callDirectBrowserFallback(nonEmptyItems, {
          apiKey: customApiKey,
          model: customModel,
          systemInstruction: customInstruction
        });
      }

      if (aiResponse) {
        modelUsed = aiResponse.modelUsed || modelUsed;
        overallSummary = aiResponse.overallSummary || "Проверка завершена.";
        const aiList = Array.isArray(aiResponse.results) ? aiResponse.results : [];

        for (let k = 0; k < nonEmptyItems.length; k++) {
          const reqItem = nonEmptyItems[k];
          const matched =
            aiList.find((r) => Number(r.index) === reqItem.index) || aiList[k] || {};
          const rawScore = Number(matched.score);
          const clampedScore = isNaN(rawScore)
            ? 0
            : Math.min(reqItem.maxPoints, Math.max(0, Math.round(rawScore * 10) / 10));

          resultsByIndex.set(reqItem.index, {
            index: reqItem.index,
            score: clampedScore,
            maxPoints: reqItem.maxPoints,
            verdict: matched.verdict || "Проверено экзаменатором",
            correctPoints: matched.correctPoints || "—",
            missedDetails: matched.missedDetails || "Существенных пропусков не отмечено.",
            errorsToFix: matched.errorsToFix || "Фактических ошибок не обнаружено.",
            detailedFeedback: matched.detailedFeedback || ""
          });
        }
      }
    }

    const orderedResults = submissions.map((sub, idx) => {
      const r = resultsByIndex.get(idx);
      return {
        ...r,
        questionNumber: sub.questionNumber || idx + 1,
        question: sub.question,
        referenceAnswer: sub.referenceAnswer || "",
        studentAnswer: sub.studentAnswer || "",
        images: sub.images || []
      };
    });

    const totalScore = Math.round(orderedResults.reduce((acc, r) => acc + r.score, 0) * 10) / 10;
    const maxTotalScore = orderedResults.reduce((acc, r) => acc + r.maxPoints, 0);

    return {
      modelUsed,
      totalScore,
      maxTotalScore,
      overallSummary,
      results: orderedResults
    };
  }

  global.AIGrader = {
    DEFAULT_API_KEY,
    DEFAULT_MODEL,
    DEFAULT_SYSTEM_INSTRUCTION,
    gradeExamAnswers
  };
})(window);
