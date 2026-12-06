(function () {
  const STORAGE_KEYS = {
    CUSTOM_EXAMS: "herbal_cbt_custom_exams_v1",
    HISTORY: "herbal_cbt_history_v1"
  };

  const CIRCLED = ["", "①", "②", "③", "④", "⑤"];

  const state = {
    view: "home", // 'home' | 'exam' | 'result'
    examFilter: "all",
    reviewFilter: "all",
    customExams: [],
    history: [],
    // 현재 응시 중인 시험 상태
    session: null,
    timerId: null,
    // 마지막 채점 결과
    lastResult: null,
    // CSV 모달 임시 파싱 데이터
    pendingCsvQuestions: []
  };

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  function loadStorage() {
    try {
      state.customExams = JSON.parse(localStorage.getItem(STORAGE_KEYS.CUSTOM_EXAMS) || "[]");
    } catch {
      state.customExams = [];
    }
    try {
      state.history = JSON.parse(localStorage.getItem(STORAGE_KEYS.HISTORY) || "[]");
    } catch {
      state.history = [];
    }
  }

  function saveCustomExams() {
    localStorage.setItem(STORAGE_KEYS.CUSTOM_EXAMS, JSON.stringify(state.customExams));
  }

  function saveHistory() {
    let list = state.history.slice(0, 30);
    while (list.length > 0) {
      try {
        localStorage.setItem(STORAGE_KEYS.HISTORY, JSON.stringify(list));
        state.history = list;
        break;
      } catch {
        list = list.slice(0, list.length - 1);
      }
    }
    if (list.length === 0) {
      try {
        localStorage.setItem(STORAGE_KEYS.HISTORY, "[]");
      } catch {
        // ignore
      }
    }
    updateHistoryBadge();
  }

  function getAllExams() {
    return [
      ...state.customExams,
      ...(window.BUILTIN_EXAMS || []),
      ...(window.MOONYAKSA_EXAMS || [])
    ];
  }

  function showToast(message) {
    const el = $("toast");
    el.textContent = message;
    el.classList.remove("hidden");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => {
      el.classList.add("hidden");
    }, 2400);
  }

  function formatTime(totalSeconds) {
    const sec = Math.max(0, Math.floor(totalSeconds));
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function switchView(viewName) {
    state.view = viewName;
    ["home", "exam", "result"].forEach((v) => {
      $(`view-${v}`).classList.toggle("active", v === viewName);
    });
    // CBT 시험 중에는 상단 공통 헤더 숨김
    $("main-header").classList.toggle("hidden", viewName === "exam");
    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function openModal(id) {
    $(id).classList.remove("hidden");
  }

  function closeModal(id) {
    $(id).classList.add("hidden");
  }

  function isAnyModalOpen() {
    return ["modal-csv", "modal-submit", "modal-history"].some(
      (id) => !$(id).classList.contains("hidden")
    );
  }

  // ==================== HOME VIEW ====================
  function updateHistoryBadge() {
    $("history-count-badge").textContent = String(state.history.length);
  }

  function renderExamList() {
    const container = $("exam-list");
    const all = getAllExams();
    const filtered = all.filter((exam) => {
      if (state.examFilter === "builtin") return exam.category === "builtin";
      if (state.examFilter === "moonyaksa") return exam.category === "moonyaksa";
      if (state.examFilter === "custom") return exam.category === "custom";
      return true;
    });

    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <p><strong>표시할 모의고사가 없습니다.</strong></p>
          <p>우측 상단의 <strong>CSV로 모의고사 제작</strong> 버튼을 눌러 나만의 모의고사를 만들어 보세요.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = filtered
      .map((exam) => {
        const subjects = [...new Set(exam.questions.map((q) => q.subject))];
        const visibleSubjects = subjects.slice(0, 4);
        const extraSubjectCount = Math.max(0, subjects.length - visibleSubjects.length);
        const isCustom = exam.category === "custom";
        const isMoonyaksa = exam.category === "moonyaksa";
        const badgeClass = isCustom ? "custom" : isMoonyaksa ? "moonyaksa" : "";
        const badgeLabel = isCustom
          ? "CSV 제작 모의고사"
          : isMoonyaksa
          ? "문약사 모의고사"
          : "기출 모의고사";
        const hasTwoSessions =
          exam.questions.some((q) => q.session === 1) &&
          exam.questions.some((q) => q.session === 2);
        const s1Count = hasTwoSessions
          ? exam.questions.filter((q) => q.session === 1).length
          : 0;
        const s2Count = hasTwoSessions
          ? exam.questions.filter((q) => q.session === 2).length
          : 0;

        return `
          <article class="exam-card" data-exam-id="${escapeHtml(exam.id)}">
            <div>
              <div class="exam-card-top">
                <span class="exam-badge ${badgeClass}">
                  ${badgeLabel}
                </span>
                <span class="meta-chip">${exam.questions.length}문항 · ${exam.timeLimitMinutes}분</span>
              </div>
              <h3>${escapeHtml(exam.title)}</h3>
              <p class="exam-card-desc">${escapeHtml(exam.description || "5지선다형 CBT 모의고사")}</p>
              <div class="exam-meta-list">
                ${visibleSubjects.map((s) => `<span class="meta-chip">${escapeHtml(s)}</span>`).join("")}
                ${extraSubjectCount > 0 ? `<span class="meta-chip">외 ${extraSubjectCount}과목</span>` : ""}
              </div>
            </div>
            <div class="exam-card-footer ${hasTwoSessions ? "exam-card-footer-col" : ""}">
              ${
                hasTwoSessions
                  ? `
                    <div class="session-btn-row">
                      <button class="btn btn-secondary btn-sm btn-start-exam" data-id="${escapeHtml(exam.id)}" data-session="1" type="button">
                        1교시 (${s1Count})
                      </button>
                      <button class="btn btn-secondary btn-sm btn-start-exam" data-id="${escapeHtml(exam.id)}" data-session="2" type="button">
                        2교시 (${s2Count})
                      </button>
                    </div>
                  `
                  : ""
              }
              <div class="exam-card-main-row">
                <button class="btn btn-primary btn-full btn-start-exam" data-id="${escapeHtml(exam.id)}" type="button">
                  ${hasTwoSessions ? `전체 응시 (${exam.questions.length}문항)` : "CBT 시험 응시하기"}
                </button>
                ${
                  isCustom
                    ? `<button class="btn btn-ghost btn-delete-exam" data-delete-id="${escapeHtml(exam.id)}" type="button" title="모의고사 삭제">삭제</button>`
                    : ""
                }
              </div>
            </div>
          </article>
        `;
      })
      .join("");
  }

  // ==================== CBT EXAM VIEW ====================
  function startExam(exam) {
    stopTimer();
    state.session = {
      exam,
      currentIndex: 0,
      answers: {}, // { [questionId]: 1..5 }
      flags: new Set(),
      eliminated: {}, // { [questionId]: Set<number> }
      totalSeconds: (exam.timeLimitMinutes || 20) * 60,
      remainingSeconds: (exam.timeLimitMinutes || 20) * 60,
      startedAt: Date.now()
    };

    $("cbt-exam-title").textContent = exam.title;
    switchView("exam");
    renderCurrentQuestion();
    renderOmr();
    updateExamCounters();
    startTimer();
  }

  function startTimer() {
    stopTimer();
    updateTimerDisplay();
    state.timerId = setInterval(() => {
      if (!state.session) return;
      state.session.remainingSeconds -= 1;
      updateTimerDisplay();
      if (state.session.remainingSeconds <= 0) {
        stopTimer();
        showToast("시험 시간이 종료되어 자동으로 채점합니다.");
        gradeAndShowResult();
      }
    }, 1000);
  }

  function stopTimer() {
    if (state.timerId) {
      clearInterval(state.timerId);
      state.timerId = null;
    }
  }

  function updateTimerDisplay() {
    if (!state.session) return;
    const rem = state.session.remainingSeconds;
    $("cbt-timer").textContent = formatTime(rem);
    $("cbt-timer-box").classList.toggle("warning", rem <= 60);
  }

  function updateExamCounters() {
    if (!state.session) return;
    const total = state.session.exam.questions.length;
    const answered = Object.keys(state.session.answers).length;
    const remaining = total - answered;
    $("cbt-answered-count").textContent = `${answered} / ${total}`;
    $("omr-remaining").textContent = remaining === 0 ? "모든 문항 응답 완료" : `미응답 ${remaining}문항`;
  }

  function renderCurrentQuestion() {
    const s = state.session;
    if (!s) return;
    const q = s.exam.questions[s.currentIndex];
    const total = s.exam.questions.length;
    const selected = s.answers[q.id];

    $("q-number").textContent = `문제 ${s.currentIndex + 1} / ${total}`;
    $("q-subject").textContent = q.subject || "일반";
    $("cbt-subject-badge").textContent = q.subject || "일반";
    $("q-stem").textContent = q.question;

    const flagBtn = $("btn-flag-question");
    const isFlagged = s.flags.has(q.id);
    flagBtn.classList.toggle("flagged", isFlagged);
    flagBtn.querySelector(".flag-text").textContent = isFlagged ? "체크됨" : "다시 보기 체크";

    const choicesEl = $("q-choices");
    const isShort = q.type === "short" || !q.choices || q.choices.length === 0;
    if (isShort) {
      const val = typeof selected === "string" ? selected : "";
      choicesEl.innerHTML = `
        <div class="short-answer-box">
          <label class="short-answer-label" for="short-answer-input">단답형 답안 입력</label>
          <input
            id="short-answer-input"
            class="short-answer-input"
            type="text"
            value="${escapeHtml(val)}"
            placeholder="정답을 입력하세요 (Enter 키로 다음 문제 이동)"
            autocomplete="off"
          />
          <span class="short-answer-hint">* 입력창 바깥을 클릭하거나 Esc를 누르면 단축키(Space/F)를 사용할 수 있습니다.</span>
        </div>
      `;
      const inputEl = $("short-answer-input");
      if (inputEl) {
        inputEl.addEventListener("input", (e) => {
          const textVal = e.target.value.trim();
          if (textVal) {
            s.answers[q.id] = textVal;
          } else {
            delete s.answers[q.id];
          }
          renderOmr();
          updateExamCounters();
        });
        inputEl.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            handleNextOrSubmit();
          } else if (e.key === "Escape") {
            inputEl.blur();
          }
        });
      }
    } else {
      const elimSet = s.eliminated[q.id];
      choicesEl.innerHTML = q.choices
        .map((choiceText, idx) => {
          const num = idx + 1;
          const isSelected = selected === num;
          const isEliminated = Boolean(elimSet && elimSet.has(num));
          const cls = [
            "choice-item",
            isSelected ? "selected" : "",
            isEliminated ? "eliminated" : ""
          ]
            .filter(Boolean)
            .join(" ");
          return `
            <button
              type="button"
              class="${cls}"
              data-choice="${num}"
              role="radio"
              aria-checked="${isSelected ? "true" : "false"}"
              title="좌클릭: 정답 선택 · 우클릭: 틀린 보기 지우기"
            >
              <span class="choice-num">${num}</span>
              <span class="choice-text">${escapeHtml(choiceText)}</span>
              ${isEliminated ? `<span class="choice-elim-tag">✕ 제외</span>` : ""}
            </button>
          `;
        })
        .join("");
    }

    $("btn-prev-q").disabled = s.currentIndex === 0;
    const isLast = s.currentIndex === total - 1;
    $("btn-next-q").innerHTML = isLast
      ? `답안 제출 <kbd class="kbd-light">Space</kbd>`
      : `다음 문제 <kbd class="kbd-light">Space</kbd>`;
  }

  function renderOmr() {
    const s = state.session;
    if (!s) return;
    const grid = $("omr-grid");
    grid.innerHTML = s.exam.questions
      .map((q, idx) => {
        const ans = s.answers[q.id];
        const hasAns = ans !== undefined && ans !== null && ans !== "";
        const isCurrent = idx === s.currentIndex;
        const isFlagged = s.flags.has(q.id);
        const classes = [
          "omr-cell",
          hasAns ? "answered" : "",
          isCurrent ? "current" : "",
          isFlagged ? "flagged" : ""
        ]
          .filter(Boolean)
          .join(" ");
        const ansLabel = !hasAns
          ? "-"
          : typeof ans === "number"
          ? CIRCLED[ans] || String(ans)
          : "입력";
        return `
          <button type="button" class="${classes}" data-omr-index="${idx}" title="${idx + 1}번 문항으로 이동">
            <span class="omr-cell-num">${idx + 1}</span>
            <span class="omr-cell-ans">${ansLabel}</span>
          </button>
        `;
      })
      .join("");

    const activeCell = grid.querySelector(".omr-cell.current");
    if (activeCell) {
      activeCell.scrollIntoView({ block: "nearest", behavior: "smooth" });
    }
  }

  function selectChoice(choiceNum) {
    const s = state.session;
    if (!s || choiceNum < 1 || choiceNum > 5) return;
    const q = s.exam.questions[s.currentIndex];
    if (q.type === "short" || !q.choices || q.choices.length === 0) return;
    if (s.eliminated[q.id]) {
      s.eliminated[q.id].delete(choiceNum);
    }
    s.answers[q.id] = choiceNum;
    renderCurrentQuestion();
    renderOmr();
    updateExamCounters();
  }

  function toggleEliminateChoice(choiceNum) {
    const s = state.session;
    if (!s || choiceNum < 1 || choiceNum > 5) return;
    const q = s.exam.questions[s.currentIndex];
    if (q.type === "short" || !q.choices || q.choices.length === 0) return;

    if (!s.eliminated[q.id]) {
      s.eliminated[q.id] = new Set();
    }
    const set = s.eliminated[q.id];
    if (set.has(choiceNum)) {
      set.delete(choiceNum);
    } else {
      set.add(choiceNum);
      if (s.answers[q.id] === choiceNum) {
        delete s.answers[q.id];
      }
    }
    renderCurrentQuestion();
    renderOmr();
    updateExamCounters();
  }

  function toggleFlagCurrent() {
    const s = state.session;
    if (!s) return;
    const q = s.exam.questions[s.currentIndex];
    const qNum = s.currentIndex + 1;
    if (s.flags.has(q.id)) {
      s.flags.delete(q.id);
      showToast(`문제 ${qNum}번 체크를 해제했습니다.`);
    } else {
      s.flags.add(q.id);
      showToast(`문제 ${qNum}번을 다시 보기 체크했습니다.`);
    }
    renderCurrentQuestion();
    renderOmr();
  }

  function goToQuestion(index) {
    const s = state.session;
    if (!s) return;
    const max = s.exam.questions.length - 1;
    const nextIdx = Math.max(0, Math.min(max, index));
    if (nextIdx === s.currentIndex) return;
    s.currentIndex = nextIdx;
    renderCurrentQuestion();
    renderOmr();
  }

  function handleNextOrSubmit() {
    const s = state.session;
    if (!s) return;
    if (s.currentIndex < s.exam.questions.length - 1) {
      goToQuestion(s.currentIndex + 1);
    } else {
      openSubmitConfirmModal();
    }
  }

  function openSubmitConfirmModal() {
    const s = state.session;
    if (!s) return;
    const total = s.exam.questions.length;
    const answered = Object.keys(s.answers).length;
    const unanswered = total - answered;

    $("submit-summary-text").textContent =
      `총 ${total}문항 중 ${answered}문항에 답안을 표기했습니다. 제출 후 즉시 자동 채점이 진행됩니다.`;

    const warnBox = $("submit-warning-box");
    if (unanswered > 0) {
      warnBox.textContent = `아직 답안을 표기하지 않은 문항이 ${unanswered}개 있습니다. 그대로 제출하시겠습니까?`;
      warnBox.classList.remove("hidden");
    } else {
      warnBox.classList.add("hidden");
    }

    openModal("modal-submit");
  }

  // ==================== AUTO-GRADING & RESULT VIEW ====================
  function buildResultObject({ exam, answers, flagsSet, elapsedSeconds, submittedAt }) {
    let correctCount = 0;
    let wrongCount = 0;
    let unansweredCount = 0;
    const subjectMap = new Map();

    const normalizeText = (s) =>
      String(s || "")
        .replace(/\s+/g, "")
        .toLowerCase();

    const details = exam.questions.map((q, idx) => {
      const rawAns = answers[q.id] ?? answers[String(q.id)] ?? null;
      const userAnswer = rawAns === "" ? null : rawAns;
      const isShort = q.type === "short" || !q.choices || q.choices.length === 0;

      let isCorrect = false;
      if (userAnswer !== null) {
        if (isShort) {
          isCorrect =
            normalizeText(userAnswer) !== "" &&
            normalizeText(userAnswer) === normalizeText(q.answerText || "");
        } else if (Array.isArray(q.answers) && q.answers.length > 0) {
          isCorrect = q.answers.includes(Number(userAnswer));
        } else {
          isCorrect = Number(userAnswer) === Number(q.answer);
        }
      }

      const isFlagged = flagsSet.has(q.id) || flagsSet.has(String(q.id));

      if (userAnswer === null) {
        unansweredCount += 1;
        wrongCount += 1;
      } else if (isCorrect) {
        correctCount += 1;
      } else {
        wrongCount += 1;
      }

      const subj = q.subject || "일반";
      if (!subjectMap.has(subj)) {
        subjectMap.set(subj, { subject: subj, total: 0, correct: 0 });
      }
      const stat = subjectMap.get(subj);
      stat.total += 1;
      if (isCorrect) stat.correct += 1;

      return {
        number: idx + 1,
        question: q,
        userAnswer,
        isCorrect,
        isFlagged
      };
    });

    const total = exam.questions.length;
    const score = total > 0 ? Math.round((correctCount / total) * 100) : 0;
    const passScore = exam.passScore || 60;

    const subjectStats = Array.from(subjectMap.values()).map((st) => {
      const pct = Math.round((st.correct / st.total) * 100);
      return { ...st, pct, isFailSubject: pct < 40 };
    });

    const hasSubjectFail = subjectStats.some((st) => st.isFailSubject);
    const isPassed = score >= passScore && !hasSubjectFail;

    return {
      exam,
      score,
      passScore,
      total,
      correctCount,
      wrongCount,
      unansweredCount,
      elapsedSeconds: elapsedSeconds || 1,
      subjectStats,
      hasSubjectFail,
      isPassed,
      details,
      submittedAt: submittedAt || new Date().toLocaleString("ko-KR")
    };
  }

  function gradeAndShowResult() {
    const s = state.session;
    if (!s) return;
    stopTimer();
    closeModal("modal-submit");

    const elapsedSeconds = Math.max(
      1,
      s.totalSeconds - s.remainingSeconds
    );
    const submittedAt = new Date().toLocaleString("ko-KR");

    const result = buildResultObject({
      exam: s.exam,
      answers: s.answers,
      flagsSet: s.flags,
      elapsedSeconds,
      submittedAt
    });

    state.lastResult = result;
    state.session = null;
    state.reviewFilter = "all";

    // 응시 기록 저장 (상세 오답·체크 재확인이 가능하도록 답안/체크 정보 함께 저장)
    const isBuiltinSource =
      (s.exam.category === "builtin" || s.exam.category === "moonyaksa") &&
      !String(s.exam.id || "").startsWith("retry-");
    const historyEntry = {
      id: `hist-${Date.now()}`,
      examId: s.exam.sourceExamId || s.exam.id,
      sessionFilter: s.exam.sessionFilter || null,
      examTitle: result.exam.title,
      score: result.score,
      passScore: result.passScore,
      correctCount: result.correctCount,
      wrongCount: result.wrongCount,
      flaggedCount: s.flags.size,
      total: result.total,
      elapsedSeconds: result.elapsedSeconds,
      isPassed: result.isPassed,
      submittedAt: result.submittedAt,
      answers: { ...s.answers },
      flags: Array.from(s.flags)
    };

    // 기본 기출이 아닌 경우(CSV 제작/오답 복습)는 문항 스냅샷도 보관해 언제든 재확인 가능
    if (!isBuiltinSource) {
      historyEntry.questionsSnapshot = s.exam.questions;
      historyEntry.timeLimitMinutes = s.exam.timeLimitMinutes || 30;
    }

    state.history.unshift(historyEntry);
    saveHistory();

    renderResultView();
    switchView("result");
  }

  function exportResultQuestions(mode) {
    const r = state.lastResult;
    if (!r) return;

    let targetDetails = [];
    let suffix = "";
    if (mode === "wrong") {
      targetDetails = r.details.filter((d) => !d.isCorrect);
      suffix = "오답";
    } else if (mode === "flagged") {
      targetDetails = r.details.filter((d) => d.isFlagged);
      suffix = "체크문항";
    } else {
      targetDetails = r.details.filter((d) => !d.isCorrect || d.isFlagged);
      suffix = "오답_체크문항";
    }

    if (targetDetails.length === 0) {
      showToast("내보낼 문항이 없습니다.");
      return;
    }

    const safeTitle = (r.exam.title || "모의고사")
      .replace(/[\\/:*?"<>|]/g, "_")
      .replace(/\s+/g, "_");
    const filename = `${safeTitle}_${suffix}_${targetDetails.length}문항.csv`;

    window.CsvParser.exportQuestionsToCsv(targetDetails, filename);
    showToast(`${suffix} ${targetDetails.length}문항을 CSV로 다운로드했습니다.`);
  }

  function openHistoryResult(historyId) {
    const entry = state.history.find((h) => h.id === historyId);
    if (!entry || !entry.answers) {
      showToast("이 기록에는 문항별 상세 답안이 저장되어 있지 않습니다.");
      return;
    }

    let exam = null;
    if (entry.questionsSnapshot && entry.questionsSnapshot.length > 0) {
      exam = {
        id: entry.examId || entry.id,
        title: entry.examTitle,
        category: "custom",
        timeLimitMinutes: entry.timeLimitMinutes || 30,
        passScore: entry.passScore || 60,
        questions: entry.questionsSnapshot
      };
    } else {
      const baseExam = getAllExams().find((ex) => ex.id === entry.examId);
      if (baseExam) {
        if (entry.sessionFilter) {
          const filteredQuestions = baseExam.questions
            .filter((q) => q.session === entry.sessionFilter)
            .map((q, idx) => ({ ...q, id: idx + 1 }));
          exam = {
            ...baseExam,
            sourceExamId: baseExam.id,
            sessionFilter: entry.sessionFilter,
            title: entry.examTitle,
            timeLimitMinutes: entry.sessionFilter === 1 ? 120 : 90,
            questions: filteredQuestions
          };
        } else {
          exam = baseExam;
        }
      }
    }

    if (!exam) {
      showToast("원본 모의고사 데이터를 찾을 수 없습니다.");
      return;
    }

    const flagsSet = new Set(entry.flags || []);
    const result = buildResultObject({
      exam,
      answers: entry.answers,
      flagsSet,
      elapsedSeconds: entry.elapsedSeconds || 1,
      submittedAt: entry.submittedAt
    });

    state.lastResult = result;
    state.reviewFilter = "wrong"; // 과거 기록 재확인 시 바로 틀린 문제부터 보기 편하게
    if (result.wrongCount === 0) {
      state.reviewFilter = "all";
    }

    closeModal("modal-history");
    renderResultView();
    switchView("result");
  }

  function renderResultView() {
    const r = state.lastResult;
    if (!r) return;

    const badge = $("result-status-badge");
    badge.className = `result-badge ${r.isPassed ? "pass" : "fail"}`;
    if (r.isPassed) {
      badge.textContent = `합격 기준 충족 (${r.passScore}점 이상 · 과락 없음)`;
    } else if (r.hasSubjectFail && r.score >= r.passScore) {
      badge.textContent = `과목 과락 발생 (40% 미만 과목 있음)`;
    } else {
      badge.textContent = `불합격 (합격 기준 ${r.passScore}점 미만)`;
    }

    $("result-exam-title").textContent = r.exam.title;
    $("result-meta-info").textContent = `응시 일시: ${r.submittedAt} · 총 ${r.total}문항 (5지선다형 CBT)`;
    $("result-score").textContent = String(r.score);
    $("result-ratio").textContent = `${r.correctCount} / ${r.total} 정답`;

    $("stat-correct").textContent = `${r.correctCount}문항`;
    $("stat-wrong").textContent = `${r.wrongCount - r.unansweredCount}문항`;
    $("stat-unanswered").textContent = `${r.unansweredCount}문항`;
    $("stat-duration").textContent = formatTime(r.elapsedSeconds);

    // 과목별 성적
    $("subject-breakdown").innerHTML = r.subjectStats
      .map(
        (st) => `
        <div class="subject-row">
          <div class="subject-row-name">
            <span>${escapeHtml(st.subject)}</span>
            ${st.isFailSubject ? `<span class="fail-tag">과락</span>` : ""}
          </div>
          <div class="bar-track">
            <div class="bar-fill ${st.isFailSubject ? "low" : ""}" style="width: ${st.pct}%"></div>
          </div>
          <div class="subject-row-score">${st.correct}/${st.total} (${st.pct}%)</div>
        </div>
      `
      )
      .join("");

    // 오답만 다시 풀기 버튼 활성화 여부
    $("btn-retry-wrong").disabled = r.wrongCount === 0;

    // CSV 다운로드 버튼 문항 수 표시 및 활성화
    const wrongCnt = r.details.filter((d) => !d.isCorrect).length;
    const flaggedCnt = r.details.filter((d) => d.isFlagged).length;
    const bothCnt = r.details.filter((d) => !d.isCorrect || d.isFlagged).length;

    const btnWrongCsv = $("btn-export-wrong-csv");
    const btnFlaggedCsv = $("btn-export-flagged-csv");
    const btnBothCsv = $("btn-export-both-csv");

    btnWrongCsv.textContent = `오답 CSV 다운로드 (${wrongCnt})`;
    btnWrongCsv.disabled = wrongCnt === 0;

    btnFlaggedCsv.textContent = `체크한 문항 CSV 다운로드 (${flaggedCnt})`;
    btnFlaggedCsv.disabled = flaggedCnt === 0;

    btnBothCsv.textContent = `오답 + 체크 CSV 다운로드 (${bothCnt})`;
    btnBothCsv.disabled = bothCnt === 0;

    // 리뷰 탭 초기화
    document.querySelectorAll("#review-filter-tabs .tab-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.review === state.reviewFilter);
    });

    renderReviewList();
  }

  function renderReviewList() {
    const r = state.lastResult;
    if (!r) return;

    const filtered = r.details.filter((item) => {
      if (state.reviewFilter === "wrong") return !item.isCorrect;
      if (state.reviewFilter === "correct") return item.isCorrect;
      if (state.reviewFilter === "flagged") return item.isFlagged;
      return true;
    });

    const container = $("review-list");
    if (filtered.length === 0) {
      container.innerHTML = `<div class="empty-state">해당 조건에 맞는 문항이 없습니다.</div>`;
      return;
    }

    container.innerHTML = filtered
      .map((item) => {
        const q = item.question;
        const isShort = q.type === "short" || !q.choices || q.choices.length === 0;
        const validAnswers =
          Array.isArray(q.answers) && q.answers.length > 0
            ? q.answers
            : q.answer
            ? [Number(q.answer)]
            : [];

        const statusLabel = item.isCorrect
          ? "정답"
          : item.userAnswer === null
          ? "미응답 (오답)"
          : isShort
          ? `오답 (내 답안: ${escapeHtml(item.userAnswer)})`
          : `오답 (내 답안: ${CIRCLED[item.userAnswer] || escapeHtml(item.userAnswer)})`;

        const choicesHtml = isShort
          ? `
            <div class="review-choices">
              <div class="review-choice correct-ans">
                <span>정답: ${escapeHtml(q.answerText || "")}</span>
                <span class="review-choice-tag">정답</span>
              </div>
              ${
                !item.isCorrect && item.userAnswer !== null
                  ? `
                    <div class="review-choice wrong-ans">
                      <span>내 답안: ${escapeHtml(item.userAnswer)}</span>
                      <span class="review-choice-tag">내 입력</span>
                    </div>
                  `
                  : ""
              }
            </div>
          `
          : `
            <div class="review-choices">
              ${q.choices
                .map((c, idx) => {
                  const num = idx + 1;
                  const isAns = validAnswers.includes(num);
                  const isMine = Number(item.userAnswer) === num;
                  let cls = "review-choice";
                  let tag = "";
                  if (isAns) {
                    cls += " correct-ans";
                    tag = isMine ? "정답 · 내 선택" : "정답";
                  } else if (isMine) {
                    cls += " wrong-ans";
                    tag = "내 선택";
                  }
                  return `
                    <div class="${cls}">
                      <span>${CIRCLED[num]} ${escapeHtml(c)}</span>
                      ${tag ? `<span class="review-choice-tag">${tag}</span>` : ""}
                    </div>
                  `;
                })
                .join("")}
            </div>
          `;

        return `
          <article class="review-card ${item.isCorrect ? "is-correct" : "is-wrong"}">
            <div class="review-card-head">
              <div class="question-number-group">
                <strong>문제 ${item.number}</strong>
                <span class="q-subject-pill">${escapeHtml(q.subject || "일반")}</span>
                ${item.isFlagged ? `<span class="exam-badge custom">⚑ 체크</span>` : ""}
              </div>
              <span class="review-status ${item.isCorrect ? "correct" : "wrong"}">
                ${statusLabel}
              </span>
            </div>
            <div class="review-stem">${escapeHtml(q.question)}</div>
            ${choicesHtml}
            ${
              q.explanation
                ? `<div class="review-explanation"><strong>해설:</strong> ${escapeHtml(q.explanation)}</div>`
                : ""
            }
          </article>
        `;
      })
      .join("");
  }

  // ==================== CSV IMPORT MODAL ====================
  function resetCsvModal() {
    state.pendingCsvQuestions = [];
    $("csv-file-input").value = "";
    $("csv-file-name").textContent = "최대 수백 문항까지 한 번에 자동 생성됩니다.";
    $("csv-exam-title").value = "";
    $("csv-exam-minutes").value = "30";
    $("csv-exam-pass-score").value = "60";
    $("csv-feedback").classList.add("hidden");
    $("csv-preview-wrap").classList.add("hidden");
    $("btn-csv-save-only").disabled = true;
    $("btn-csv-save-start").disabled = true;
  }

  async function handleCsvFile(file) {
    if (!file) return;
    $("csv-file-name").textContent = `선택된 파일: ${file.name}`;

    if (!$("csv-exam-title").value.trim()) {
      $("csv-exam-title").value = file.name.replace(/\.csv$/i, "");
    }

    try {
      const text = await window.CsvParser.readCsvFile(file);
      const { questions, errors } = window.CsvParser.convertCsvToQuestions(text);
      state.pendingCsvQuestions = questions;

      const feedback = $("csv-feedback");
      feedback.classList.remove("hidden", "success", "error");

      if (questions.length === 0) {
        feedback.classList.add("error");
        feedback.innerHTML = `<strong>문항을 생성할 수 없습니다.</strong><br>${errors
          .slice(0, 5)
          .map(escapeHtml)
          .join("<br>")}`;
        $("csv-preview-wrap").classList.add("hidden");
        $("btn-csv-save-only").disabled = true;
        $("btn-csv-save-start").disabled = true;
        return;
      }

      // 기본 제한시간 추천 (문항당 약 1분, 최소 5분)
      $("csv-exam-minutes").value = String(Math.max(5, questions.length));

      feedback.classList.add("success");
      feedback.innerHTML =
        `<strong>총 ${questions.length}개 문항이 정상적으로 인식되었습니다.</strong>` +
        (errors.length > 0
          ? `<br><span style="color:#92400e">참고: 형식 오류로 제외된 행 ${errors.length}건 (${escapeHtml(errors[0])})</span>`
          : "");

      $("csv-preview-title").textContent = `파싱 미리보기 (총 ${questions.length}문항)`;
      $("csv-preview-list").innerHTML = questions
        .slice(0, 5)
        .map(
          (q) => `
          <div class="preview-item">
            <div class="preview-item-q">${q.id}. [${escapeHtml(q.subject)}] ${escapeHtml(q.question)}</div>
            <div class="preview-item-meta">정답: ${CIRCLED[q.answer]} ${escapeHtml(q.choices[q.answer - 1])}</div>
          </div>
        `
        )
        .join("");

      $("csv-preview-wrap").classList.remove("hidden");
      $("btn-csv-save-only").disabled = false;
      $("btn-csv-save-start").disabled = false;
    } catch (err) {
      const feedback = $("csv-feedback");
      feedback.classList.remove("hidden", "success");
      feedback.classList.add("error");
      feedback.textContent = err.message || "CSV 파일을 처리하는 중 오류가 발생했습니다.";
    }
  }

  function createExamFromCsv(andStart) {
    if (state.pendingCsvQuestions.length === 0) return;

    const title = $("csv-exam-title").value.trim() || "CSV 제작 모의고사";
    const minutes = Math.max(1, Number($("csv-exam-minutes").value) || 30);
    const passScore = Math.max(1, Math.min(100, Number($("csv-exam-pass-score").value) || 60));

    const newExam = {
      id: `custom-${Date.now()}`,
      title,
      description: `CSV 파일로 자동 제작된 ${state.pendingCsvQuestions.length}문항 모의고사입니다.`,
      category: "custom",
      timeLimitMinutes: minutes,
      passScore,
      questions: state.pendingCsvQuestions
    };

    state.customExams.unshift(newExam);
    saveCustomExams();
    renderExamList();
    closeModal("modal-csv");
    showToast(`"${title}" 모의고사가 생성되었습니다.`);

    if (andStart) {
      startExam(newExam);
    }
  }

  // ==================== HISTORY MODAL ====================
  function renderHistoryModal() {
    const list = $("history-list");
    if (state.history.length === 0) {
      list.innerHTML = `<div class="empty-state">아직 응시한 모의고사 기록이 없습니다.</div>`;
      return;
    }
    list.innerHTML = state.history
      .map((h) => {
        const canReview = Boolean(h.id && h.answers);
        const flaggedText =
          typeof h.flaggedCount === "number" && h.flaggedCount > 0
            ? ` · 체크 ${h.flaggedCount}`
            : "";
        return `
          <div class="history-item ${canReview ? "clickable" : ""}" ${canReview ? `data-history-id="${escapeHtml(h.id)}"` : ""}>
            <div>
              <div class="history-title">${escapeHtml(h.examTitle)}</div>
              <div class="history-date">${escapeHtml(h.submittedAt)} · ${h.correctCount}/${h.total} 정답${flaggedText}</div>
            </div>
            <div class="history-right">
              <div class="history-score ${h.isPassed ? "text-success" : "text-danger"}">
                ${h.score}점
              </div>
              ${
                canReview
                  ? `<button class="btn btn-secondary btn-sm btn-view-history" data-history-id="${escapeHtml(h.id)}" type="button">오답·상세 확인</button>`
                  : `<span class="history-legacy-tag">점수만 저장됨</span>`
              }
            </div>
          </div>
        `;
      })
      .join("");
  }

  // ==================== KEYBOARD SHORTCUTS ====================
  function handleKeydown(e) {
    if (state.view !== "exam" || !state.session) return;
    if (isAnyModalOpen()) {
      if (e.key === "Escape") {
        closeModal("modal-submit");
      }
      return;
    }

    // Ctrl/Cmd/Alt 조합키(예: Cmd+F, Cmd+R 등)는 브라우저 기본 동작 유지
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA") return;

    // 숫자 1~5 (상단 숫자키 & 넘패드 & 한영 입력 상태 모두 지원)
    if (e.code && /^Digit[1-5]$/.test(e.code)) {
      e.preventDefault();
      selectChoice(Number(e.code.replace("Digit", "")));
      return;
    }
    if (e.code && /^Numpad[1-5]$/.test(e.code)) {
      e.preventDefault();
      selectChoice(Number(e.code.replace("Numpad", "")));
      return;
    }
    if (e.key >= "1" && e.key <= "5") {
      e.preventDefault();
      selectChoice(Number(e.key));
      return;
    }

    // 스페이스바: 다음 문제로 이동 (마지막 문항에서는 답안 제출 확인)
    if (e.code === "Space" || e.key === " ") {
      e.preventDefault();
      handleNextOrSubmit();
      return;
    }

    // 좌/우 방향키: 이전/다음 문항
    if (e.code === "ArrowRight" || e.key === "ArrowRight") {
      e.preventDefault();
      if (state.session.currentIndex < state.session.exam.questions.length - 1) {
        goToQuestion(state.session.currentIndex + 1);
      }
      return;
    }
    if (e.code === "ArrowLeft" || e.key === "ArrowLeft") {
      e.preventDefault();
      if (state.session.currentIndex > 0) {
        goToQuestion(state.session.currentIndex - 1);
      }
      return;
    }

    // F키: 다시 보기 체크 (한글 입력 상태 'ㄹ' 포함하여 물리 키 코드 KeyF로 인식)
    if (e.code === "KeyF" || e.key === "f" || e.key === "F" || e.key === "ㄹ") {
      e.preventDefault();
      toggleFlagCurrent();
    }
  }

  // ==================== EVENT BINDINGS ====================
  function bindEvents() {
    // 브랜드 홈 이동
    $("brand-home").addEventListener("click", () => {
      switchView("home");
    });

    // 시험 필터 탭
    $("exam-filter-tabs").addEventListener("click", (e) => {
      const btn = e.target.closest(".tab-btn");
      if (!btn) return;
      state.examFilter = btn.dataset.filter;
      document.querySelectorAll("#exam-filter-tabs .tab-btn").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      renderExamList();
    });

    // 시험 카드 클릭 (응시 / 삭제)
    $("exam-list").addEventListener("click", (e) => {
      const startBtn = e.target.closest(".btn-start-exam");
      if (startBtn) {
        const exam = getAllExams().find((ex) => ex.id === startBtn.dataset.id);
        if (exam) {
          const sessionFilter = startBtn.dataset.session ? Number(startBtn.dataset.session) : null;
          if (sessionFilter) {
            const filteredQuestions = exam.questions
              .filter((q) => q.session === sessionFilter)
              .map((q, idx) => ({ ...q, id: idx + 1 }));
            const minutes = sessionFilter === 1 ? 120 : 90;
            startExam({
              ...exam,
              sourceExamId: exam.id,
              sessionFilter,
              title: `${exam.title} (${sessionFilter}교시)`,
              timeLimitMinutes: minutes,
              questions: filteredQuestions
            });
          } else {
            startExam(exam);
          }
        }
        return;
      }
      const delBtn = e.target.closest(".btn-delete-exam");
      if (delBtn) {
        const id = delBtn.dataset.deleteId;
        const target = state.customExams.find((ex) => ex.id === id);
        if (target && confirm(`"${target.title}" 모의고사를 삭제하시겠습니까?`)) {
          state.customExams = state.customExams.filter((ex) => ex.id !== id);
          saveCustomExams();
          renderExamList();
          showToast("모의고사가 삭제되었습니다.");
        }
      }
    });

    // CBT 보기 선택 (좌클릭) 및 틀린 보기 지우기 (우클릭)
    $("q-choices").addEventListener("click", (e) => {
      const btn = e.target.closest(".choice-item");
      if (!btn) return;
      selectChoice(Number(btn.dataset.choice));
      btn.blur(); // 이후 Spacebar가 버튼을 재클릭하지 않도록 포커스 해제
    });
    $("q-choices").addEventListener("contextmenu", (e) => {
      const btn = e.target.closest(".choice-item");
      if (!btn) return;
      e.preventDefault();
      toggleEliminateChoice(Number(btn.dataset.choice));
      btn.blur();
    });

    // CBT OMR 이동
    $("omr-grid").addEventListener("click", (e) => {
      const cell = e.target.closest(".omr-cell");
      if (!cell) return;
      goToQuestion(Number(cell.dataset.omrIndex));
      cell.blur();
    });

    // CBT 네비게이션 및 컨트롤
    $("btn-prev-q").addEventListener("click", (e) => {
      e.currentTarget.blur();
      if (state.session) goToQuestion(state.session.currentIndex - 1);
    });
    $("btn-next-q").addEventListener("click", (e) => {
      e.currentTarget.blur();
      handleNextOrSubmit();
    });
    $("btn-flag-question").addEventListener("click", (e) => {
      e.currentTarget.blur();
      toggleFlagCurrent();
    });
    $("btn-submit-exam-top").addEventListener("click", openSubmitConfirmModal);
    $("btn-submit-exam-omr").addEventListener("click", openSubmitConfirmModal);
    $("btn-confirm-submit").addEventListener("click", gradeAndShowResult);

    $("btn-exit-exam").addEventListener("click", () => {
      if (confirm("시험을 종료하고 목록으로 돌아가시겠습니까? 현재 입력한 답안은 저장되지 않습니다.")) {
        stopTimer();
        state.session = null;
        switchView("home");
      }
    });

    // 글자 크기 조절
    $("btn-font-normal").addEventListener("click", () => {
      $("view-exam").classList.remove("font-large");
      $("btn-font-normal").classList.add("active");
      $("btn-font-large").classList.remove("active");
    });
    $("btn-font-large").addEventListener("click", () => {
      $("view-exam").classList.add("font-large");
      $("btn-font-large").classList.add("active");
      $("btn-font-normal").classList.remove("active");
    });

    // 결과 화면 액션
    $("review-filter-tabs").addEventListener("click", (e) => {
      const btn = e.target.closest(".tab-btn");
      if (!btn) return;
      state.reviewFilter = btn.dataset.review;
      document.querySelectorAll("#review-filter-tabs .tab-btn").forEach((b) => {
        b.classList.toggle("active", b === btn);
      });
      renderReviewList();
    });

    $("btn-retry-all").addEventListener("click", () => {
      if (state.lastResult) startExam(state.lastResult.exam);
    });

    $("btn-retry-wrong").addEventListener("click", () => {
      if (!state.lastResult) return;
      const wrongQuestions = state.lastResult.details
        .filter((d) => !d.isCorrect)
        .map((d, idx) => ({ ...d.question, id: idx + 1 }));
      if (wrongQuestions.length === 0) return;

      const retryExam = {
        ...state.lastResult.exam,
        id: `retry-${Date.now()}`,
        title: `[오답 복습] ${state.lastResult.exam.title}`,
        timeLimitMinutes: Math.max(5, wrongQuestions.length * 2),
        questions: wrongQuestions
      };
      startExam(retryExam);
    });

    $("btn-result-home").addEventListener("click", () => switchView("home"));

    // 오답 / 체크 문항 CSV 다운로드
    $("btn-export-wrong-csv").addEventListener("click", () => exportResultQuestions("wrong"));
    $("btn-export-flagged-csv").addEventListener("click", () => exportResultQuestions("flagged"));
    $("btn-export-both-csv").addEventListener("click", () => exportResultQuestions("both"));

    // CSV 모달 열기 / 샘플 다운로드
    const openCsvFlow = () => {
      resetCsvModal();
      openModal("modal-csv");
    };
    $("btn-open-csv").addEventListener("click", openCsvFlow);
    $("btn-hero-csv").addEventListener("click", openCsvFlow);
    $("btn-download-sample-csv").addEventListener("click", () => {
      window.CsvParser.downloadSampleCsv();
      showToast("샘플 CSV 파일이 다운로드되었습니다.");
    });
    $("btn-modal-sample-csv").addEventListener("click", () => {
      window.CsvParser.downloadSampleCsv();
      showToast("샘플 CSV 파일이 다운로드되었습니다.");
    });

    // CSV 드래그 & 드롭 / 파일 선택
    const dropzone = $("csv-dropzone");
    const fileInput = $("csv-file-input");

    dropzone.addEventListener("click", () => fileInput.click());
    dropzone.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        fileInput.click();
      }
    });
    fileInput.addEventListener("change", (e) => {
      if (e.target.files && e.target.files[0]) {
        handleCsvFile(e.target.files[0]);
      }
    });
    dropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dropzone.classList.add("dragover");
    });
    dropzone.addEventListener("dragleave", () => {
      dropzone.classList.remove("dragover");
    });
    dropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dropzone.classList.remove("dragover");
      if (e.dataTransfer.files && e.dataTransfer.files[0]) {
        handleCsvFile(e.dataTransfer.files[0]);
      }
    });

    $("btn-csv-save-only").addEventListener("click", () => createExamFromCsv(false));
    $("btn-csv-save-start").addEventListener("click", () => createExamFromCsv(true));

    // 응시 기록 모달
    $("btn-open-history").addEventListener("click", () => {
      renderHistoryModal();
      openModal("modal-history");
    });
    $("history-list").addEventListener("click", (e) => {
      const target = e.target.closest("[data-history-id]");
      if (!target) return;
      openHistoryResult(target.dataset.historyId);
    });
    $("btn-clear-history").addEventListener("click", () => {
      if (state.history.length === 0) return;
      if (confirm("모든 응시 기록을 삭제하시겠습니까?")) {
        state.history = [];
        saveHistory();
        renderHistoryModal();
        showToast("응시 기록이 삭제되었습니다.");
      }
    });

    // 모달 닫기 버튼 및 배경 클릭
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });

    // 전역 키보드 단축키
    window.addEventListener("keydown", handleKeydown);
  }

  function init() {
    loadStorage();
    updateHistoryBadge();
    renderExamList();
    bindEvents();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
