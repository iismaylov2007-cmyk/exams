/**
 * Полноценный клиентский парсер .docx документов:
 * - Распаковка ZIP в браузере (через встроенный DecompressionStream или JSZip)
 * - Извлечение форматирования (жирный шрифт, шрифт Aptos, чёрный цвет, стили и списки Word)
 * - Извлечение встроенных изображений из word/media/*
 * - Парсинг закрытых тестов (А-вариант и Перемешанный вариант с жирным Aptos)
 * - Парсинг открытых экзаменов (по билетам и общим списком вопросов с эталонными ответами и картинками)
 */

(function (global) {
  "use strict";

  // ==================== ЧТЕНИЕ ZIP / DOCX ====================

  async function inflateRaw(compressedBytes) {
    if (typeof DecompressionStream === "undefined") {
      throw new Error("Ваш браузер не поддерживает DecompressionStream и JSZip не загружен.");
    }
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    writer.write(compressedBytes);
    writer.close();

    const reader = ds.readable.getReader();
    const chunks = [];
    let totalLen = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      totalLen += value.length;
    }
    const out = new Uint8Array(totalLen);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.length;
    }
    return out;
  }

  async function readZipEntriesNative(arrayBuffer) {
    const bytes = new Uint8Array(arrayBuffer);
    const view = new DataView(arrayBuffer);
    const decoder = new TextDecoder("utf-8");

    // Ищем End of Central Directory (0x06054b50)
    let eocdOffset = -1;
    const minSearch = Math.max(0, bytes.length - 65557);
    for (let i = bytes.length - 22; i >= minSearch; i--) {
      if (view.getUint32(i, true) === 0x06054b50) {
        eocdOffset = i;
        break;
      }
    }
    if (eocdOffset === -1) {
      throw new Error("Файл не является корректным архивом .docx (ZIP).");
    }

    const totalEntries = view.getUint16(eocdOffset + 10, true);
    const cdOffset = view.getUint32(eocdOffset + 16, true);

    const entries = new Map();
    let ptr = cdOffset;

    for (let i = 0; i < totalEntries; i++) {
      if (ptr + 46 > bytes.length || view.getUint32(ptr, true) !== 0x02014b50) {
        break;
      }
      const compressionMethod = view.getUint16(ptr + 10, true);
      const compressedSize = view.getUint32(ptr + 20, true);
      const fileNameLen = view.getUint16(ptr + 28, true);
      const extraLen = view.getUint16(ptr + 30, true);
      const commentLen = view.getUint16(ptr + 32, true);
      const localHeaderOffset = view.getUint32(ptr + 42, true);

      const nameBytes = bytes.subarray(ptr + 46, ptr + 46 + fileNameLen);
      const fileName = decoder.decode(nameBytes);
      ptr += 46 + fileNameLen + extraLen + commentLen;

      if (fileName.endsWith("/")) continue;

      if (view.getUint32(localHeaderOffset, true) !== 0x04034b50) continue;
      const localNameLen = view.getUint16(localHeaderOffset + 26, true);
      const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
      const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
      const compSlice = bytes.subarray(dataStart, dataStart + compressedSize);

      entries.set(fileName, {
        compressionMethod,
        compSlice
      });
    }

    return {
      has(path) {
        return entries.has(path);
      },
      async getBytes(path) {
        const entry = entries.get(path);
        if (!entry) return null;
        if (entry.compressionMethod === 0) return entry.compSlice;
        if (entry.compressionMethod === 8) return await inflateRaw(entry.compSlice);
        throw new Error(`Неподдерживаемый метод сжатия ZIP: ${entry.compressionMethod}`);
      },
      async getText(path) {
        const raw = await this.getBytes(path);
        if (!raw) return null;
        return decoder.decode(raw);
      }
    };
  }

  async function openDocxArchive(arrayBuffer) {
    if (global.JSZip) {
      const zip = await global.JSZip.loadAsync(arrayBuffer);
      return {
        has(path) {
          return Boolean(zip.file(path));
        },
        async getBytes(path) {
          const f = zip.file(path);
          return f ? await f.async("uint8array") : null;
        },
        async getText(path) {
          const f = zip.file(path);
          return f ? await f.async("string") : null;
        }
      };
    }
    return await readZipEntriesNative(arrayBuffer);
  }

  // ==================== ВСПОМОГАТЕЛЬНЫЕ ФУНКЦИИ XML И КАРТИНОК ====================

  function uint8ToBase64(uint8) {
    let binary = "";
    const chunkSize = 0x8000;
    for (let i = 0; i < uint8.length; i += chunkSize) {
      const sub = uint8.subarray(i, i + chunkSize);
      binary += String.fromCharCode.apply(null, sub);
    }
    return btoa(binary);
  }

  function guessMimeType(filePath) {
    const ext = (filePath.split(".").pop() || "").toLowerCase();
    const map = {
      png: "image/png",
      jpg: "image/jpeg",
      jpeg: "image/jpeg",
      gif: "image/gif",
      webp: "image/webp",
      bmp: "image/bmp",
      svg: "image/svg+xml"
    };
    return map[ext] || "image/png";
  }

  async function optimizeImageDataUrl(dataUrl, mimeType) {
    if (typeof document === "undefined" || typeof Image === "undefined") {
      return dataUrl;
    }
    // Не трогаем SVG и совсем маленькие изображения (< 180 KB)
    if (mimeType === "image/svg+xml" || (dataUrl.length < 240000 && mimeType !== "image/bmp")) {
      return dataUrl;
    }
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1280;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#ffffff";
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          const compressed = canvas.toDataURL("image/jpeg", 0.84);
          resolve(compressed.length < dataUrl.length ? compressed : dataUrl);
        } catch (_) {
          resolve(dataUrl);
        }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  function parseXml(xmlString) {
    const parser = new DOMParser();
    return parser.parseFromString(xmlString, "application/xml");
  }

  function getAttr(el, localName) {
    if (!el || !el.attributes) return null;
    for (let i = 0; i < el.attributes.length; i++) {
      const attr = el.attributes[i];
      if (attr.localName === localName || attr.name === localName || attr.name === `w:${localName}`) {
        return attr.value;
      }
    }
    return null;
  }

  function findChild(parent, localName) {
    if (!parent || !parent.childNodes) return null;
    for (let i = 0; i < parent.childNodes.length; i++) {
      const n = parent.childNodes[i];
      if (n.nodeType === 1 && n.localName === localName) return n;
    }
    return null;
  }

  function findDescendants(root, localName, out = []) {
    if (!root || !root.childNodes) return out;
    for (let i = 0; i < root.childNodes.length; i++) {
      const n = root.childNodes[i];
      if (n.nodeType === 1) {
        if (n.localName === localName) out.push(n);
        findDescendants(n, localName, out);
      }
    }
    return out;
  }

  function parseBoolProp(propEl) {
    if (!propEl) return null;
    const val = getAttr(propEl, "val");
    if (val === null || val === "") return true;
    const norm = val.toLowerCase();
    return norm !== "0" && norm !== "false" && norm !== "off" && norm !== "none";
  }

  function isBlackColor(colorVal) {
    if (!colorVal) return true;
    const c = colorVal.trim().toLowerCase().replace(/^#/, "");
    if (c === "auto" || c === "000000" || c === "000") return true;
    // Допускаем очень тёмные оттенки чёрного/серого из тем Word (например, 0d0d0d, 111111, 222222, 262626)
    if (/^[0-9a-f]{6}$/.test(c)) {
      const r = parseInt(c.slice(0, 2), 16);
      const g = parseInt(c.slice(2, 4), 16);
      const b = parseInt(c.slice(4, 6), 16);
      return r < 65 && g < 65 && b < 65;
    }
    return false;
  }

  function isAptosFont(fontName, defaultThemeFont) {
    const f = (fontName || defaultThemeFont || "").toLowerCase();
    return f.includes("aptos");
  }

  // ==================== ЧТЕНИЕ СТИЛЕЙ, ТЕМЫ, СПИСКОВ И СВЯЗЕЙ DOCX ====================

  async function extractThemeDefaultFont(archive) {
    const themeXml = await archive.getText("word/theme/theme1.xml");
    if (!themeXml) return "";
    const doc = parseXml(themeXml);
    const minorFonts = findDescendants(doc, "minorFont");
    if (minorFonts.length > 0) {
      const latin = findChild(minorFonts[0], "latin");
      const typeface = getAttr(latin, "typeface");
      if (typeface) return typeface;
    }
    return "";
  }

  async function extractStylesMap(archive) {
    const styles = new Map();
    let docDefaultFont = "";
    const stylesXml = await archive.getText("word/styles.xml");
    if (!stylesXml) return { styles, docDefaultFont };

    const doc = parseXml(stylesXml);
    const docDefaults = findDescendants(doc, "docDefaults")[0];
    if (docDefaults) {
      const rFonts = findDescendants(docDefaults, "rFonts")[0];
      if (rFonts) {
        docDefaultFont =
          getAttr(rFonts, "ascii") ||
          getAttr(rFonts, "hAnsi") ||
          getAttr(rFonts, "cs") ||
          "";
      }
    }

    const styleEls = findDescendants(doc, "style");
    for (const st of styleEls) {
      const styleId = getAttr(st, "styleId");
      if (!styleId) continue;
      const nameEl = findChild(st, "name");
      const styleName = getAttr(nameEl, "val") || "";
      const basedOnEl = findChild(st, "basedOn");
      const basedOn = getAttr(basedOnEl, "val") || null;

      const rPr = findChild(st, "rPr");
      const bProp = rPr ? parseBoolProp(findChild(rPr, "b")) : null;
      const rFonts = rPr ? findChild(rPr, "rFonts") : null;
      const font = rFonts
        ? getAttr(rFonts, "ascii") || getAttr(rFonts, "hAnsi") || ""
        : "";
      const colorEl = rPr ? findChild(rPr, "color") : null;
      const color = colorEl ? getAttr(colorEl, "val") : null;

      styles.set(styleId, {
        styleId,
        styleName,
        basedOn,
        isBold: bProp,
        font,
        color,
        isHeading: /heading|заголовок/i.test(styleName) || /^Heading\d/i.test(styleId)
      });
    }

    return { styles, docDefaultFont };
  }

  function resolveStyleInfo(styleId, stylesMap, visited = new Set()) {
    if (!styleId || !stylesMap.has(styleId) || visited.has(styleId)) {
      return { isBold: false, font: "", color: null, isHeading: false };
    }
    visited.add(styleId);
    const st = stylesMap.get(styleId);
    const parent = st.basedOn
      ? resolveStyleInfo(st.basedOn, stylesMap, visited)
      : { isBold: false, font: "", color: null, isHeading: false };

    return {
      isBold: st.isBold !== null ? st.isBold : parent.isBold,
      font: st.font || parent.font,
      color: st.color || parent.color,
      isHeading: st.isHeading || parent.isHeading
    };
  }

  async function extractNumberingMap(archive) {
    // Возвращает функцию getListPrefix(numId, ilvl), которая генерирует "1. " или "A) " для авто-списков Word
    const numXml = await archive.getText("word/numbering.xml");
    if (!numXml) return () => null;

    const doc = parseXml(numXml);
    const abstractNums = new Map();
    for (const abs of findDescendants(doc, "abstractNum")) {
      const absId = getAttr(abs, "abstractNumId");
      if (!absId) continue;
      const levels = new Map();
      for (const lvl of findDescendants(abs, "lvl")) {
        const ilvl = getAttr(lvl, "ilvl") || "0";
        const numFmt = getAttr(findChild(lvl, "numFmt"), "val") || "decimal";
        const startVal = parseInt(getAttr(findChild(lvl, "start"), "val") || "1", 10);
        levels.set(ilvl, { numFmt, start: isNaN(startVal) ? 1 : startVal });
      }
      abstractNums.set(absId, levels);
    }

    const numToAbs = new Map();
    for (const num of findDescendants(doc, "num")) {
      const numId = getAttr(num, "numId");
      const absId = getAttr(findChild(num, "abstractNumId"), "val");
      if (numId && absId) numToAbs.set(numId, absId);
    }

    const counters = new Map();

    return function nextListMarker(numId, ilvl = "0") {
      const absId = numToAbs.get(String(numId));
      if (!absId) return null;
      const levels = abstractNums.get(absId);
      if (!levels) return null;
      const lvlInfo = levels.get(String(ilvl)) || levels.get("0");
      if (!lvlInfo) return null;

      // Сбрасываем вложенные уровни при увеличении родительского
      const lvlNum = parseInt(ilvl, 10) || 0;
      for (const key of Array.from(counters.keys())) {
        const [kNum, kLvl] = key.split(":");
        if (kNum === String(numId) && parseInt(kLvl, 10) > lvlNum) {
          counters.delete(key);
        }
      }

      const key = `${numId}:${lvlNum}`;
      const current = counters.has(key) ? counters.get(key) + 1 : lvlInfo.start;
      counters.set(key, current);

      const fmt = lvlInfo.numFmt;
      if (fmt === "decimal" || fmt === "decimalZero") {
        return { kind: "number", index: current, prefix: `${current}. ` };
      }
      if (fmt === "upperLetter" || fmt === "lowerLetter") {
        const letter = String.fromCharCode(64 + ((current - 1) % 26) + 1);
        return { kind: "letter", index: current, letter, prefix: `${letter}) ` };
      }
      if (fmt === "russianUpper" || fmt === "russianLower") {
        const rus = "АБВГДЕЖЗИКЛМНОПРСТУФХЦЧШЩЭЮЯ";
        const letter = rus[(current - 1) % rus.length] || "А";
        return { kind: "letter", index: current, letter, prefix: `${letter}) ` };
      }
      if (fmt === "bullet") {
        return { kind: "bullet", index: current, prefix: "• " };
      }
      return null;
    };
  }

  async function extractMediaRels(archive) {
    const relsMap = new Map();
    const relsXml = await archive.getText("word/_rels/document.xml.rels");
    if (!relsXml) return relsMap;

    const doc = parseXml(relsXml);
    const rels = findDescendants(doc, "Relationship");
    const imageCache = new Map();

    for (const rel of rels) {
      const id = getAttr(rel, "Id");
      const target = getAttr(rel, "Target");
      const type = getAttr(rel, "Type") || "";
      if (!id || !target) continue;
      if (!type.includes("/image") && !/\.(png|jpe?g|gif|webp|bmp|svg)$/i.test(target)) {
        continue;
      }
      if (/^https?:\/\//i.test(target)) continue;

      let cleanPath = target.replace(/^\/+/, "");
      if (!cleanPath.startsWith("word/")) {
        cleanPath = "word/" + cleanPath.replace(/^\.\.\//, "");
      }

      if (!imageCache.has(cleanPath)) {
        const bytes = await archive.getBytes(cleanPath);
        if (bytes && bytes.length > 0) {
          const mime = guessMimeType(cleanPath);
          const rawUrl = `data:${mime};base64,${uint8ToBase64(bytes)}`;
          const optimized = await optimizeImageDataUrl(rawUrl, mime);
          imageCache.set(cleanPath, optimized);
        } else {
          imageCache.set(cleanPath, null);
        }
      }

      const dataUrl = imageCache.get(cleanPath);
      if (dataUrl) {
        relsMap.set(id, dataUrl);
      }
    }

    return relsMap;
  }

  // ==================== ИЗВЛЕЧЕНИЕ СТРОК ДОКУМЕНТА С МЕТАДАННЫМИ ====================

  async function extractDocumentLines(arrayBuffer) {
    const archive = await openDocxArchive(arrayBuffer);
    const docXml = await archive.getText("word/document.xml");
    if (!docXml) {
      throw new Error("Внутри файла .docx не найден word/document.xml.");
    }

    const themeFont = await extractThemeDefaultFont(archive);
    const { styles, docDefaultFont } = await extractStylesMap(archive);
    const defaultFont = docDefaultFont || themeFont || "Aptos";
    const nextListMarker = await extractNumberingMap(archive);
    const mediaRels = await extractMediaRels(archive);

    const doc = parseXml(docXml);
    const body = findDescendants(doc, "body")[0] || doc.documentElement;
    const paragraphs = findDescendants(body, "p");

    const lines = [];

    for (const p of paragraphs) {
      const pPr = findChild(p, "pPr");
      const pStyleId = pPr ? getAttr(findChild(pPr, "pStyle"), "val") : null;
      const pStyleInfo = resolveStyleInfo(pStyleId, styles);

      // Проверяем нумерованный список Word (<w:numPr>)
      let listMarker = null;
      const numPr = pPr ? findChild(pPr, "numPr") : null;
      if (numPr) {
        const numId = getAttr(findChild(numPr, "numId"), "val");
        const ilvl = getAttr(findChild(numPr, "ilvl"), "val") || "0";
        if (numId && numId !== "0") {
          listMarker = nextListMarker(numId, ilvl);
        }
      }

      // На уровне параграфа rPr может задавать базовый жирный стиль (но это редко определяет весь текст)
      let currentSegments = [];
      let currentImages = [];

      const flushSubLine = (isFirstInParagraph) => {
        const fullText = currentSegments.map((s) => s.text).join("").replace(/\u00A0/g, " ");
        const trimmed = fullText.trim();
        if (trimmed || currentImages.length > 0) {
          lines.push({
            text: trimmed,
            rawText: fullText,
            segments: currentSegments,
            images: currentImages,
            listMarker: isFirstInParagraph ? listMarker : null,
            isHeading: pStyleInfo.isHeading
          });
        }
        currentSegments = [];
        currentImages = [];
      };

      let subLineIndex = 0;

      const walkParagraphNode = (node) => {
        if (!node || !node.childNodes) return;
        for (let i = 0; i < node.childNodes.length; i++) {
          const child = node.childNodes[i];
          if (child.nodeType !== 1) continue;

          if (child.localName === "pPr") continue;

          if (child.localName === "r") {
            const rPr = findChild(child, "rPr");
            const rStyleId = rPr ? getAttr(findChild(rPr, "rStyle"), "val") : null;
            const rStyleInfo = resolveStyleInfo(rStyleId, styles);

            const bDirect = rPr ? parseBoolProp(findChild(rPr, "b")) : null;
            const bCs = rPr ? parseBoolProp(findChild(rPr, "bCs")) : null;
            const isBold =
              bDirect !== null
                ? bDirect
                : bCs !== null
                ? bCs
                : rStyleInfo.isBold || pStyleInfo.isBold;

            const rFonts = rPr ? findChild(rPr, "rFonts") : null;
            const runFont =
              (rFonts &&
                (getAttr(rFonts, "ascii") ||
                  getAttr(rFonts, "hAnsi") ||
                  getAttr(rFonts, "cs"))) ||
              rStyleInfo.font ||
              pStyleInfo.font ||
              defaultFont;

            const colorEl = rPr ? findChild(rPr, "color") : null;
            const runColor =
              (colorEl && getAttr(colorEl, "val")) ||
              rStyleInfo.color ||
              pStyleInfo.color ||
              "auto";

            // Обходим содержимое run: текст, табы, переносы строк, картинки
            for (let j = 0; j < child.childNodes.length; j++) {
              const rc = child.childNodes[j];
              if (rc.nodeType !== 1) continue;

              if (rc.localName === "t" || rc.localName === "delText") {
                if (rc.localName === "delText") continue;
                const txt = rc.textContent || "";
                if (txt) {
                  currentSegments.push({
                    text: txt,
                    isBold: Boolean(isBold),
                    font: runFont,
                    color: runColor,
                    isBlack: isBlackColor(runColor),
                    isAptos: isAptosFont(runFont, defaultFont)
                  });
                }
              } else if (rc.localName === "tab") {
                currentSegments.push({
                  text: " ",
                  isBold: Boolean(isBold),
                  font: runFont,
                  color: runColor,
                  isBlack: true,
                  isAptos: true
                });
              } else if (rc.localName === "br" || rc.localName === "cr") {
                flushSubLine(subLineIndex === 0);
                subLineIndex++;
              } else if (rc.localName === "drawing" || rc.localName === "pict" || rc.localName === "object") {
                const blips = findDescendants(rc, "blip");
                for (const blip of blips) {
                  const embedId = getAttr(blip, "embed") || getAttr(blip, "link");
                  if (embedId && mediaRels.has(embedId)) {
                    currentImages.push(mediaRels.get(embedId));
                  }
                }
                const imgDatas = findDescendants(rc, "imagedata");
                for (const idata of imgDatas) {
                  const rid = getAttr(idata, "id");
                  if (rid && mediaRels.has(rid)) {
                    currentImages.push(mediaRels.get(rid));
                  }
                }
              }
            }
          } else if (child.localName === "oMath" || child.localName === "oMathPara") {
            // Математические формулы Word
            const mTexts = findDescendants(child, "t");
            const formula = mTexts.map((t) => t.textContent || "").join("");
            if (formula) {
              currentSegments.push({
                text: formula,
                isBold: pStyleInfo.isBold,
                font: defaultFont,
                color: "auto",
                isBlack: true,
                isAptos: isAptosFont(defaultFont, defaultFont)
              });
            }
          } else {
            // Вложенные контейнеры: hyperlink, ins, smartTag, sdtContent и др.
            walkParagraphNode(child);
          }
        }
      };

      walkParagraphNode(p);
      flushSubLine(subLineIndex === 0);
    }

    return { lines, defaultFont };
  }

  // ==================== АНАЛИЗ ФОРМАТИРОВАНИЯ СТРОКИ ====================

  function computeLineStyleStats(segments, skipPrefixChars = 0) {
    let totalChars = 0;
    let boldChars = 0;
    let boldBlackChars = 0;
    let boldBlackAptosChars = 0;
    let seenRaw = 0;

    for (const seg of segments) {
      for (let i = 0; i < seg.text.length; i++) {
        const ch = seg.text[i];
        seenRaw++;
        if (seenRaw <= skipPrefixChars) continue;
        if (/\s/.test(ch)) continue;
        totalChars++;
        if (seg.isBold) {
          boldChars++;
          if (seg.isBlack) {
            boldBlackChars++;
            if (seg.isAptos) {
              boldBlackAptosChars++;
            }
          }
        }
      }
    }

    if (totalChars === 0) {
      return {
        totalChars: 0,
        boldRatio: 0,
        boldBlackRatio: 0,
        boldBlackAptosRatio: 0
      };
    }

    return {
      totalChars,
      boldRatio: boldChars / totalChars,
      boldBlackRatio: boldBlackChars / totalChars,
      boldBlackAptosRatio: boldBlackAptosChars / totalChars
    };
  }

  // Разрезает одну физическую строку, если несколько вариантов (например "A) Да   B) Нет   C) Иногда") записаны в одной строке
  function expandInlineOptionsIfPresent(lines) {
    const inlineRegex = /(?:^|\s{2,})([A-EАБВГДЕСa-eабвгдес])\s*[.)\]]\s+/g;
    const expanded = [];

    for (const line of lines) {
      const txt = line.rawText || line.text || "";
      const matches = [];
      let m;
      inlineRegex.lastIndex = 0;
      while ((m = inlineRegex.exec(txt)) !== null) {
        const letterOffset = m.index + m[0].indexOf(m[1]);
        matches.push({ offset: letterOffset, letter: m[1] });
      }

      if (matches.length <= 1) {
        expanded.push(line);
        continue;
      }

      // Нарезаем segments по символьным границам matches
      const sliceSegments = (startIdx, endIdx) => {
        const out = [];
        let cursor = 0;
        for (const seg of line.segments) {
          const segStart = cursor;
          const segEnd = cursor + seg.text.length;
          cursor = segEnd;
          if (segEnd <= startIdx || segStart >= endIdx) continue;
          const subStart = Math.max(0, startIdx - segStart);
          const subEnd = Math.min(seg.text.length, endIdx - segStart);
          out.push({ ...seg, text: seg.text.slice(subStart, subEnd) });
        }
        return out;
      };

      // Если перед первым вариантом A) на этой же строке был текст вопроса
      if (matches[0].offset > 0) {
        const qSegs = sliceSegments(0, matches[0].offset);
        const qText = qSegs.map((s) => s.text).join("").trim();
        if (qText) {
          expanded.push({
            text: qText,
            rawText: qText,
            segments: qSegs,
            images: line.images,
            listMarker: line.listMarker,
            isHeading: line.isHeading
          });
        }
      }

      for (let idx = 0; idx < matches.length; idx++) {
        const start = matches[idx].offset;
        const end = idx + 1 < matches.length ? matches[idx + 1].offset : txt.length;
        const oSegs = sliceSegments(start, end);
        const oText = oSegs.map((s) => s.text).join("").trim();
        if (oText) {
          expanded.push({
            text: oText,
            rawText: oText,
            segments: oSegs,
            images: idx === 0 && matches[0].offset === 0 ? line.images : [],
            listMarker: null,
            isHeading: false
          });
        }
      }
    }

    return expanded;
  }

  // ==================== ПАРСИНГ ЗАКРЫТЫХ ТЕСТОВ ====================

  const QUESTION_NUM_RE = /^\s*(?:Вопрос\s*|Тест\s*|Задание\s*|№\s*)?(\d{1,4})\s*[.)\-:]\s*(.*)$/i;
  const OPTION_PREFIX_RE = /^\s*([A-EАБВГДЕСa-eабвгдес])\s*[.)\]]\s*(.*)$/;

  function isFirstOptionLetter(ch) {
    const u = (ch || "").toUpperCase();
    return u === "A" || u === "А";
  }

  function detectCorrectOptionInMixed(options) {
    if (!options.length) return -1;

    // Считаем метрики форматирования текста каждого варианта БЕЗ префикса "A) "
    const scored = options.map((opt, idx) => {
      const bodyStats = computeLineStyleStats(opt._segments || [], opt._prefixLen || 0);
      const fullStats = computeLineStyleStats(opt._segments || [], 0);
      // Приоритет 1: Чёрный жирный шрифт Aptos в теле ответа
      // Приоритет 2: Чёрный жирный шрифт (если Aptos унаследован от темы)
      // Приоритет 3: Жирный шрифт (включая случай, когда жирным выделена только буква варианта)
      const score =
        bodyStats.boldBlackAptosRatio * 100 +
        bodyStats.boldBlackRatio * 40 +
        bodyStats.boldRatio * 15 +
        fullStats.boldBlackAptosRatio * 5 +
        fullStats.boldRatio * 2;

      return {
        idx,
        score,
        bodyBold: bodyStats.boldRatio,
        fullBold: fullStats.boldRatio
      };
    });

    scored.sort((a, b) => b.score - a.score);
    const best = scored[0];
    const second = scored[1] || { score: 0, bodyBold: 0 };

    // Должно быть явное выделение жирным у лидера по сравнению с остальными вариантами
    if (best.bodyBold >= 0.35 && best.score > second.score + 5) {
      return best.idx;
    }
    if (best.fullBold > 0.15 && second.fullBold === 0) {
      return best.idx;
    }
    if (best.score > 10 && best.score > second.score * 1.8) {
      return best.idx;
    }
    return -1;
  }

  async function parseClosedTestDocx(arrayBuffer, variantMode = "A") {
    const { lines: rawLines } = await extractDocumentLines(arrayBuffer);
    const lines = expandInlineOptionsIfPresent(rawLines);

    const questions = [];
    let currentQ = null;

    const finalizeCurrentQuestion = () => {
      if (!currentQ) return;
      if (currentQ.options.length >= 2) {
        let correctIndex = 0;
        if (variantMode === "A") {
          correctIndex = 0;
        } else {
          correctIndex = detectCorrectOptionInMixed(currentQ.options);
        }
        questions.push({
          id: `q_${questions.length + 1}`,
          number: questions.length + 1,
          text: currentQ.text.trim(),
          images: currentQ.images,
          options: currentQ.options.map((o) => o.text.trim()),
          correctIndex
        });
      }
      currentQ = null;
    };

    for (const line of lines) {
      const txt = line.text;

      // 1. Проверяем, не вариант ли это ответа (A), B), C), D), E) или авто-список буквами)
      const optMatch = txt.match(OPTION_PREFIX_RE);
      const isAutoLetter = !optMatch && line.listMarker && line.listMarker.kind === "letter";

      if ((optMatch || isAutoLetter) && currentQ) {
        const letter = optMatch ? optMatch[1] : line.listMarker.letter;
        const optBody = optMatch ? optMatch[2] : txt;
        const rawMatchPrefix = line.rawText.match(/^\s*[A-EАБВГДЕСa-eабвгдес]\s*[.)\]]\s*/);
        const prefixLen = rawMatchPrefix ? rawMatchPrefix[0].length : 0;

        // Если у текущего вопроса уже набралось >= 4 вариантов и снова встретилась буква A),
        // а следующий вопрос был без номера — закрываем предыдущий вопрос
        if (currentQ.options.length >= 4 && isFirstOptionLetter(letter)) {
          finalizeCurrentQuestion();
        } else {
          currentQ.options.push({
            text: optBody || letter,
            _segments: line.segments,
            _prefixLen: prefixLen
          });
          if (line.images.length > 0) {
            currentQ.images.push(...line.images);
          }
          continue;
        }
      }

      // 2. Проверяем начало нового вопроса с номером ("1. ...", "2) ..." или авто-нумерация Word)
      const qMatch = txt.match(QUESTION_NUM_RE);
      const isAutoNumber = !qMatch && line.listMarker && line.listMarker.kind === "number";

      if (qMatch || isAutoNumber) {
        finalizeCurrentQuestion();
        const qBody = qMatch ? qMatch[2] : txt;
        currentQ = {
          text: qBody || "",
          images: [...line.images],
          options: []
        };
        continue;
      }

      // 3. Обычная строка (продолжение текста вопроса, картинка к вопросу, либо вопрос без номера)
      if (!currentQ) {
        if (txt || line.images.length > 0) {
          currentQ = {
            text: txt,
            images: [...line.images],
            options: []
          };
        }
      } else if (currentQ.options.length === 0) {
        // Ещё не начались варианты ответов — дополняем формулировку вопроса и картинки
        if (txt) {
          currentQ.text = currentQ.text ? `${currentQ.text}\n${txt}` : txt;
        }
        if (line.images.length > 0) {
          currentQ.images.push(...line.images);
        }
      } else if (currentQ.options.length >= 5 && txt) {
        // Уже есть 5 вариантов ответа, а дальше идёт текст нового ненумерованного вопроса
        finalizeCurrentQuestion();
        currentQ = {
          text: txt,
          images: [...line.images],
          options: []
        };
      } else {
        // Продолжение последнего варианта ответа на следующей строке
        const lastOpt = currentQ.options[currentQ.options.length - 1];
        if (txt) {
          lastOpt.text = `${lastOpt.text} ${txt}`.trim();
          lastOpt._segments = [...lastOpt._segments, ...line.segments];
        }
        if (line.images.length > 0) {
          currentQ.images.push(...line.images);
        }
      }
    }

    finalizeCurrentQuestion();

    const unresolvedCount = questions.filter((q) => q.correctIndex < 0).length;
    return {
      questions,
      unresolvedCount
    };
  }

  // ==================== ПАРСИНГ ОТКРЫТЫХ ТЕСТОВ (БИЛЕТЫ И ВОПРОСЫ) ====================

  const TICKET_HEADER_RE = /^\s*(?:Экзаменационный\s+)?(?:Билет|Bilet)\s*(?:№|#|-|:)?\s*(\d{1,4})\s*[.:)]?\s*$/i;
  const ANSWER_PREFIX_RE = /^\s*(?:Ответ|Эталонный\s+ответ|Решение|Пояснение)\s*[:.\-]\s*(.*)$/i;
  const EXPLICIT_QUESTION_WORD_RE = /^\s*(?:Вопрос|Задание)\s*(?:№|#)?\s*(\d{1,4})\s*[.):\-]\s*(.*)$/i;

  async function parseOpenTestDocx(arrayBuffer, options = {}) {
    const questionsPerTicket = Number(options.questionsPerTicket) || 5;
    const { lines } = await extractDocumentLines(arrayBuffer);

    // Предварительный анализ документа: есть ли жирные заголовки вопросов и нумерация
    let boldNumberedCount = 0;
    let anyNumberedCount = 0;
    let boldLinesCount = 0;
    let nonBoldTextLinesCount = 0;

    for (const line of lines) {
      if (!line.text || TICKET_HEADER_RE.test(line.text)) continue;
      const stats = computeLineStyleStats(line.segments, 0);
      const isBoldLine = line.isHeading || stats.boldRatio >= 0.6;
      const isNum = QUESTION_NUM_RE.test(line.text) || (line.listMarker && line.listMarker.kind === "number");

      if (isBoldLine) boldLinesCount++;
      else nonBoldTextLinesCount++;

      if (isNum) {
        anyNumberedCount++;
        if (isBoldLine) boldNumberedCount++;
      }
    }

    // Выбираем оптимальную эвристику разделения вопросов и эталонных ответов:
    // 1) "bold_numbered": вопросы пронумерованы И выделены жирным (защищает от списков 1), 2) внутри ответов!)
    // 2) "bold": вопросы выделены жирным (даже без номеров), ответы обычным шрифтом
    // 3) "numbered": жирности нет вообще — делим по нумерации 1., 2., 3...
    let strategy = options.splitStrategy || "auto";
    if (strategy === "auto") {
      if (boldNumberedCount >= 3 && nonBoldTextLinesCount >= boldNumberedCount) {
        strategy = "bold_numbered";
      } else if (boldLinesCount >= 3 && nonBoldTextLinesCount >= boldLinesCount) {
        strategy = "bold";
      } else {
        strategy = "numbered";
      }
    }

    const items = [];
    let currentItem = null;
    let answerStarted = false;
    let detectedExplicitTicketNumber = null;

    const pushCurrent = () => {
      if (!currentItem) return;
      const qText = currentItem.question.trim();
      if (qText || currentItem.images.length > 0) {
        items.push({
          id: `oq_${items.length + 1}`,
          number: items.length + 1,
          ticketHint: currentItem.ticketHint,
          question: qText || `Вопрос ${items.length + 1} (см. изображение)`,
          referenceAnswer: currentItem.answerLines.join("\n\n").trim(),
          images: currentItem.images
        });
      }
      currentItem = null;
      answerStarted = false;
    };

    for (const line of lines) {
      const txt = line.text;

      // Проверяем заголовок "Билет № 1"
      const ticketMatch = txt.match(TICKET_HEADER_RE);
      if (ticketMatch) {
        pushCurrent();
        detectedExplicitTicketNumber = parseInt(ticketMatch[1], 10);
        continue;
      }

      // Явный префикс "Ответ: ..." всегда относится к ответу текущего вопроса
      const ansPrefix = txt.match(ANSWER_PREFIX_RE);
      if (ansPrefix && currentItem) {
        answerStarted = true;
        if (ansPrefix[1].trim()) {
          currentItem.answerLines.push(ansPrefix[1].trim());
        }
        if (line.images.length > 0) {
          currentItem.images.push(...line.images);
        }
        continue;
      }

      const stats = computeLineStyleStats(line.segments, 0);
      const isBoldLine = line.isHeading || stats.boldRatio >= 0.6;
      const explicitQ = txt.match(EXPLICIT_QUESTION_WORD_RE);
      const qNumMatch = txt.match(QUESTION_NUM_RE);
      const isAutoNum = !qNumMatch && line.listMarker && line.listMarker.kind === "number";
      const hasNumber = Boolean(explicitQ || qNumMatch || isAutoNum);

      let isNewQuestion = false;
      if (txt) {
        if (explicitQ) {
          isNewQuestion = true;
        } else if (strategy === "bold_numbered") {
          isNewQuestion = isBoldLine && hasNumber;
        } else if (strategy === "bold") {
          // Если вопрос в 2 жирные строки подряд до начала ответа — склеим, иначе новый вопрос
          isNewQuestion = isBoldLine && (!currentItem || answerStarted || hasNumber);
        } else if (strategy === "numbered") {
          isNewQuestion = hasNumber;
        }
      }

      if (isNewQuestion) {
        pushCurrent();
        let cleanQ = txt;
        if (explicitQ) {
          cleanQ = explicitQ[2];
        } else if (qNumMatch) {
          cleanQ = qNumMatch[2];
        }
        currentItem = {
          question: cleanQ || txt,
          answerLines: [],
          images: [...line.images],
          ticketHint: detectedExplicitTicketNumber
        };
        answerStarted = false;
        continue;
      }

      // Если ещё не создан первый вопрос, но есть содержательная строка
      if (!currentItem) {
        if (txt || line.images.length > 0) {
          currentItem = {
            question: txt,
            answerLines: [],
            images: [...line.images],
            ticketHint: detectedExplicitTicketNumber
          };
          answerStarted = false;
        }
        continue;
      }

      // Если строка с картинкой без текста или жирная строка до начала ответа
      if (!txt && line.images.length > 0) {
        currentItem.images.push(...line.images);
        continue;
      }

      if (!answerStarted && isBoldLine && strategy === "bold" && !hasNumber) {
        currentItem.question = `${currentItem.question}\n${txt}`.trim();
        if (line.images.length > 0) currentItem.images.push(...line.images);
      } else {
        answerStarted = true;
        if (txt) currentItem.answerLines.push(txt);
        if (line.images.length > 0) currentItem.images.push(...line.images);
      }
    }

    pushCurrent();

    // Назначаем номера билетов (либо по явным заголовкам "Билет №X", либо подряд по questionsPerTicket штук)
    const hasAllExplicitTickets =
      items.length > 0 && items.every((it) => Number.isInteger(it.ticketHint) && it.ticketHint > 0);

    items.forEach((it, idx) => {
      it.ticketNumber = hasAllExplicitTickets
        ? it.ticketHint
        : Math.floor(idx / questionsPerTicket) + 1;
      delete it.ticketHint;
    });

    return {
      questions: items,
      detectedStrategy: strategy,
      ticketCount: items.length > 0 ? Math.max(...items.map((i) => i.ticketNumber)) : 0
    };
  }

  global.DocxExamParser = {
    parseClosedTestDocx,
    parseOpenTestDocx
  };
})(window);
