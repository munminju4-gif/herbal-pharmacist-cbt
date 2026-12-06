(function (global) {
  /**
   * RFC-4180 호환 CSV 텍스트 파서 (큰따옴표, 쉼표, 줄바꿈 포함 셀 지원)
   */
  function parseCsvText(text) {
    const cleanText = text.replace(/^\uFEFF/, "");
    const rows = [];
    let row = [];
    let field = "";
    let inQuotes = false;

    for (let i = 0; i < cleanText.length; i++) {
      const ch = cleanText[i];
      const next = cleanText[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          row.push(field.trim());
          field = "";
        } else if (ch === "\r" && next === "\n") {
          row.push(field.trim());
          rows.push(row);
          row = [];
          field = "";
          i++;
        } else if (ch === "\n" || ch === "\r") {
          row.push(field.trim());
          rows.push(row);
          row = [];
          field = "";
        } else {
          field += ch;
        }
      }
    }

    if (field.length > 0 || row.length > 0) {
      row.push(field.trim());
      rows.push(row);
    }

    return rows.filter((r) => r.some((cell) => cell !== ""));
  }

  /**
   * 정답 문자열을 1~5 정수로 정규화 ("1", "①", "1번", "3)" 등 지원)
   */
  function normalizeAnswer(raw) {
    if (!raw) return null;
    const str = String(raw).trim();
    const circled = { "①": 1, "②": 2, "③": 3, "④": 4, "⑤": 5 };
    if (circled[str]) return circled[str];

    const match = str.match(/[1-5]/);
    if (match) return Number(match[0]);
    return null;
  }

  /**
   * 단일 셀("문제\n① ...\n② ...")에서 문제 본문과 5지선다 보기를 자동 분리
   */
  function splitCombinedQuestion(rawText) {
    const text = String(rawText || "").trim();
    const marks = ["①", "②", "③", "④", "⑤"];
    const positions = [];
    let searchFrom = 0;

    for (const m of marks) {
      const idx = text.indexOf(m, searchFrom);
      if (idx === -1) return null;
      positions.push(idx);
      searchFrom = idx + 1;
    }

    let stem = text.slice(0, positions[0]).trim();
    let session = null;
    const sessionMatch = stem.match(/^\[([12])교시\]\s*\d+\.\s*/);
    if (sessionMatch) {
      session = Number(sessionMatch[1]);
      stem = stem.slice(sessionMatch[0].length).trim();
    }

    const choices = [];
    for (let i = 0; i < 5; i++) {
      const start = positions[i] + 1;
      const end = i < 4 ? positions[i + 1] : text.length;
      let choice = text.slice(start, end).trim();
      choice = choice.replace(/\n*(뒷면 계속|보건[∙·\s]*의약\s*관계\s*법규)\s*$/, "").trim();
      if (!choice) {
        choice = `(보기 ${i + 1} — 원문 그림/표 참조)`;
      }
      choices.push(choice);
    }

    return { stem, choices, session };
  }

  /**
   * 250문항 한약사 국가시험 구조인 경우 문항 번호로 교시·과목 자동 추론
   */
  function inferNationalExamMeta(num, totalCount) {
    if (totalCount !== 250) return { session: null, subject: "일반" };
    if (num <= 15) return { session: 1, subject: "분석학" };
    if (num <= 25) return { session: 1, subject: "약용식물학" };
    if (num <= 35) return { session: 1, subject: "생약학" };
    if (num <= 50) return { session: 1, subject: "천연물화학" };
    if (num <= 80) return { session: 1, subject: "본초학" };
    if (num <= 90) return { session: 1, subject: "생화학" };
    if (num <= 100) return { session: 1, subject: "한방생리학" };
    if (num <= 110) return { session: 1, subject: "생약품질·감정학" };
    if (num <= 130) return { session: 1, subject: "보건의약관계법규" };
    if (num <= 140) return { session: 1, subject: "대한민국약전" };
    if (num <= 150) return { session: 2, subject: "예방약학·독성학" };
    if (num <= 165) return { session: 2, subject: "한약포제학" };
    if (num <= 190) return { session: 2, subject: "방제학" };
    if (num <= 205) return { session: 2, subject: "한방약리학" };
    if (num <= 225) return { session: 2, subject: "한약제제학" };
    if (num <= 235) return { session: 2, subject: "한약저장·유통학" };
    return { session: 2, subject: "약물학" };
  }

  /**
   * 헤더 매핑 탐색
   */
  function detectColumns(headerRow) {
    const norm = headerRow.map((h) => h.replace(/\s+/g, "").toLowerCase());
    const findIdx = (candidates) =>
      norm.findIndex((h) => candidates.some((c) => h === c || h.includes(c)));

    const map = {
      subject: findIdx(["과목", "영역", "subject", "category"]),
      question: findIdx(["문제", "문항", "질문", "question", "stem", "front"]),
      c1: findIdx(["보기1", "선지1", "선택지1", "choice1", "option1", "1번", "①"]),
      c2: findIdx(["보기2", "선지2", "선택지2", "choice2", "option2", "2번", "②"]),
      c3: findIdx(["보기3", "선지3", "선택지3", "choice3", "option3", "3번", "③"]),
      c4: findIdx(["보기4", "선지4", "선택지4", "choice4", "option4", "4번", "④"]),
      c5: findIdx(["보기5", "선지5", "선택지5", "choice5", "option5", "5번", "⑤"]),
      answer: findIdx(["정답", "답", "answer", "correct", "back"]),
      explanation: findIdx(["해설", "풀이", "설명", "explanation", "note"])
    };

    const isMultiColHeader =
      map.question !== -1 &&
      map.c1 !== -1 &&
      map.c2 !== -1 &&
      map.answer !== -1;

    const isCombinedHeader =
      !isMultiColHeader &&
      map.question !== -1 &&
      map.answer !== -1;

    return { isMultiColHeader, isCombinedHeader, map };
  }

  /**
   * CSV 텍스트를 시험 문항 배열로 변환
   * - 형식 A: 문제, 정답 (문제 셀 안에 ①~⑤ 포함)
   * - 형식 B: 과목, 문제, 보기1, 보기2, 보기3, 보기4, 보기5, 정답, 해설
   */
  function convertCsvToQuestions(text) {
    const rows = parseCsvText(text);
    if (rows.length === 0) {
      return { questions: [], errors: ["CSV 파일에 데이터가 없습니다."] };
    }

    const { isMultiColHeader, isCombinedHeader, map } = detectColumns(rows[0]);

    // 1) 2열(보기 포함형: 문제, 정답) 감지
    const firstRowLooksCombined =
      !isMultiColHeader &&
      (isCombinedHeader || (rows[0].length <= 4 && splitCombinedQuestion(rows[0][0]) !== null));

    if (firstRowLooksCombined) {
      const hasHeader = isCombinedHeader;
      const dataRows = hasHeader ? rows.slice(1) : rows;
      const qIdx = hasHeader ? map.question : 0;
      const aIdx = hasHeader ? map.answer : 1;
      const sIdx = hasHeader ? map.subject : -1;
      const eIdx = hasHeader ? map.explanation : -1;

      const questions = [];
      const errors = [];

      dataRows.forEach((r, index) => {
        const rowNum = hasHeader ? index + 2 : index + 1;
        const rawQ = qIdx >= 0 && qIdx < r.length ? r[qIdx] : "";
        const rawA = aIdx >= 0 && aIdx < r.length ? r[aIdx] : "";
        const parsed = splitCombinedQuestion(rawQ);
        const answer = normalizeAnswer(rawA);

        if (!parsed || !parsed.stem) {
          errors.push(`${rowNum}행: ①~⑤ 보기를 인식할 수 없어 제외되었습니다.`);
          return;
        }
        if (!answer || answer < 1 || answer > 5) {
          errors.push(`${rowNum}행: 정답은 1~5 사이의 숫자여야 합니다. (입력값: "${rawA}")`);
          return;
        }

        const inferred = inferNationalExamMeta(questions.length + 1, dataRows.length);
        const subject =
          (sIdx >= 0 && r[sIdx] ? r[sIdx].trim() : "") || inferred.subject;
        const explanation = eIdx >= 0 && r[eIdx] ? r[eIdx].trim() : "";

        questions.push({
          id: questions.length + 1,
          session: parsed.session || inferred.session,
          subject,
          question: parsed.stem,
          choices: parsed.choices,
          answer,
          explanation
        });
      });

      return { questions, errors };
    }

    // 2) 다열(분리형: 과목, 문제, 보기1~5, 정답, 해설) 처리
    let dataRows = rows;
    let col = map;

    if (isMultiColHeader) {
      dataRows = rows.slice(1);
    } else {
      const colCount = rows[0].length;
      if (colCount >= 8) {
        const isIdx6Ans = normalizeAnswer(rows[0][6]) !== null && normalizeAnswer(rows[0][7]) === null;
        if (isIdx6Ans) {
          col = { subject: -1, question: 0, c1: 1, c2: 2, c3: 3, c4: 4, c5: 5, answer: 6, explanation: 7 };
        } else {
          col = { subject: 0, question: 1, c1: 2, c2: 3, c3: 4, c4: 5, c5: 6, answer: 7, explanation: 8 };
        }
      } else if (colCount === 7) {
        col = { subject: -1, question: 0, c1: 1, c2: 2, c3: 3, c4: 4, c5: 5, answer: 6, explanation: -1 };
      } else {
        return {
          questions: [],
          errors: [
            "CSV 열 구성을 인식할 수 없습니다. '문제, 정답'(①~⑤ 포함) 또는 '과목, 문제, 보기1~5, 정답' 형식을 사용해 주세요."
          ]
        };
      }
    }

    const questions = [];
    const errors = [];

    dataRows.forEach((r, index) => {
      const rowNum = isMultiColHeader ? index + 2 : index + 1;
      const get = (idx) => (idx >= 0 && idx < r.length ? r[idx].trim() : "");

      const question = get(col.question);
      const choices = [
        get(col.c1),
        get(col.c2),
        get(col.c3),
        get(col.c4),
        get(col.c5)
      ];
      const answer = normalizeAnswer(get(col.answer));
      const subject = get(col.subject) || "일반";
      const explanation = get(col.explanation) || "";

      if (!question) {
        errors.push(`${rowNum}행: 문제 내용이 비어 있어 제외되었습니다.`);
        return;
      }
      if (choices.some((c) => !c)) {
        errors.push(`${rowNum}행: 5지선다 보기(보기1~보기5)가 모두 입력되지 않아 제외되었습니다.`);
        return;
      }
      if (!answer || answer < 1 || answer > 5) {
        errors.push(`${rowNum}행: 정답은 1~5 사이의 숫자여야 합니다. (입력값: "${get(col.answer)}")`);
        return;
      }

      questions.push({
        id: questions.length + 1,
        subject,
        question,
        choices,
        answer,
        explanation
      });
    });

    return { questions, errors };
  }

  /**
   * File 객체를 UTF-8 우선으로 읽고, 한글 깨짐이 감지되면 EUC-KR로 재디코딩
   */
  function readCsvFile(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("파일을 읽는 중 오류가 발생했습니다."));
      reader.onload = () => {
        const buffer = reader.result;
        try {
          const utf8Text = new TextDecoder("utf-8", { fatal: true }).decode(buffer);
          resolve(utf8Text);
        } catch {
          try {
            const euckrText = new TextDecoder("euc-kr").decode(buffer);
            resolve(euckrText);
          } catch {
            const fallback = new TextDecoder("utf-8").decode(buffer);
            resolve(fallback);
          }
        }
      };
      reader.readAsArrayBuffer(file);
    });
  }

  /**
   * 샘플 CSV 다운로드 (엑셀 한글 호환을 위해 UTF-8 BOM 포함)
   */
  function downloadSampleCsv() {
    const sampleRows = [
      ["과목", "문제", "보기1", "보기2", "보기3", "보기4", "보기5", "정답", "해설"],
      [
        "본초학",
        "풍한표허증(風寒表虛證)에 사용하여 발한해기(發汗解肌)하고 영위(營衛)를 조화시키는 약재는?",
        "계지(桂枝)",
        "마황(麻黃)",
        "세신(細辛)",
        "강활(羌活)",
        "백지(白芷)",
        "1",
        "계지는 발한해기, 온통경맥, 조양화기 효능이 있으며 풍한표허증(유한·오풍)에 대표적으로 사용합니다."
      ],
      [
        "방제학",
        "육미지황환(六味地黃丸)의 구성 약재 중 삼보(三補)에 해당하는 약재 조합은?",
        "숙지황 · 산수유 · 산약",
        "택사 · 복령 · 목단피",
        "인삼 · 백출 · 감초",
        "당귀 · 천궁 · 작약",
        "시호 · 황금 · 반하",
        "1",
        "육미지황환은 삼보(숙지황·산수유·산약)와 삼사(택사·복령·목단피)로 구성되어 보익간신(補益肝腎)합니다."
      ],
      [
        "보건의약관계법규",
        "약사법상 한약사의 면허를 발급하는 주체는 누구인가?",
        "보건복지부장관",
        "식품의약품안전처장",
        "국무총리",
        "시·도지사",
        "보건소장",
        "1",
        "약사법 제4조에 따라 한약사 면허는 보건복지부장관이 부여합니다."
      ]
    ];

    const csvString =
      "\uFEFF" +
      sampleRows
        .map((row) =>
          row
            .map((cell) => {
              const s = String(cell);
              return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
            })
            .join(",")
        )
        .join("\r\n");

    const blob = new Blob([csvString], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "한약사_CBT_샘플양식.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /**
   * 채점 상세 문항 배열을 Anki 바로 가져오기용 2열(Front, Back) UTF-8 BOM CSV로 내보내기
   * - Front: 과목, 정오여부, 내 선택, 체크여부, 문제 본문, ①~⑤ 보기 전체
   * - Back: 정답 보기만
   */
  function exportQuestionsToCsv(items, filename) {
    const circled = ["", "①", "②", "③", "④", "⑤"];
    const header = ["Front", "Back"];

    const rows = [
      header,
      ...items.map((item) => {
        const isDetail = Boolean(item && item.question && typeof item.question === "object");
        const q = isDetail ? item.question : item;
        const userAnswer = isDetail ? item.userAnswer : null;
        const isCorrect = isDetail ? item.isCorrect : null;
        const isFlagged = isDetail ? item.isFlagged : false;

        const isShort = q.type === "short" || !q.choices || q.choices.length === 0;
        const metaParts = [`[${q.subject || "일반"}]`];
        if (isCorrect !== null) {
          if (isCorrect) {
            metaParts.push("정답");
          } else if (userAnswer === null || userAnswer === undefined || userAnswer === "") {
            metaParts.push("미응답");
          } else if (isShort) {
            metaParts.push(`오답 (내 답안: ${userAnswer})`);
          } else {
            metaParts.push(`오답 (내 선택: ${circled[userAnswer] || userAnswer})`);
          }
        }
        if (isFlagged) {
          metaParts.push("⚑ 체크");
        }

        if (isShort) {
          const front = `${metaParts.join(" · ")}\n\n${q.question || ""}`;
          const back = String(q.answerText || "").trim();
          return [front, back];
        }

        const choicesText = (q.choices || [])
          .map((c, idx) => `${circled[idx + 1] || idx + 1} ${c || ""}`)
          .join("\n");

        const front = `${metaParts.join(" · ")}\n\n${q.question || ""}\n\n${choicesText}`;

        const validAnswers =
          Array.isArray(q.answers) && q.answers.length > 0
            ? q.answers
            : q.answer
            ? [Number(q.answer)]
            : [];
        const back = validAnswers
          .map((ansIdx) => {
            const ansChoice = (q.choices && q.choices[ansIdx - 1]) || "";
            return `${circled[ansIdx] || ansIdx} ${ansChoice}`.trim();
          })
          .join("\n");

        return [front, back];
      })
    ];

    const csvString =
      "\uFEFF" +
      rows
        .map((row) =>
          row
            .map((cell) => {
              const s = String(cell);
              return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
            })
            .join(",")
        )
        .join("\r\n");

    const blob = new Blob([csvString], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "한약사_CBT_Anki.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  global.CsvParser = {
    parseCsvText,
    convertCsvToQuestions,
    readCsvFile,
    downloadSampleCsv,
    exportQuestionsToCsv
  };
})(window);
