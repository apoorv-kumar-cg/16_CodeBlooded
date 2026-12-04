// ==========================================
// SURGIFLOW CENTRALIZED ENGINE (brain.js)
// ==========================================
const SHIFT_START = 540;     // 9:00 AM in minutes from midnight
const CUTOFF_TIME = 1080;    // 6:00 PM hard cutoff
const TURNOVER_BUFFER = 25;  // 25 mins sterilization buffer after every surgery

const INITIAL_STATE = {
  currentTime: 540, // 9:00 AM
  ots: [
    {
      id: "OT-1",
      name: "OT-1 · General",
      surgeon: "Dr. A. Mehta",
      freeAt: 660,
      currentSurgery: "Laparoscopic Appendectomy",
      progress: 65,
      active: {
        id: "S-001",
        name: "Arjun Verma",
        procedure: "Laparoscopic Appendectomy",
        surgeon: "Dr. A. Mehta",
        startTime: 540,
        endTime: 660,
        duration: 120,
        urgency: 7,
        fasting: 10,
        bumpedBefore: 0,
        delayed: false
      }
    },
    {
      id: "OT-2",
      name: "OT-2 · Cardiac/Ortho",
      surgeon: "Dr. R. Nair",
      freeAt: 630,
      currentSurgery: "Total Knee Replacement",
      progress: 75,
      active: {
        id: "S-002",
        name: "Neha Kapoor",
        procedure: "Total Knee Replacement",
        surgeon: "Dr. R. Nair",
        startTime: 540,
        endTime: 630,
        duration: 90,
        urgency: 3,
        fasting: 10,
        bumpedBefore: 0,
        delayed: false
      }
    },
    {
      id: "OT-3",
      name: "OT-3 · Trauma/Emergency",
      surgeon: "Dr. S. Kulkarni",
      freeAt: 600,
      currentSurgery: "Gallbladder Removal (Closing)",
      progress: 88,
      active: {
        id: "S-003",
        name: "Rajesh Iyer",
        procedure: "Gallbladder Removal (Closing)",
        surgeon: "Dr. S. Kulkarni",
        startTime: 540,
        endTime: 600,
        duration: 60,
        urgency: 3,
        fasting: 10,
        bumpedBefore: 0,
        delayed: false
      }
    }
  ],
  patients: [
    { id: "P-101", name: "Ramesh Kulkarni", procedure: "Cardiac Stent", surgeon: "Dr. R. Nair", duration: 90, urgency: 7, fasting: 10, bumpedBefore: 0 },
    { id: "P-102", name: "Anita Sharma", procedure: "Hernia Repair", surgeon: "Dr. A. Mehta", duration: 60, urgency: 3, fasting: 7, bumpedBefore: 1 },
    { id: "P-103", name: "Suresh Reddy", procedure: "Tumor Biopsy", surgeon: "Dr. S. Kulkarni", duration: 75, urgency: 7, fasting: 7, bumpedBefore: 0 },
    { id: "P-104", name: "Vikram Malhotra", procedure: "Thyroidectomy", surgeon: "Dr. A. Mehta", duration: 120, urgency: 3, fasting: 2, bumpedBefore: 0 },
    { id: "P-105", name: "Pooja Deshmukh", procedure: "ACL Reconstruction", surgeon: "Dr. R. Nair", duration: 110, urgency: 3, fasting: 2, bumpedBefore: 0 },
    { id: "P-106", name: "Kiran Patel", procedure: "Sinus Endoscopy", surgeon: "Dr. S. Kulkarni", duration: 50, urgency: 3, fasting: 2, bumpedBefore: 0 }
  ],
  completedSurgeries: []
};

let state = JSON.parse(JSON.stringify(INITIAL_STATE));
let currentRole = null; // null | "doctor" | "patient"
let currentView = "dashboard"; // "dashboard" | "management" | "schedule" | "tracking"
let masterFilter = "ALL";
let selectedTokenId = "P-101";
let latestDecisionMessage = "All 3 Operating Theatres are running smoothly on schedule with 25-minute sterilization buffers.";
let latestDecisionTone = "info"; // "info" | "emergency" | "warning" | "success"
let mgmtVerdict = null; // { type: "success" | "rejected", text: string }
let baselineWindows = {};

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatTime(mins) {
  let hrs = Math.floor(mins / 60);
  let m = mins % 60;
  let ampm = hrs >= 12 ? "PM" : "AM";
  hrs = hrs % 12 || 12;
  return `${hrs}:${m < 10 ? "0" : ""}${m} ${ampm}`;
}

// Weighted Priority Score:
// Pi = (5.0 * Urgency) + (2.5 * FastingCost) + (2.0 * (BumpedBefore * 10)) - (1.5 * OverrunRisk)
function getPriorityBreakdown(p) {
  const urgencyPts = 5.0 * p.urgency;
  const fastingPts = 2.5 * p.fasting;
  const historyPts = 2.0 * (p.bumpedBefore * 10);
  const overrunRisk = p.duration > 110 ? 8 : (p.duration >= 75 ? 4 : 1);
  const riskPenalty = 1.5 * overrunRisk;
  const total = Math.round((urgencyPts + fastingPts + historyPts - riskPenalty) * 10) / 10;
  return { urgencyPts, fastingPts, historyPts, overrunRisk, riskPenalty, total };
}

function calculatePriority(p) {
  return getPriorityBreakdown(p).total;
}

