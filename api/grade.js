const DEFAULT_API_KEY = process.env.GEMINI_API_KEY || "";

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
  "gemini-2.5-flash-lite",
  "gemini-2.5-flash"
];

function parseDataUrl(dataUrl) {
  if (!dataUrl || typeof dataUrl !== "string") return null;
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) return null;
  return { mimeType: match[1], data: match[2].replace(/\s+/g, "") };
}

function buildGeminiPayload(items, systemInstruction, includeSchema = true) {
  const parts = [];
  parts.push({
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
      "Пиши все поля на русском языке. Если ответ поверхностный, содержит ошибки или не раскрывает суть — снижай балл строго и объективно."
  });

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
        parts.push({
          inlineData: {
            mimeType: parsed.mimeType,
            data: parsed.data
          }
        });
      }
    }
  }

  const generationConfig = {
    temperature: 0.15,
    responseMimeType: "application/json"
  };

  if (includeSchema) {
    generationConfig.responseSchema = {
      type: "OBJECT",
      properties: {
        results: {
          type: "ARRAY",
          items: {
            type: "OBJECT",
            properties: {
              index: { type: "INTEGER" },
              score: { type: "NUMBER" },
              verdict: { type: "STRING" },
              correctPoints: { type: "STRING" },
              missedDetails: { type: "STRING" },
              errorsToFix: { type: "STRING" },
              detailedFeedback: { type: "STRING" }
            },
            required: ["index", "score", "verdict", "missedDetails", "errorsToFix", "detailedFeedback"]
          }
        },
        overallSummary: { type: "STRING" }
      },
      required: ["results", "overallSummary"]
    };
  }

  return {
    systemInstruction: {
      parts: [{ text: (systemInstruction && systemInstruction.trim()) || DEFAULT_SYSTEM_INSTRUCTION }]
    },
    contents: [
      {
        role: "user",
        parts
      }
    ],
    generationConfig
  };
}

function extractJsonFromCandidate(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  let rawText = "";
  for (const p of parts) {
    if (typeof p.text === "string" && !p.thought) {
      rawText += p.text;
    }
  }
  if (!rawText && parts[0]?.text) {
    rawText = parts[0].text;
  }
  rawText = rawText.trim();
  const fenceMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    rawText = fenceMatch[1].trim();
  }
  return JSON.parse(rawText);
}

module.exports = async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body || {};
    const apiKey = (body.apiKey && body.apiKey.trim()) || DEFAULT_API_KEY;
    if (!apiKey) {
      return res.status(500).json({
        error: "API ключ не задан на сервере. Добавьте переменную окружения GEMINI_API_KEY в настройках Vercel (Settings → Environment Variables)."
      });
    }

    const requestedModel = (body.model && body.model.trim()) || "gemini-3.5-flash-lite";
    const systemInstruction = body.systemInstruction || DEFAULT_SYSTEM_INSTRUCTION;
    const items = Array.isArray(body.items) ? body.items : [];

    if (!items.length) {
      return res.status(400).json({ error: "Нет ответов для проверки." });
    }

    const modelsToTry = [
      requestedModel,
      ...FALLBACK_MODELS.filter((m) => m !== requestedModel)
    ];

    let lastError = null;

    // Сначала пробуем бесплатный Gemini API (generativelanguage.googleapis.com) по всем моделям,
    // и только если сам ключ предназначен исключительно для Vertex AI — пробуем aiplatform.googleapis.com
    const providers = [
      (m) => `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(m)}:generateContent`,
      (m) => `https://aiplatform.googleapis.com/v1/publishers/google/models/${encodeURIComponent(m)}:generateContent`
    ];

    for (let pIdx = 0; pIdx < providers.length; pIdx++) {
      const makeUrl = providers[pIdx];
      let providerAuthFailed = false;

      for (const model of modelsToTry) {
        const url = makeUrl(model);

        for (const useSchema of [true, false]) {
          const payload = buildGeminiPayload(items, systemInstruction, useSchema);
          const upstream = await fetch(url, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": apiKey
            },
            body: JSON.stringify(payload)
          });

          const respText = await upstream.text();

          if (upstream.ok) {
            const rawData = JSON.parse(respText);
            const parsed = extractJsonFromCandidate(rawData);
            return res.status(200).json({
              modelUsed: model,
              ...parsed
            });
          }

          let errMsg = respText;
          try {
            const errJson = JSON.parse(respText);
            errMsg = errJson?.error?.message || respText;
          } catch (_) {}

          lastError = { status: upstream.status, model, message: errMsg };

          // 404 — пробуем следующее имя модели у этого же провайдера
          if (upstream.status === 404) {
            break;
          }
          // 400 со схемой — пробуем без строгой схемы
          if (upstream.status === 400 && useSchema) {
            continue;
          }
          // 429 (квота исчерпана) — сразу возвращаем понятную ошибку
          if (upstream.status === 429) {
            return res.status(429).json({
              error: `Превышен лимит запросов API (429): ${errMsg}`
            });
          }
          // 401/403 — на первом провайдере переключаемся на второй провайдер (на случай чистого Vertex-ключа)
          if (upstream.status === 401 || upstream.status === 403) {
            providerAuthFailed = true;
            break;
          }
          break;
        }

        if (providerAuthFailed) break;
      }
    }

    return res.status(lastError?.status || 500).json({
      error: `Ошибка API (${lastError?.status || 500}): ${lastError?.message || "Неизвестная ошибка"}`
    });
  } catch (err) {
    return res.status(500).json({
      error: `Внутренняя ошибка сервера проверки: ${err.message || String(err)}`
    });
  }
};
