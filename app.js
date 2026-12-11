(function () {
  // ★ 발급받은 Google Apps Script 웹 앱 URL을 아래에 붙여넣으세요.
  const GAS_WEB_APP_URL = "https://script.googleusercontent.com/macros/echo?user_content_key=AYwcFuqCc6BxTT1yAMff9wberniJmAlPgQvOQBxdG-L5gXJzngI530H_uB5ZKn3Ux0yoFEPLOlOfunJ2yoN9r7dqj0C8MfcSkUSzzFnbmiaS3nW-D34k1dVWPTerPp-5aWpXruonESfGr0ylfMQc07Xv7uzCMigIIQQAi6sAV9cEQQ3375m2l3Y6Gr9tttHlAY8OBLTnNbdDvYi5HGgIiEsNG5eKg3TFb-j6ECi45FzAyP8PSupjVAs37C8IUP1Emg0VTAq1bnx8jAbxndxOt6hgQ50d87d-jg&lib=MVOTYt_HlOFufh4HdQZSQFs5yJYWLptE4";

  const STORAGE_KEYS = {
    CUSTOM_EXAMS: "herbal_cbt_custom_exams_v1",
    HISTORY: "herbal_cbt_history_v1",
    USER: "herbal_cbt_user_v1"
  };

  const CIRCLED = ["", "①", "②", "③", "④", "⑤"];

  const state = {
    view: "home", // 'home' | 'exam' | 'result' | 'admin'
    examFilter: "all",
    reviewFilter: "all",
    user: null, // { name: string, id: string }
    pendingStartExam: null, // 로그인 후 바로 시작할 시험
    customExams: [],
    history: [],
    session: null,
    timerId: null,
    lastResult: null,
    pendingCsvQuestions: [],
    adminPassword: "",
    adminRecords: []
  };

  const $ = (id) => document.getElementById(id);

  function isBackendConfigured() {
    return GAS_WEB_APP_URL && GAS_WEB_APP_URL.startsWith("https://script.google.com/");
  }

  function loadStorage() {
    try {
      state.user = JSON.parse(localStorage.getItem(STORAGE_KEYS.USER) || "null");
    } catch {
      state.user = null;
    }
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

  function saveUser() {
    if (state.user) {
      localStorage.setItem(STORAGE_KEYS.USER, JSON.stringify(state.user));
    } else {
      localStorage.removeItem(STORAGE_KEYS.USER);
    }
    updateUserHeaderUI();
  }

  function updateUserHeaderUI() {
    const pill = $("user-profile-pill");
    const loginBtn = $("btn-open-login");
    if (state.user && state.user.name) {
      $("user-display-name").textContent = `${state.user.name} (${state.user.id})`;
      pill.classList.remove("hidden");
      loginBtn.classList.add("hidden");
    } else {
      pill.classList.add("hidden");
      loginBtn.classList.remove("hidden");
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
      ...(window.KILLCAM_EXAMS || []),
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
    }, 2600);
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
    ["home", "exam", "result", "admin"].forEach((v) => {
      $(`view-${v}`).classList.toggle("active", v === viewName);
    });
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
    return ["modal-csv", "modal-submit", "modal-history", "modal-login", "modal-admin-auth"].some(
      (id) => !$(id).classList.contains("hidden")
    );
  }

  // ==================== BACKEND SYNC ====================
  async function sendResultToBackend(result) {
    const syncEl = $("result-sync-status");
    if (!isBackendConfigured()) {
      syncEl.textContent = "※ 서버 URL 미연동 상태 (로컬 브라우저에만 저장됨)";
      syncEl.className = "sync-status-text text-muted";
      return;
    }

    syncEl.textContent = "응시 결과를 관리자 서버로 전송하는 중...";
    syncEl.className = "sync-status-text text-muted";

    const payload = {
      submittedAt: result.submittedAt,
      userName: state.user ? state.user.name : "비로그인",
      userId: state.user ? state.user.id : "-",
      examId: result.exam.sourceExamId || result.exam.id,
      examTitle: result.exam.title,
      score: result.score,
      correctCount: result.correctCount,
      total: result.total,
      isPassed: result.isPassed,
      elapsedSeconds: result.elapsedSeconds,
      subjectStats: result.subjectStats.map((s) => ({
        subject: s.subject,
        correct: s.correct,
        total: s.total,
        pct: s.pct
      })),
      questionResults: result.details.map((d) => ({
        num: d.number,
        subject: d.question.subject || "일반",
        stem: String(d.question.question || "").slice(0, 60),
        userAnswer: d.userAnswer,
        correctAnswer: d.question.answer || d.question.answerText || "",
        isCorrect: d.isCorrect
      }))
    };

    try {
      await fetch(GAS_WEB_APP_URL, {
        method: "POST",
        mode: "no-cors",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify(payload)
      });
      syncEl.textContent = `✓ ${payload.userName}(${payload.userId})님의 성적이 관리자 통계에 자동 등록되었습니다.`;
      syncEl.className = "sync-status-text text-success";
    } catch (err) {
      syncEl.textContent = "⚠ 네트워크 오류로 서버 전송에 실패했습니다. (로컬 기록은 보존됨)";
      syncEl.className = "sync-status-text text-danger";
    }
  }

  async function fetchAdminRecords(password) {
    if (!isBackendConfigured()) {
      throw new Error("app.js 상단의 GAS_WEB_APP_URL을 먼저 설정해 주세요.");
    }
    const url = `${GAS_WEB_APP_URL}?pw=${encodeURIComponent(password)}&t=${Date.now()}`;
    const res = await fetch(url);
    const data = await res.json();
    if (data.status !== "ok") {
      throw new Error(data.message || "데이터를 불러오지 못했습니다.");
    }
    return data.records || [];
  }

  // ==================== HOME VIEW ====================
  function updateHistoryBadge() {
    $("history-count-badge").textContent = String(state.history.length);
  }

  function renderExamList() {
    const container = $("exam-list");
    const all = getAllExams();
    const filtered = all.filter((exam) => {
      if (state.examFilter === "killcam") return exam.category === "killcam";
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
        const isKillcam = exam.category === "killcam";
        const badgeClass = isCustom ? "custom" : isMoonyaksa ? "moonyaksa" : isKillcam ? "killcam" : "";
        const badgeLabel = isCustom
          ? "CSV 제작 모의고사"
          : isMoonyaksa
          ? "문약사 모의고사"
          : isKillcam
          ? "킬캠 모의고사"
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
  function requestStartExam(exam) {
    if (!state.user || !state.user.name) {
      state.pendingStartExam = exam;
      $("login-user-name").value = "";
      $("login-user-id").value = "";
      openModal("modal-login");
      setTimeout(() => $("login-user-name").focus(), 50);
      return;
    }
    startExam(exam);
  }

  function startExam(exam) {
    stopTimer();
    state.session = {
      exam,
      currentIndex: 0,
      answers: {},
      flags: new Set(),
      eliminated: {},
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

    const elapsedSeconds = Math.max(1, s.totalSeconds - s.remainingSeconds);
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

    const isBuiltinSource =
      (s.exam.category === "builtin" || s.exam.category === "moonyaksa" || s.exam.category === "killcam") &&
      !String(s.exam.id || "").startsWith("retry-");
    const historyEntry = {
      id: `hist-${Date.now()}`,
      examId: s.exam.sourceExamId || s.exam.id,
      sessionFilter: s.exam.sessionFilter || null,
      examTitle: result.exam.title,
      userName: state.user ? state.user.name : "",
      userId: state.user ? state.user.id : "",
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

    if (!isBuiltinSource) {
      historyEntry.questionsSnapshot = s.exam.questions;
      historyEntry.timeLimitMinutes = s.exam.timeLimitMinutes || 30;
    }

    state.history.unshift(historyEntry);
    saveHistory();

    renderResultView();
    switchView("result");

    if (!String(result.exam.id || "").startsWith("retry-")) {
      sendResultToBackend(result);
    } else {
      $("result-sync-status").textContent = "※ 오답 복습 모드는 관리자 통계에 중복 합산되지 않습니다.";
      $("result-sync-status").className = "sync-status-text text-muted";
    }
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
    state.reviewFilter = result.wrongCount === 0 ? "all" : "wrong";
    $("result-sync-status").textContent = "";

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
    const userLabel = state.user ? `응시자: ${state.user.name}(${state.user.id}) · ` : "";
    $("result-meta-info").textContent = `${userLabel}응시 일시: ${r.submittedAt} · 총 ${r.total}문항`;
    $("result-score").textContent = String(r.score);
    $("result-ratio").textContent = `${r.correctCount} / ${r.total} 정답`;

    $("stat-correct").textContent = `${r.correctCount}문항`;
    $("stat-wrong").textContent = `${r.wrongCount - r.unansweredCount}문항`;
    $("stat-unanswered").textContent = `${r.unansweredCount}문항`;
    $("stat-duration").textContent = formatTime(r.elapsedSeconds);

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

    $("btn-retry-wrong").disabled = r.wrongCount === 0;

    const wrongCnt = r.details.filter((d) => !d.isCorrect).length;
    const flaggedCnt = r.details.filter((d) => d.isFlagged).length;
    const bothCnt = r.details.filter((d) => !d.isCorrect || d.isFlagged).length;

    $("btn-export-wrong-csv").textContent = `오답 CSV 다운로드 (${wrongCnt})`;
    $("btn-export-wrong-csv").disabled = wrongCnt === 0;

    $("btn-export-flagged-csv").textContent = `체크한 문항 CSV 다운로드 (${flaggedCnt})`;
    $("btn-export-flagged-csv").disabled = flaggedCnt === 0;

    $("btn-export-both-csv").textContent = `오답 + 체크 CSV 다운로드 (${bothCnt})`;
    $("btn-export-both-csv").disabled = bothCnt === 0;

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

  // ==================== ADMIN DASHBOARD VIEW ====================
  function renderAdminDashboard() {
    const records = state.adminRecords;
    const selectEl = $("admin-exam-filter");
    const currentFilter = selectEl.value || "all";

    const examTitles = [...new Set(records.map((r) => r.examTitle).filter(Boolean))];
    selectEl.innerHTML =
      `<option value="all">전체 모의고사 통합 (${records.length}건)</option>` +
      examTitles
        .map(
          (title) =>
            `<option value="${escapeHtml(title)}" ${title === currentFilter ? "selected" : ""}>${escapeHtml(title)}</option>`
        )
        .join("");

    const filtered =
      currentFilter === "all"
        ? records
        : records.filter((r) => r.examTitle === currentFilter);

    const count = filtered.length;
    if (count === 0) {
      $("admin-stat-count").textContent = "0건";
      $("admin-stat-avg").textContent = "0.0점";
      $("admin-stat-minmax").textContent = "- / -";
      $("admin-stat-passrate").textContent = "0%";
    } else {
      const scores = filtered.map((r) => r.score);
      const sum = scores.reduce((a, b) => a + b, 0);
      const avg = (sum / count).toFixed(1);
      const max = Math.max(...scores);
      const min = Math.min(...scores);
      const passCount = filtered.filter((r) => r.isPassed).length;
      const passRate = Math.round((passCount / count) * 100);

      $("admin-stat-count").textContent = `${count}건`;
      $("admin-stat-avg").textContent = `${avg}점`;
      $("admin-stat-minmax").textContent = `${max}점 / ${min}점`;
      $("admin-stat-passrate").textContent = `${passRate}% (${passCount}/${count})`;
    }

    const wrongRateContainer = $("admin-wrong-rate-list");
    if (currentFilter === "all" && examTitles.length > 1) {
      wrongRateContainer.innerHTML = `
        <div class="empty-state" style="padding: 24px;">
          우측 상단 필터에서 <strong>특정 모의고사</strong>를 선택하면 해당 시험의 문항별 오답률 순위가 표시됩니다.
        </div>
      `;
    } else {
      const qStatsMap = new Map();
      filtered.forEach((rec) => {
        (rec.questionResults || []).forEach((qr) => {
          const key = `${qr.num}__${qr.stem}`;
          if (!qStatsMap.has(key)) {
            qStatsMap.set(key, {
              num: qr.num,
              subject: qr.subject || "일반",
              stem: qr.stem || `${qr.num}번 문항`,
              attempts: 0,
              wrong: 0
            });
          }
          const item = qStatsMap.get(key);
          item.attempts += 1;
          if (!qr.isCorrect) item.wrong += 1;
        });
      });

      const qList = Array.from(qStatsMap.values())
        .map((item) => ({
          ...item,
          wrongRate: item.attempts > 0 ? Math.round((item.wrong / item.attempts) * 100) : 0
        }))
        .sort((a, b) => b.wrongRate - a.wrongRate || a.num - b.num);

      if (qList.length === 0) {
        wrongRateContainer.innerHTML = `<div class="empty-state" style="padding: 24px;">집계된 문항 풀이 데이터가 없습니다.</div>`;
      } else {
        wrongRateContainer.innerHTML = qList
          .slice(0, 30)
          .map(
            (q) => `
            <div class="wrong-rate-row">
              <div class="wrong-rate-info">
                <span class="q-subject-pill">${escapeHtml(q.subject)}</span>
                <strong>${q.num}번</strong>
                <span class="wrong-rate-stem">${escapeHtml(q.stem)}</span>
              </div>
              <div class="wrong-rate-bar-wrap">
                <div class="bar-track">
                  <div class="bar-fill ${q.wrongRate >= 50 ? "low" : ""}" style="width: ${q.wrongRate}%"></div>
                </div>
                <span class="wrong-rate-pct ${q.wrongRate >= 50 ? "text-danger" : ""}">
                  오답률 ${q.wrongRate}% (${q.wrong}/${q.attempts}명)
                </span>
              </div>
            </div>
          `
          )
          .join("");
      }
    }

    const tbody = $("admin-records-tbody");
    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; padding:24px; color:var(--text-muted);">응시 기록이 없습니다.</td></tr>`;
    } else {
      tbody.innerHTML = [...filtered]
        .reverse()
        .map(
          (r) => `
          <tr>
            <td>${escapeHtml(r.submittedAt)}</td>
            <td><strong>${escapeHtml(r.userName)}</strong></td>
            <td>${escapeHtml(r.userId)}</td>
            <td>${escapeHtml(r.examTitle)}</td>
            <td><strong>${r.score}점</strong></td>
            <td>${r.correctCount} / ${r.total}</td>
            <td>
              <span class="review-status ${r.isPassed ? "correct" : "wrong"}">
                ${r.isPassed ? "합격" : "불합격"}
              </span>
            </td>
          </tr>
        `
        )
        .join("");
    }
  }

  function exportAdminCsv() {
    if (!state.adminRecords.length) {
      showToast("내보낼 응시 데이터가 없습니다.");
      return;
    }
    const headers = ["응시일시", "이름", "학번_아이디", "모의고사명", "점수", "정답수", "전체문항수", "합격여부", "소요시간(초)"];
    const lines = [headers.join(",")];
    state.adminRecords.forEach((r) => {
      const row = [
        r.submittedAt,
        r.userName,
        r.userId,
        r.examTitle,
        r.score,
        r.correctCount,
        r.total,
        r.isPassed ? "합격" : "불합격",
        r.elapsedSeconds
      ].map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`);
      lines.push(row.join(","));
    });

    const blob = new Blob(["\uFEFF" + lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `CBT_전체응시결과_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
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
      requestStartExam(newExam);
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

    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA") return;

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

    if (e.code === "Space" || e.key === " ") {
      e.preventDefault();
      handleNextOrSubmit();
      return;
    }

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

    if (e.code === "KeyF" || e.key === "f" || e.key === "F" || e.key === "ㄹ") {
      e.preventDefault();
      toggleFlagCurrent();
    }
  }

  // ==================== EVENT BINDINGS ====================
  function bindEvents() {
    $("brand-home").addEventListener("click", () => {
      switchView("home");
    });

    // 로그인 / 로그아웃
    $("btn-open-login").addEventListener("click", () => {
      state.pendingStartExam = null;
      openModal("modal-login");
      setTimeout(() => $("login-user-name").focus(), 50);
    });

    $("btn-logout").addEventListener("click", () => {
      state.user = null;
      saveUser();
      showToast("응시자 정보가 해제되었습니다.");
    });

    $("login-form").addEventListener("submit", (e) => {
      e.preventDefault();
      const name = $("login-user-name").value.trim();
      const id = $("login-user-id").value.trim();
      if (!name || !id) return;

      state.user = { name, id };
      saveUser();
      closeModal("modal-login");
      showToast(`${name}(${id})님 환영합니다!`);

      if (state.pendingStartExam) {
        const nextExam = state.pendingStartExam;
        state.pendingStartExam = null;
        startExam(nextExam);
      }
    });

    // 관리자 통계 진입
    $("btn-open-admin").addEventListener("click", async () => {
      if (state.adminPassword) {
        try {
          showToast("최신 응시 데이터를 불러오는 중...");
          state.adminRecords = await fetchAdminRecords(state.adminPassword);
          renderAdminDashboard();
          switchView("admin");
          return;
        } catch {
          state.adminPassword = "";
        }
      }
      $("admin-auth-error").classList.add("hidden");
      $("admin-password-input").value = "";
      openModal("modal-admin-auth");
      setTimeout(() => $("admin-password-input").focus(), 50);
    });

    $("admin-auth-form").addEventListener("submit", async (e) => {
      e.preventDefault();
      const pw = $("admin-password-input").value.trim();
      if (!pw) return;

      const btn = $("btn-admin-auth-submit");
      const errBox = $("admin-auth-error");
      btn.disabled = true;
      btn.textContent = "조회 중...";
      errBox.classList.add("hidden");

      try {
        const records = await fetchAdminRecords(pw);
        state.adminPassword = pw;
        state.adminRecords = records;
        closeModal("modal-admin-auth");
        renderAdminDashboard();
        switchView("admin");
      } catch (err) {
        errBox.textContent = err.message;
        errBox.classList.remove("hidden");
      } finally {
        btn.disabled = false;
        btn.textContent = "통계 조회";
      }
    });

    $("admin-exam-filter").addEventListener("change", () => {
      renderAdminDashboard();
    });

    $("btn-admin-refresh").addEventListener("click", async () => {
      if (!state.adminPassword) return;
      try {
        showToast("데이터를 새로고침하는 중...");
        state.adminRecords = await fetchAdminRecords(state.adminPassword);
        renderAdminDashboard();
        showToast("최신 통계로 업데이트되었습니다.");
      } catch (err) {
        showToast(err.message);
      }
    });

    $("btn-admin-export-csv").addEventListener("click", exportAdminCsv);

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
            requestStartExam({
              ...exam,
              sourceExamId: exam.id,
              sessionFilter,
              title: `${exam.title} (${sessionFilter}교시)`,
              timeLimitMinutes: minutes,
              questions: filteredQuestions
            });
          } else {
            requestStartExam(exam);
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
      btn.blur();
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
      if (state.lastResult) requestStartExam(state.lastResult.exam);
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

    $("btn-export-wrong-csv").addEventListener("click", () => exportResultQuestions("wrong"));
    $("btn-export-flagged-csv").addEventListener("click", () => exportResultQuestions("flagged"));
    $("btn-export-both-csv").addEventListener("click", () => exportResultQuestions("both"));

    // CSV 모달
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

    // 모달 닫기
    document.querySelectorAll("[data-close-modal]").forEach((btn) => {
      btn.addEventListener("click", () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll(".modal-backdrop").forEach((backdrop) => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });

    window.addEventListener("keydown", handleKeydown);
  }

  function init() {
    loadStorage();
    updateUserHeaderUI();
    updateHistoryBadge();
    renderExamList();
    bindEvents();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