// Greedy 3-OT Load Balancing + Predictive 6:00 PM Cutoff Cancellation
function recalculateSchedule() {
  const roomTimers = state.ots.map(ot => ({
    id: ot.id,
    availableAt: Math.max(state.currentTime, ot.freeAt),
    count: 0
  }));

  state.patients.forEach(p => {
    p.score = calculatePriority(p);
  });

  const sorted = [...state.patients].sort((a, b) => b.score - a.score);
  const scheduled = [];
  const postponedPatients = [];

  sorted.forEach(p => {
    roomTimers.sort((a, b) => a.availableAt - b.availableAt);
    const chosenOT = roomTimers[0];

    const startTime = chosenOT.availableAt;
    const endTime = startTime + p.duration + TURNOVER_BUFFER;

    p.assignedOT = chosenOT.id;
    p.startTime = startTime;
    p.endTime = endTime;
    p.expectedWindow = `${formatTime(startTime - 15)} – ${formatTime(startTime + 15)}`;

    const base = baselineWindows[p.id];
    p.shiftedMins = base ? startTime - base.startTime : 0;
    p.otChanged = base ? base.assignedOT !== p.assignedOT : false;

    if (endTime > CUTOFF_TIME) {
      p.alertLevel = "RED";
      p.queuePosition = "Tomorrow 9:00 AM";
      p.statusText = "Moved to Tomorrow 9:00 AM";
      p.prepGuidance = "Pre-op fasting halted so you can eat normally and rest. You have Priority #1 tomorrow at 9:00 AM.";
      postponedPatients.push(p);
    } else {
      chosenOT.count += 1;
      const suffix = chosenOT.count === 1 ? "st" : chosenOT.count === 2 ? "nd" : chosenOT.count === 3 ? "rd" : "th";
      p.queuePosition = `${chosenOT.count}${suffix} in ${chosenOT.id}`;
      chosenOT.availableAt = endTime;

      if (endTime >= CUTOFF_TIME - 30) {
        p.alertLevel = "AMBER";
        p.statusText = "Delayed - Standby";
        p.prepGuidance = "Schedule is tight near our 6:00 PM cutoff. Please rest in the pre-op lounge while we track OT turnover.";
      } else {
        p.alertLevel = "GREEN";
        p.statusText = "On Schedule";
        p.prepGuidance = (startTime - state.currentTime > 120)
          ? "You may rest comfortably in the family lounge. Pre-op preparation starts 60 minutes before your window."
          : "Please report to the Pre-Op Prep Bay now — your surgical team will see you shortly.";
      }
      scheduled.push(p);
    }
  });

  return { scheduled, postponedPatients, roomTimers, decision: latestDecisionMessage };
}

function captureBaselineWindows() {
  baselineWindows = {};
  const res = recalculateSchedule();
  res.scheduled.forEach(p => {
    baselineWindows[p.id] = { startTime: p.startTime, assignedOT: p.assignedOT, expectedWindow: p.expectedWindow };
  });
}

// ==========================================
// CORE ACTIONS (SHARED ACROSS ALL VIEWS)
// ==========================================

function triggerEmergency() {
  const id = "EMG-" + Math.floor(10 + Math.random() * 89);
  const emergencyPatient = {
    id,
    name: `Emergency Trauma (${id})`,
    procedure: "Level-1 Trauma Laparotomy",
    surgeon: "Dr. S. Kulkarni",
    duration: 120,
    urgency: 10,
    fasting: 10,
    bumpedBefore: 0
  };
  state.patients.push(emergencyPatient);
  selectedTokenId = id;
  const res = recalculateSchedule();
  const bumpedNames = res.postponedPatients.map(p => p.name).join(", ");
  latestDecisionMessage = `⚡ Level-1 Emergency (${id}, Score ${emergencyPatient.score}) assigned to ${emergencyPatient.assignedOT}! ${
    bumpedNames
      ? `${bumpedNames} spared fasting and moved to Tomorrow 9:00 AM.`
      : "All remaining surgeries re-balanced before the 6:00 PM cutoff."
  }`;
  latestDecisionTone = "emergency";
  renderActiveView();
}

function simulateOverrun(otId = "OT-1", extraMins = 45) {
  const ot = state.ots.find(o => o.id === otId);
  if (!ot) return;
  ot.freeAt = Math.max(state.currentTime, ot.freeAt) + extraMins;
  if (ot.active) {
    ot.active.endTime = ot.freeAt;
    ot.active.duration += extraMins;
    ot.active.delayed = true;
    ot.progress = Math.max(35, Math.min(92, ot.progress - 18));
  }
  const res = recalculateSchedule();
  latestDecisionMessage = `⏱ ${otId} delayed by +${extraMins} mins — rolling windows recalculated across all 3 OTs${
    res.postponedPatients.length ? ` (${res.postponedPatients.length} case(s) moved to Tomorrow 9:00 AM).` : "."
  }`;
  latestDecisionTone = "warning";
  renderActiveView();
}

function addCustomPatient(name, procedure, surgeon, duration, urgency, fasting, source = "quick") {
  const newPatient = {
    id: "P-" + Math.floor(107 + Math.random() * 800),
    name: name.trim(),
    procedure: procedure.trim(),
    surgeon: surgeon || "Dr. A. Mehta",
    duration: parseInt(duration, 10),
    urgency: parseInt(urgency, 10),
    fasting: parseInt(fasting, 10),
    bumpedBefore: 0
  };
  state.patients.push(newPatient);
  selectedTokenId = newPatient.id;
  const res = recalculateSchedule();
  const wasRejected = res.postponedPatients.some(p => p.id === newPatient.id);

  if (wasRejected) {
    const msg = `Cannot Accept Today — Low Priority Score (${newPatient.score.toFixed(1)}) exceeds 6:00 PM OT capacity. Auto-booked for Tomorrow 9:00 AM.`;
    latestDecisionMessage = `🚫 ${newPatient.name}: ${msg}`;
    latestDecisionTone = "emergency";
    if (source === "mgmt") mgmtVerdict = { type: "rejected", text: msg };
  } else {
    const msg = `✅ Accepted & Slotted: ${newPatient.name} (${newPatient.procedure}, Score ${newPatient.score.toFixed(1)}) assigned to ${newPatient.assignedOT} (${newPatient.expectedWindow}).`;
    latestDecisionMessage = msg;
    latestDecisionTone = newPatient.urgency >= 10 ? "emergency" : "success";
    if (source === "mgmt") mgmtVerdict = { type: "success", text: msg };
  }
  renderActiveView();
}

function completeCurrentSurgery(otId) {
  const res = recalculateSchedule();
  const nextInOT = res.scheduled.find(p => p.assignedOT === otId);
  const ot = state.ots.find(o => o.id === otId);
  if (!ot) return;

  const finishTime = Math.max(state.currentTime, ot.freeAt);
  if (ot.active) {
    state.completedSurgeries.push({
      ...ot.active,
      otId: ot.id,
      endTime: finishTime,
      score: calculatePriority(ot.active),
      status: "Completed"
    });
  }

  state.currentTime = finishTime;

  if (nextInOT) {
    ot.active = {
      id: nextInOT.id,
      name: nextInOT.name,
      procedure: nextInOT.procedure,
      surgeon: nextInOT.surgeon,
      startTime: state.currentTime,
      endTime: state.currentTime + nextInOT.duration,
      duration: nextInOT.duration,
      urgency: nextInOT.urgency,
      fasting: nextInOT.fasting,
      bumpedBefore: nextInOT.bumpedBefore,
      delayed: false
    };
    ot.currentSurgery = `${nextInOT.procedure} (${nextInOT.name})`;
    ot.surgeon = nextInOT.surgeon;
    ot.freeAt = state.currentTime + nextInOT.duration;
    ot.progress = 18;
    state.patients = state.patients.filter(p => p.id !== nextInOT.id);
    latestDecisionMessage = `✓ ${otId} sterilized & ready — ${nextInOT.name} (${nextInOT.procedure}) is now in surgery.`;
    latestDecisionTone = "success";
  } else {
    ot.active = null;
    ot.currentSurgery = "Available / Standby";
    ot.freeAt = state.currentTime;
    ot.progress = 100;
    latestDecisionMessage = `✓ ${otId} completed all scheduled cases and is ready for emergencies.`;
    latestDecisionTone = "info";
  }
  renderActiveView();
}

function startSurgeryNow(patientId) {
  const res = recalculateSchedule();
  const target = [...res.scheduled, ...res.postponedPatients].find(p => p.id === patientId);
  if (!target) return;

  const ot = state.ots.find(o => o.id === target.assignedOT) || state.ots[0];
  if (ot.active) {
    state.completedSurgeries.push({
      ...ot.active,
      otId: ot.id,
      endTime: state.currentTime,
      score: calculatePriority(ot.active),
      status: "Completed"
    });
  }

  ot.active = {
    id: target.id,
    name: target.name,
    procedure: target.procedure,
    surgeon: target.surgeon,
    startTime: state.currentTime,
    endTime: state.currentTime + target.duration,
    duration: target.duration,
    urgency: target.urgency,
    fasting: target.fasting,
    bumpedBefore: target.bumpedBefore,
    delayed: false
  };
  ot.currentSurgery = `${target.procedure} (${target.name})`;
  ot.surgeon = target.surgeon;
  ot.freeAt = state.currentTime + target.duration;
  ot.progress = 15;
  state.patients = state.patients.filter(p => p.id !== target.id);
  latestDecisionMessage = `▶ Started ${target.name} (${target.procedure}) immediately in ${ot.id}.`;
  latestDecisionTone = "success";
  renderActiveView();
}

function cancelSurgery(patientId) {
  const p = state.patients.find(item => item.id === patientId);
  if (!p) return;
  state.patients = state.patients.filter(item => item.id !== patientId);
  latestDecisionMessage = `✕ Cancelled ${p.name} (${p.procedure}) and re-optimized remaining OT windows.`;
  latestDecisionTone = "info";
  renderActiveView();
}

function resetDemo() {
  state = JSON.parse(JSON.stringify(INITIAL_STATE));
  selectedTokenId = "P-101";
  mgmtVerdict = null;
  latestDecisionMessage = "All 3 Operating Theatres are running smoothly on schedule with 25-minute sterilization buffers.";
  latestDecisionTone = "info";
  captureBaselineWindows();
  renderActiveView();
}

// ==========================================
// NAVIGATION & LOGIN FLOW (VIEW 0 -> 1..4)
// ==========================================

function loginAs(role) {
  currentRole = role;
  const loginEl = document.getElementById("viewLogin");
  const appEl = document.getElementById("appShell");
  const desktopNav = document.getElementById("desktopNav");
  const bottomNav = document.getElementById("mobileBottomNav");
  const roleBadge = document.getElementById("roleBadge");

  if (loginEl) loginEl.hidden = true;
  if (appEl) appEl.hidden = false;

  if (role === "patient") {
    const tokenInput = document.getElementById("loginPatientToken");
    const typed = tokenInput ? tokenInput.value.trim().toUpperCase() : "";
    if (typed) selectedTokenId = typed;
    if (desktopNav) desktopNav.hidden = true;
    if (bottomNav) bottomNav.hidden = true;
    if (roleBadge) roleBadge.textContent = "Patient Portal";
    navigateTo("tracking");
  } else {
    if (desktopNav) desktopNav.hidden = false;
    if (bottomNav) bottomNav.hidden = false;
    if (roleBadge) roleBadge.textContent = "Doctor Command";
    navigateTo("dashboard");
  }
}

function logoutToLogin() {
  currentRole = null;
  const loginEl = document.getElementById("viewLogin");
  const appEl = document.getElementById("appShell");
  if (appEl) appEl.hidden = true;
  if (loginEl) loginEl.hidden = false;
}

function navigateTo(viewName) {
  currentView = viewName;
  const views = {
    dashboard: "viewDashboard",
    management: "viewManagement",
    schedule: "viewSchedule",
    tracking: "viewTracking"
  };

  Object.entries(views).forEach(([key, elId]) => {
    const el = document.getElementById(elId);
    if (el) el.hidden = key !== viewName;
  });

  document.querySelectorAll(".nav-pill, .bottom-nav-btn").forEach(btn => {
    btn.classList.toggle("is-active", btn.getAttribute("data-view") === viewName);
  });

  renderActiveView();
}

// ==========================================
// FORM & MODAL HANDLERS
// ==========================================

function updateMgmtScorePreview() {
  const duration = parseInt(document.getElementById("mgmtDuration")?.value, 10) || 60;
  const urgency = parseInt(document.getElementById("mgmtUrgency")?.value, 10) || 3;
  const fasting = parseInt(document.getElementById("mgmtFasting")?.value, 10) || 2;
  const el = document.getElementById("mgmtScorePreview");
  if (el) el.textContent = calculatePriority({ duration, urgency, fasting, bumpedBefore: 0 }).toFixed(1);
}

function handleMgmtFormSubmit(event) {
  event.preventDefault();
  const name = document.getElementById("mgmtName").value;
  const procedure = document.getElementById("mgmtProcedure").value;
  const surgeon = document.getElementById("mgmtSurgeon").value;
  const duration = document.getElementById("mgmtDuration").value;
  const urgency = document.getElementById("mgmtUrgency").value;
  const fasting = document.getElementById("mgmtFasting").value;

  if (!name.trim() || !procedure.trim()) return;
  addCustomPatient(name, procedure, surgeon, duration, urgency, fasting, "mgmt");
  event.target.reset();
  document.getElementById("mgmtDuration").value = "75";
  document.getElementById("mgmtUrgency").value = "7";
  document.getElementById("mgmtFasting").value = "7";
  updateMgmtScorePreview();
}

function setMasterFilter(filter) {
  masterFilter = filter;
  document.querySelectorAll(".filter-pill").forEach(btn => {
    btn.classList.toggle("is-active", btn.getAttribute("data-filter") === filter);
  });
  renderManagementView();
}

function openQuickAddModal() {
  const modal = document.getElementById("quickAddModal");
  if (!modal) return;
  modal.hidden = false;
  modal.setAttribute("aria-hidden", "false");
  updateQuickScorePreview();
  document.getElementById("quickName")?.focus();
}

function closeQuickAddModal() {
  const modal = document.getElementById("quickAddModal");
  if (!modal) return;
  modal.hidden = true;
  modal.setAttribute("aria-hidden", "true");
}

function updateQuickScorePreview() {
  const duration = parseInt(document.getElementById("quickDuration")?.value, 10) || 60;
  const urgency = parseInt(document.getElementById("quickUrgency")?.value, 10) || 3;
  const fasting = parseInt(document.getElementById("quickFasting")?.value, 10) || 2;
  const el = document.getElementById("quickScorePreview");
  if (el) el.textContent = calculatePriority({ duration, urgency, fasting, bumpedBefore: 0 }).toFixed(1);
}

function handleQuickAddSubmit(event) {
  event.preventDefault();
  const name = document.getElementById("quickName").value;
  const procedure = document.getElementById("quickProcedure").value;
  const surgeon = document.getElementById("quickSurgeon").value;
  const duration = document.getElementById("quickDuration").value;
  const urgency = document.getElementById("quickUrgency").value;
  const fasting = document.getElementById("quickFasting").value;

  if (!name.trim() || !procedure.trim()) return;
  addCustomPatient(name, procedure, surgeon, duration, urgency, fasting, "quick");
  event.target.reset();
  document.getElementById("quickDuration").value = "75";
  document.getElementById("quickUrgency").value = "7";
  document.getElementById("quickFasting").value = "7";
  closeQuickAddModal();
}

function handleTokenLookup(event) {
  event.preventDefault();
  const input = document.getElementById("trackingIdInput");
  if (!input) return;
  const val = input.value.trim().toUpperCase();
  if (val) {
    selectedTokenId = val;
    renderTrackingView();
  }
}

function selectTokenPill(tokenId) {
  selectedTokenId = tokenId;
  const input = document.getElementById("trackingIdInput");
  if (input) input.value = tokenId;
  renderTrackingView();
}

// ==========================================
// RENDERING VIEWS 1 – 4
// ==========================================

function renderClock() {
  const t = formatTime(state.currentTime);
  const c1 = document.getElementById("hospitalClock");
  const c2 = document.getElementById("mobileFrameClock");
  if (c1) c1.textContent = t;
  if (c2) c2.textContent = t;
}

function renderDashboardView() {
  const res = recalculateSchedule();

  const banner = document.getElementById("decisionBanner");
  const bannerText = document.getElementById("decisionText");
  if (banner && bannerText) {
    banner.className = `ai-banner ai-banner--${latestDecisionTone}`;
    bannerText.textContent = res.decision;
  }

  const activeOTs = state.ots.filter(o => Boolean(o.active));
  const totalCount = activeOTs.length + state.patients.length + state.completedSurgeries.length;
  const delayedActive = activeOTs.filter(o => o.active && o.active.delayed).length;
  const atRiskQueued = res.scheduled.filter(p => p.alertLevel === "AMBER").length;

  const setText = (id, val) => {
    const el = document.getElementById(id);
    if (el) el.textContent = String(val);
  };
  setText("kpiTotal", totalCount);
  setText("kpiActiveOTs", `${activeOTs.length}/${state.ots.length}`);
  setText("kpiAtRisk", delayedActive + atRiskQueued);
  setText("kpiPostponed", res.postponedPatients.length);

  // 3 Live OT Cards
  const grid = document.getElementById("dashboardOtGrid");
  if (grid) {
    grid.innerHTML = state.ots.map(ot => {
      const queue = res.scheduled.filter(p => p.assignedOT === ot.id);
      const nextPatient = queue[0];
      const isStandby = !ot.active;
      const freeLabel = isStandby ? "Free Now" : `Free ${formatTime(Math.max(state.currentTime, ot.freeAt))}`;

      const nextHtml = nextPatient
        ? `
          <div class="next-patient-card ${nextPatient.urgency >= 10 ? "next-patient-card--emergency" : ""}">
            <div class="next-top">
              <span class="table-primary">${escapeHtml(nextPatient.name)} (${escapeHtml(nextPatient.id)})</span>
              <span class="score-chip">Score ${nextPatient.score.toFixed(1)}</span>
            </div>
            <div class="table-sub">${escapeHtml(nextPatient.procedure)} · ${nextPatient.duration}m</div>
            <div class="next-top">
              <span class="table-sub">Window: <strong>${escapeHtml(nextPatient.expectedWindow)}</strong></span>
              <span class="status-badge ${nextPatient.urgency >= 10 ? "status-badge--coral" : nextPatient.alertLevel === "AMBER" ? "status-badge--amber" : "status-badge--mint"}">
                ${nextPatient.urgency >= 10 ? "Emergency" : escapeHtml(nextPatient.statusText)}
              </span>
            </div>
          </div>
        `
        : `<div class="next-patient-card"><span class="table-sub">No cases currently queued in ${escapeHtml(ot.id)}.</span></div>`;

      return `
        <article class="ot-card ot-card--${escapeHtml(ot.id)}">
          <div class="ot-strip">
            <h2 class="ot-name">${escapeHtml(ot.name)}</h2>
            <span class="ot-free-chip">${escapeHtml(freeLabel)}</span>
          </div>
          <div class="ot-active-box">
            <div class="ot-active-top">
              <span class="active-tag">${isStandby ? "● Ready" : ot.active.delayed ? "● Delayed (+45m)" : "● Running Now"}</span>
              <button type="button" class="complete-btn" ${isStandby ? "disabled" : ""} onclick="completeCurrentSurgery('${escapeHtml(ot.id)}')">
                ✓ Complete Surgery
              </button>
            </div>
            <h3 class="active-title">${escapeHtml(ot.currentSurgery)}</h3>
            <div class="active-meta">
              <span>${escapeHtml(ot.surgeon)}</span>
              <span>${isStandby ? "Standby" : `${ot.progress}%`}</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width: ${ot.progress}%"></div>
            </div>
          </div>
          <div class="ot-next-box">
            <div class="next-label">
              <span>Next in Queue</span>
              <span>${queue.length} waiting</span>
            </div>
            ${nextHtml}
          </div>
        </article>
      `;
    }).join("");
  }

  // Patients Affected / At-Risk Table
  const affected = [...res.postponedPatients, ...res.scheduled.filter(p => p.alertLevel === "AMBER" || p.shiftedMins !== 0 || p.otChanged || p.urgency >= 10)];
  const countPill = document.getElementById("affectedCountPill");
  if (countPill) countPill.textContent = `${affected.length} Affected`;

  const tbody = document.getElementById("affectedTableBody");
  if (tbody) {
    if (affected.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" class="table-empty-cell">✓ All patients are running on their baseline rolling windows with zero postponements.</td></tr>`;
    } else {
      tbody.innerHTML = affected.map(p => {
        const shiftLabel = p.shiftedMins > 0 ? `+${p.shiftedMins}m` : `${p.shiftedMins}m`;
        const badge = p.alertLevel === "RED"
          ? `<span class="status-badge status-badge--coral">Moved to Tomorrow 9:00 AM</span>`
          : p.urgency >= 10
            ? `<span class="status-badge status-badge--coral">Emergency Priority</span>`
            : p.alertLevel === "AMBER"
              ? `<span class="status-badge status-badge--amber">At Risk (Near 6 PM)</span>`
              : `<span class="status-badge status-badge--amber">Window Shifted (${shiftLabel})</span>`;

        return `
          <tr>
            <td><div class="table-primary">${escapeHtml(p.name)}</div><div class="table-sub">${escapeHtml(p.id)} · Score ${p.score.toFixed(1)}</div></td>
            <td><div>${escapeHtml(p.procedure)}</div><div class="table-sub">${p.duration}m · ${escapeHtml(p.surgeon)}</div></td>
            <td>${p.alertLevel === "RED" ? "Tomorrow AM" : escapeHtml(p.assignedOT)}</td>
            <td><strong>${p.alertLevel === "RED" ? "Tomorrow 9:00 AM" : escapeHtml(p.expectedWindow)}</strong></td>
            <td>${badge}</td>
            <td class="table-sub">${escapeHtml(p.prepGuidance)}</td>
          </tr>
        `;
      }).join("");
    }
  }
}

function renderManagementView() {
  updateMgmtScorePreview();
  const verdictEl = document.getElementById("mgmtVerdictBanner");
  if (verdictEl) {
    if (mgmtVerdict) {
      verdictEl.hidden = false;
      verdictEl.className = `verdict-banner verdict-banner--${mgmtVerdict.type}`;
      verdictEl.textContent = mgmtVerdict.text;
    } else {
      verdictEl.hidden = true;
    }
  }

  const res = recalculateSchedule();
  const query = (document.getElementById("masterSearchInput")?.value || "").trim().toLowerCase();

  const rows = [];
  state.ots.forEach(ot => {
    if (ot.active) {
      const b = getPriorityBreakdown(ot.active);
      rows.push({
        kind: "ACTIVE",
        id: ot.active.id,
        name: ot.active.name,
        procedure: ot.active.procedure,
        surgeon: ot.active.surgeon,
        duration: ot.active.duration,
        otId: ot.id,
        window: `${formatTime(ot.active.startTime)} – ${formatTime(ot.active.endTime)}`,
        statusLabel: ot.active.delayed ? "Delayed (Active)" : "In Surgery",
        badgeCls: ot.active.delayed ? "status-badge--amber" : "status-badge--blue",
        breakdown: b
      });
    }
  });

  res.scheduled.forEach(p => {
    const b = getPriorityBreakdown(p);
    rows.push({
      kind: "QUEUED",
      id: p.id,
      name: p.name,
      procedure: p.procedure,
      surgeon: p.surgeon,
      duration: p.duration,
      otId: `${p.assignedOT} (${p.queuePosition.split(" ")[0]})`,
      window: p.expectedWindow,
      statusLabel: p.urgency >= 10 ? "Emergency" : p.statusText,
      badgeCls: p.urgency >= 10 ? "status-badge--coral" : p.alertLevel === "AMBER" ? "status-badge--amber" : "status-badge--mint",
      breakdown: b
    });
  });

  res.postponedPatients.forEach(p => {
    const b = getPriorityBreakdown(p);
    rows.push({
      kind: "POSTPONED",
      id: p.id,
      name: p.name,
      procedure: p.procedure,
      surgeon: p.surgeon,
      duration: p.duration,
      otId: "Tomorrow 9:00 AM",
      window: "Tomorrow 9:00 AM",
      statusLabel: "Postponed",
      badgeCls: "status-badge--coral",
      breakdown: b
    });
  });

  state.completedSurgeries.forEach(c => {
    const b = getPriorityBreakdown(c);
    rows.push({
      kind: "COMPLETED",
      id: c.id,
      name: c.name,
      procedure: c.procedure,
      surgeon: c.surgeon,
      duration: c.duration,
      otId: c.otId,
      window: `${formatTime(c.startTime)} – ${formatTime(c.endTime)}`,
      statusLabel: "Completed",
      badgeCls: "status-badge--mint",
      breakdown: b
    });
  });

  const filtered = rows.filter(r => {
    const matchesFilter = masterFilter === "ALL" || r.kind === masterFilter;
    const matchesQuery = !query || `${r.id} ${r.name} ${r.procedure} ${r.surgeon} ${r.otId}`.toLowerCase().includes(query);
    return matchesFilter && matchesQuery;
  });

  const tbody = document.getElementById("masterTableBody");
  if (!tbody) return;

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="6" class="table-empty-cell">No surgeries match the current filter.</td></tr>`;
    return;
  }

  tbody.innerHTML = filtered.map(r => {
    let actions = `<span class="table-sub">—</span>`;
    if (r.kind === "ACTIVE") {
      actions = `<div class="row-actions"><button type="button" class="mini-action-btn mini-action-btn--complete" onclick="completeCurrentSurgery('${escapeHtml(r.otId)}')">Complete</button></div>`;
    } else if (r.kind === "QUEUED" || r.kind === "POSTPONED") {
      actions = `
        <div class="row-actions">
          <button type="button" class="mini-action-btn mini-action-btn--start" onclick="startSurgeryNow('${escapeHtml(r.id)}')">Start</button>
          <button type="button" class="mini-action-btn mini-action-btn--cancel" onclick="cancelSurgery('${escapeHtml(r.id)}')">Cancel</button>
        </div>
      `;
    }

    return `
      <tr>
        <td><div class="table-primary">${escapeHtml(r.name)}</div><div class="table-sub">${escapeHtml(r.id)}</div></td>
        <td><div>${escapeHtml(r.procedure)}</div><div class="table-sub">${escapeHtml(r.surgeon)} · ${r.duration}m</div></td>
        <td>
          <span class="score-chip">Score ${r.breakdown.total.toFixed(1)}</span>
          <div class="score-formula-mini">U:+${r.breakdown.urgencyPts} · F:+${r.breakdown.fastingPts} · H:+${r.breakdown.historyPts} · R:-${r.breakdown.riskPenalty}</div>
        </td>
        <td>
          <div class="table-primary">${escapeHtml(r.otId)}</div>
          <span class="status-badge ${r.badgeCls}">${escapeHtml(r.statusLabel)}</span>
        </td>
        <td><strong>${escapeHtml(r.window)}</strong></td>
        <td>${actions}</td>
      </tr>
    `;
  }).join("");
}

function renderScheduleView() {
  const res = recalculateSchedule();
  const maxEnd = Math.max(
    CUTOFF_TIME,
    ...state.ots.map(o => o.freeAt),
    ...res.scheduled.map(p => p.endTime)
  );
  const totalSpan = Math.max(540, maxEnd - SHIFT_START);
  const toPct = mins => Math.max(0, Math.min(100, ((mins - SHIFT_START) / totalSpan) * 100));
  const widthPct = (start, end) => Math.max(1.5, toPct(end) - toPct(start));

  const hours = [];
  for (let m = SHIFT_START; m <= SHIFT_START + totalSpan; m += 60) {
    hours.push(`<span class="gantt-hour-mark" style="left: ${toPct(m)}%">${formatTime(m)}</span>`);
  }

  const nowLeft = toPct(state.currentTime);
  const cutoffLeft = toPct(CUTOFF_TIME);

  const lanesHtml = state.ots.map(ot => {
    const blocks = [];

    // Completed in this OT
    state.completedSurgeries
      .filter(c => c.otId === ot.id)
      .forEach(c => {
        blocks.push(`<div class="gantt-block gantt-block--completed" style="left:${toPct(c.startTime)}%;width:${widthPct(c.startTime, c.endTime)}%" title="${escapeHtml(c.name)} · ${escapeHtml(c.procedure)}">${escapeHtml(c.procedure)}</div>`);
        blocks.push(`<div class="gantt-buffer" style="left:${toPct(c.endTime)}%;width:${widthPct(c.endTime, c.endTime + TURNOVER_BUFFER)}%" title="25m Sterilization"></div>`);
      });

    // Active surgery
    if (ot.active) {
      const cls = ot.active.delayed ? "gantt-block--amber" : ot.active.urgency >= 10 ? "gantt-block--coral" : "gantt-block--running";
      blocks.push(`<div class="gantt-block ${cls}" style="left:${toPct(ot.active.startTime)}%;width:${widthPct(ot.active.startTime, ot.active.endTime)}%" title="${escapeHtml(ot.active.name)} (${formatTime(ot.active.startTime)}–${formatTime(ot.active.endTime)})">${escapeHtml(ot.active.procedure)}</div>`);
    }

    // Queued surgeries
    res.scheduled
      .filter(p => p.assignedOT === ot.id)
      .forEach(p => {
        const surgEnd = p.startTime + p.duration;
        const cls = p.urgency >= 10 ? "gantt-block--coral" : p.alertLevel === "AMBER" ? "gantt-block--amber" : ot.id === "OT-3" ? "gantt-block--teal" : "gantt-block--queued";
        blocks.push(`<div class="gantt-block ${cls}" style="left:${toPct(p.startTime)}%;width:${widthPct(p.startTime, surgEnd)}%" title="${escapeHtml(p.name)} · ${escapeHtml(p.expectedWindow)}">${escapeHtml(p.name)}</div>`);
        blocks.push(`<div class="gantt-buffer" style="left:${toPct(surgEnd)}%;width:${widthPct(surgEnd, p.endTime)}%" title="25m Sterilization Buffer"></div>`);
      });

    return `
      <div class="gantt-row">
        <div class="gantt-room-label">${escapeHtml(ot.name)}</div>
        <div class="gantt-lane">
          <div class="gantt-cutoff-line" style="left: ${cutoffLeft}%; right: auto;" title="6:00 PM Shift Cutoff"></div>
          <div class="gantt-now-line" style="left: ${nowLeft}%"><span class="gantt-now-tag">NOW</span></div>
          ${blocks.join("")}
        </div>
      </div>
    `;
  }).join("");

  const ganttEl = document.getElementById("ganttChart");
  if (ganttEl) {
    ganttEl.innerHTML = `
      <div class="gantt-canvas">
        <div class="gantt-axis"><div></div><div class="gantt-hours">${hours.join("")}</div></div>
        <div class="gantt-tracks">${lanesHtml}</div>
      </div>
    `;
  }

  // Room-by-Room Detailed Breakdown
  const breakdownEl = document.getElementById("roomBreakdownGrid");
  if (breakdownEl) {
    breakdownEl.innerHTML = state.ots.map(ot => {
      const items = [];
      state.completedSurgeries.filter(c => c.otId === ot.id).forEach(c => {
        items.push({ title: c.name, sub: c.procedure, time: `${formatTime(c.startTime)} – ${formatTime(c.endTime)}`, badge: `<span class="status-badge status-badge--mint">Completed</span>` });
      });
      if (ot.active) {
        items.push({ title: ot.active.name, sub: ot.active.procedure, time: `${formatTime(ot.active.startTime)} – ${formatTime(ot.active.endTime)}`, badge: `<span class="status-badge ${ot.active.delayed ? "status-badge--amber" : "status-badge--blue"}">Running</span>` });
      }
      res.scheduled.filter(p => p.assignedOT === ot.id).forEach(p => {
        items.push({
          title: `${p.queuePosition.split(" ")[0]} · ${p.name}`,
          sub: `${p.procedure} (${p.duration}m + ${TURNOVER_BUFFER}m clean)`,
          time: p.expectedWindow,
          badge: `<span class="status-badge ${p.urgency >= 10 ? "status-badge--coral" : p.alertLevel === "AMBER" ? "status-badge--amber" : "status-badge--mint"}">${p.urgency >= 10 ? "Emergency" : p.statusText}</span>`
        });
      });

      return `
        <article class="room-detail-card">
          <div class="section-head" style="margin-bottom:4px">
            <h3 class="section-title">${escapeHtml(ot.name)}</h3>
            <span class="table-sub">${escapeHtml(ot.surgeon)}</span>
          </div>
          <div class="room-detail-list">
            ${items.length === 0 ? `<div class="table-sub">No surgeries scheduled in ${escapeHtml(ot.id)}.</div>` : items.map(it => `
              <div class="room-detail-item">
                <div>
                  <div class="table-primary">${escapeHtml(it.title)}</div>
                  <div class="table-sub">${escapeHtml(it.sub)} · <strong>${escapeHtml(it.time)}</strong></div>
                </div>
                ${it.badge}
              </div>
            `).join("")}
          </div>
        </article>
      `;
    }).join("");
  }
}

function renderTrackingView() {
  const res = recalculateSchedule();
  const allKnown = [
    ...res.scheduled.map(p => ({ ...p, trackKind: "QUEUED" })),
    ...res.postponedPatients.map(p => ({ ...p, trackKind: "POSTPONED" })),
    ...state.ots.filter(o => o.active).map(o => ({ ...o.active, otId: o.id, trackKind: "ACTIVE" })),
    ...state.completedSurgeries.map(c => ({ ...c, trackKind: "COMPLETED" }))
  ];

  // Quick Demo Token Pills
  const pillsEl = document.getElementById("quickTokenPills");
  const emg = allKnown.find(x => x.id.startsWith("EMG-"));
  const quickIds = ["P-101", "P-102", "P-104"];
  if (emg) quickIds.push(emg.id);
  if (!quickIds.includes(selectedTokenId) && allKnown.some(x => x.id === selectedTokenId)) {
    quickIds.push(selectedTokenId);
  }

  if (pillsEl) {
    pillsEl.innerHTML = quickIds.map(id => `
      <button type="button" class="token-pill ${selectedTokenId === id ? "is-active" : ""}" onclick="selectTokenPill('${escapeHtml(id)}')">
        ${escapeHtml(id)}
      </button>
    `).join("");
  }

  const inputEl = document.getElementById("trackingIdInput");
  if (inputEl && !inputEl.value) inputEl.value = selectedTokenId;

  const phoneCard = document.getElementById("trackingPhoneCard");
  if (!phoneCard) return;

  const record = allKnown.find(x => x.id.toUpperCase() === selectedTokenId.toUpperCase());
  if (!record) {
    phoneCard.innerHTML = `
      <div>
        <h3 class="section-title">Token "${escapeHtml(selectedTokenId)}" Not Found</h3>
        <p class="section-sub">Try P-101, P-102, P-104, or trigger an Emergency on the Dashboard.</p>
      </div>
    `;
    return;
  }

  let badgeCls = "status-badge--mint";
  let guideCls = "phone-guidance-box--mint";
  let statusTitle = record.statusText || "On Schedule";
  let queuePos = record.queuePosition || "In Queue";
  let windowStr = record.expectedWindow || "—";
  let guidance = record.prepGuidance || "";

  if (record.trackKind === "POSTPONED") {
    badgeCls = "status-badge--coral";
    guideCls = "phone-guidance-box--coral";
    statusTitle = "Moved to Tomorrow 9:00 AM";
    queuePos = "Tomorrow 9:00 AM (Priority #1)";
    windowStr = "Tomorrow 9:00 AM";
  } else if (record.trackKind === "ACTIVE") {
    badgeCls = "status-badge--blue";
    guideCls = "phone-guidance-box--mint";
    statusTitle = "In Surgery Now";
    queuePos = `In ${record.otId} Now`;
    windowStr = `${formatTime(record.startTime)} – ${formatTime(record.endTime)}`;
    guidance = "Your loved one is currently with the surgical team. Family updates will post as soon as the procedure finishes.";
  } else if (record.trackKind === "COMPLETED") {
    badgeCls = "status-badge--mint";
    guideCls = "phone-guidance-box--mint";
    statusTitle = "Completed";
    queuePos = `Completed in ${record.otId}`;
    windowStr = `${formatTime(record.startTime)} – ${formatTime(record.endTime)}`;
    guidance = "Surgery completed smoothly. Please check with the Recovery Bay desk for visitation.";
  } else if (record.alertLevel === "AMBER") {
    badgeCls = "status-badge--amber";
    guideCls = "phone-guidance-box--amber";
  }

  phoneCard.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;">
      <div>
        <h3 class="section-title">${escapeHtml(record.name)}</h3>
        <p class="section-sub">${escapeHtml(record.id)} · ${escapeHtml(record.procedure)}</p>
      </div>
      <span class="status-badge ${badgeCls}">${escapeHtml(statusTitle)}</span>
    </div>

    <div class="phone-stat-box">
      <span class="phone-stat-label">Queue Position</span>
      <div class="phone-stat-val">${escapeHtml(queuePos)}</div>
    </div>

    <div class="phone-stat-box">
      <span class="phone-stat-label">Rolling Expected Start Window</span>
      <div class="phone-stat-val">${escapeHtml(windowStr)}</div>
    </div>

    <div class="phone-guidance-box ${guideCls}">
      <strong style="display:block;margin-bottom:4px;">Fasting &amp; Prep Guidance</strong>
      <span>${escapeHtml(guidance)}</span>
    </div>
  `;
}

function renderActiveView() {
  renderClock();
  if (currentView === "dashboard") renderDashboardView();
  else if (currentView === "management") renderManagementView();
  else if (currentView === "schedule") renderScheduleView();
  else if (currentView === "tracking") renderTrackingView();
}

// Modal close listeners
document.addEventListener("keydown", e => {
  if (e.key === "Escape") closeQuickAddModal();
});

document.addEventListener("click", e => {
  const modal = document.getElementById("quickAddModal");
  if (modal && !modal.hidden && e.target === modal) {
    closeQuickAddModal();
  }
});

// Initialize baseline on load
document.addEventListener("DOMContentLoaded", () => {
  captureBaselineWindows();
  renderClock();
});