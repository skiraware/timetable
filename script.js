// CONFIGURATION
const START_HOUR = 0;
const END_HOUR = 24;
const TOTAL_HOURS = 24;
const PIXELS_PER_HOUR = 120;
const SNAP_MINUTES = 5;
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// STATE
let myEvents = [];
let lastHoveredGrid = null;
let selectedEventIds = new Set();
let chartInstance = null;

// HISTORY (Undo/Redo)
const historyStack = [];
const redoStack = [];
const MAX_HISTORY = 50;

document.addEventListener("DOMContentLoaded", () => {
  initGrid();
  loadData();
  setupTemplateDraggables();
  setupButtons();
  setupInteractions();
  setupTrashZone();

  setInterval(updateCurrentTimeLine, 60000);
  updateCurrentTimeLine();
});

// --- DATA & HISTORY ---
function pushHistory() {
  // Deep clone current state
  historyStack.push(JSON.stringify(myEvents));
  if (historyStack.length > MAX_HISTORY) historyStack.shift();
  // Clear redo stack on new action
  redoStack.length = 0;
}

function undo() {
  if (historyStack.length === 0) return;
  const currentState = JSON.stringify(myEvents);
  redoStack.push(currentState);

  const prevState = historyStack.pop();
  myEvents = JSON.parse(prevState);
  saveData(false); // false = don't push history again
  renderEvents();
  showToast("Undo Successful");
}

function redo() {
  if (redoStack.length === 0) return;
  const currentState = JSON.stringify(myEvents);
  historyStack.push(currentState);

  const nextState = redoStack.pop();
  myEvents = JSON.parse(nextState);
  saveData(false);
  renderEvents();
  showToast("Redo Successful");
}

async function loadData() {
  const stored = localStorage.getItem("myTimetableEvents");
  if (stored) {
    myEvents = JSON.parse(stored);
    renderEvents();
  } else {
    try {
      const response = await fetch("schedule.json");
      if (response.ok) {
        const data = await response.json();
        myEvents = data.map((e) => ({
          ...e,
          category: e.category || "academic",
        }));
        saveData(true); // Initial save pushes history
        renderEvents();
      }
    } catch (err) {
      myEvents = [];
      renderEvents();
    }
  }
}

function saveData(recordHistory = true) {
  if (recordHistory) {
    // We push the *previous* state to history right before saving new one?
    // Actually, best practice is to push BEFORE mutation.
    // But since we often call saveData() AFTER mutation in this code structure,
    // we'll adopt a strategy: explicit calls to pushHistory() before mutation points.
    // For simplicity in this refactor, we'll assume pushHistory was called manually before changes.
    // However, to make it robust without rewriting all logic:
    // We can't auto-push here because myEvents is already mutated.
  }
  localStorage.setItem("myTimetableEvents", JSON.stringify(myEvents));
  updateStats();
}

// --- GRID GENERATION ---
function initGrid() {
  const timeCol = document.getElementById("time-markers");
  const daysContainer = document.getElementById("days-grid");
  const scrollContainer = document.getElementById("timetable-scroll");

  scrollContainer.style.height = `${TOTAL_HOURS * PIXELS_PER_HOUR + 60}px`;

  for (let h = START_HOUR; h < END_HOUR; h++) {
    const div = document.createElement("div");
    div.className = "time-marker";
    div.textContent = `${h}:00`;
    div.style.height = `${PIXELS_PER_HOUR}px`;
    timeCol.appendChild(div);
  }

  DAYS.forEach((day) => {
    const col = document.createElement("div");
    col.className = "day-column";
    col.dataset.day = day;
    col.style.height = `${TOTAL_HOURS * PIXELS_PER_HOUR + 40}px`;

    const header = document.createElement("div");
    header.className = "day-header";
    header.textContent = day;
    col.appendChild(header);

    for (let h = START_HOUR; h < END_HOUR; h++) {
      const line = document.createElement("div");
      line.className = "hour-grid-line";
      line.style.height = `${PIXELS_PER_HOUR}px`;
      col.appendChild(line);
    }

    col.addEventListener("dragover", handleDragOver);
    col.addEventListener("dragleave", handleDragLeave);
    col.addEventListener("drop", handleDrop);

    col.addEventListener("mousemove", (e) => {
      const rect = col.getBoundingClientRect();
      const relY = e.clientY - rect.top - 40;
      const mins = (relY / PIXELS_PER_HOUR) * 60;
      const totalMins = START_HOUR * 60 + mins;
      const snapped = Math.round(totalMins / SNAP_MINUTES) * SNAP_MINUTES;
      lastHoveredGrid = { day: day, mins: snapped };
    });

    daysContainer.appendChild(col);
  });
}

function updateCurrentTimeLine() {
  document.querySelectorAll(".current-time-line").forEach((el) => el.remove());
  const now = new Date();
  const dayMap = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const todayStr = dayMap[now.getDay()];
  const col = document.querySelector(`.day-column[data-day="${todayStr}"]`);
  if (!col) return;
  const currentMins = now.getHours() * 60 + now.getMinutes();
  const topPx = currentMins * (PIXELS_PER_HOUR / 60) + 40;
  const line = document.createElement("div");
  line.className = "current-time-line";
  line.style.top = `${topPx}px`;
  col.appendChild(line);
}

// --- RENDERING ---
function renderEvents() {
  document.querySelectorAll(".event-card").forEach((e) => e.remove());

  myEvents.forEach((evt) => {
    const startMins = getMinutesFromTime(evt.start);
    const endMins = getMinutesFromTime(evt.end);

    if (endMins < startMins) {
      renderSingleCard(evt, evt.day, startMins, 24 * 60, true);
      const nextDayIndex = (DAYS.indexOf(evt.day) + 1) % 7;
      const nextDay = DAYS[nextDayIndex];
      renderSingleCard(evt, nextDay, 0, endMins, true);
    } else {
      renderSingleCard(evt, evt.day, startMins, endMins, false);
    }
  });
  updateStats();
}

function renderSingleCard(evt, day, sMins, eMins, isCircular) {
  const col = document.querySelector(`.day-column[data-day="${day}"]`);
  if (!col) return;

  const topOffset = sMins * (PIXELS_PER_HOUR / 60);
  const height = (eMins - sMins) * (PIXELS_PER_HOUR / 60);

  const card = document.createElement("div");

  // VARIETY COLORS (Consistent Hashing)
  let colorClass = "";
  if (evt.code) colorClass = getColorClass(evt.code);
  else colorClass = `cat-${evt.category || "life"}`;

  card.className = `event-card ${colorClass}`;
  if (selectedEventIds.has(evt.id)) card.classList.add("selected");

  card.draggable = true;
  card.id = `evt-${evt.id}-${day}`;
  card.style.top = `${topOffset + 40}px`;
  card.style.height = `${Math.max(height, 20)}px`;

  const typeLabel =
    evt.type && evt.type !== "custom" ? `(${evt.type.toUpperCase()})` : "";
  const locLabel = evt.loc ? `@ ${evt.loc}` : "";

  card.innerHTML = `
        <span class="event-title">${evt.code} ${typeLabel}</span>
        <span class="event-meta">${locLabel}</span>
        <span class="event-meta">${evt.start} - ${evt.end}</span>
    `;

  if (!isCircular) {
    const handle = document.createElement("div");
    handle.className = "resize-handle";
    card.appendChild(handle);
    handle.addEventListener("mousedown", (e) => initResize(e, evt, card));
  }

  // Drag
  card.addEventListener("dragstart", (e) => {
    e.stopPropagation();

    if (!selectedEventIds.has(evt.id)) {
      selectedEventIds.clear();
      selectedEventIds.add(evt.id);
      renderEvents();
    }

    e.dataTransfer.effectAllowed = "move";
    const leadStartMins = getMinutesFromTime(evt.start);

    const payload = {
      origin: "existing",
      leadId: evt.id,
      leadStartMins: leadStartMins,
      day: evt.day,
    };
    e.dataTransfer.setData("application/json", JSON.stringify(payload));
  });

  // Select
  card.addEventListener("click", (e) => {
    e.stopPropagation();
    if (e.metaKey || e.ctrlKey) {
      if (selectedEventIds.has(evt.id)) selectedEventIds.delete(evt.id);
      else selectedEventIds.add(evt.id);
    } else {
      selectedEventIds.clear();
      selectedEventIds.add(evt.id);
    }
    renderEvents();
  });

  card.addEventListener("dblclick", (e) => {
    e.stopPropagation();
    openEditModal(evt);
  });

  col.appendChild(card);
}

// --- INTERACTIONS (Key, Paste, Delete, Undo) ---
function setupInteractions() {
  document.addEventListener("keydown", (e) => {
    // UNDO / REDO
    if ((e.metaKey || e.ctrlKey) && e.key === "z") {
      e.preventDefault();
      if (e.shiftKey) redo();
      else undo();
      return;
    }

    // DELETE
    if ((e.metaKey || e.ctrlKey) && e.key === "d") {
      e.preventDefault();
      if (selectedEventIds.size > 0) {
        if (confirm(`Delete ${selectedEventIds.size} selected events?`)) {
          pushHistory(); // Record state
          myEvents = myEvents.filter((ev) => !selectedEventIds.has(ev.id));
          selectedEventIds.clear();
          saveData(false);
          renderEvents();
          showToast("Events Deleted!");
        }
      }
    }

    // COPY
    if ((e.metaKey || e.ctrlKey) && e.key === "c") {
      if (selectedEventIds.size > 0) {
        const eventsToCopy = myEvents.filter((ev) =>
          selectedEventIds.has(ev.id)
        );
        navigator.clipboard.writeText(JSON.stringify(eventsToCopy));
        showToast(`${eventsToCopy.length} Events Copied!`);
      }
    }

    // PASTE
    if ((e.metaKey || e.ctrlKey) && e.key === "v") {
      if (lastHoveredGrid) {
        navigator.clipboard.readText().then((text) => {
          try {
            const copiedEvts = JSON.parse(text);
            if (!Array.isArray(copiedEvts)) return;

            pushHistory(); // Record state

            const anchorEvt = copiedEvts[0];
            const anchorStartMins = getMinutesFromTime(anchorEvt.start);
            const targetStartMins = lastHoveredGrid.mins;
            const deltaMins = targetStartMins - anchorStartMins;

            copiedEvts.forEach((ev) => {
              const origStart = getMinutesFromTime(ev.start);
              const origEnd = getMinutesFromTime(ev.end);
              const dur = origEnd - origStart;

              let newStartMins = origStart + deltaMins;
              let newEndMins = newStartMins + dur;

              while (newStartMins >= 24 * 60) newStartMins -= 24 * 60;
              while (newEndMins >= 24 * 60) newEndMins -= 24 * 60;

              myEvents.push({
                ...ev,
                id: Date.now() + Math.random(),
                day: lastHoveredGrid.day,
                start: minsToTimeStr(newStartMins),
                end: minsToTimeStr(newEndMins),
              });
            });
            saveData(false);
            renderEvents();
            showToast("Events Pasted!");
          } catch (err) {
            console.log(err);
          }
        });
      }
    }
  });

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".event-card")) {
      selectedEventIds.clear();
      renderEvents();
    }
  });
}

function showToast(msg) {
  const toast = document.getElementById("toast-container");
  const text = document.getElementById("copy-toast");
  text.innerHTML = `<i class="fas fa-check-circle"></i> ${msg}`;
  toast.classList.add("active");
  setTimeout(() => toast.classList.remove("active"), 3000);
}

// --- STATS (Pie Chart: Categorized) ---
function updateStats() {
  const statsContainer = document.getElementById("stats-container");
  statsContainer.innerHTML = "";

  // Aggregate by CATEGORY mainly, but also keep course breakdown for text
  let categoryBreakdown = {}; // { academic: 120, sport: 60 ... }
  let detailedBreakdown = {}; // { CSCI3150: 60 ... }

  myEvents.forEach((e) => {
    let key = e.code || e.type || "Misc";
    key = key.replace(/[\u{1F600}-\u{1F6FF}]/gu, "").trim();
    let cat = e.category || "life";

    let start = getMinutesFromTime(e.start);
    let end = getMinutesFromTime(e.end);
    let duration = end - start;
    if (duration < 0) duration += 24 * 60;

    // Pie Data
    if (!categoryBreakdown[cat]) categoryBreakdown[cat] = 0;
    categoryBreakdown[cat] += duration;

    // Text Data
    if (!detailedBreakdown[key])
      detailedBreakdown[key] = { duration: 0, cat: cat };
    detailedBreakdown[key].duration += duration;
  });

  // Render Text Stats
  Object.keys(detailedBreakdown).forEach((key) => {
    const item = detailedBreakdown[key];
    let c = "#ccc";
    if (item.cat === "academic") c = "#3498db";
    if (item.cat === "sport") c = "#2ecc71";
    if (item.cat === "life") c = "#f39c12";
    if (item.cat === "meal") c = "#e74c3c";

    const div = document.createElement("div");
    div.className = "stat-box";
    div.innerHTML = `
            <div>
                <span class="stat-label">${key}</span>
                <span class="stat-value" style="color:${c}">${minsToHrs(
      item.duration
    )}</span>
            </div>
        `;
    statsContainer.appendChild(div);
  });

  // Render Pie Chart (Aggregated Categories)
  const ctx = document.getElementById("statsChart").getContext("2d");
  if (chartInstance) chartInstance.destroy();

  // Prepare Chart Data
  const catLabels = Object.keys(categoryBreakdown).map((c) => c.toUpperCase());
  const catData = Object.values(categoryBreakdown).map((v) =>
    (v / 60).toFixed(1)
  ); // Hours
  const catColors = Object.keys(categoryBreakdown).map((c) => {
    if (c === "academic") return "#3498db";
    if (c === "sport") return "#2ecc71";
    if (c === "life") return "#f39c12";
    if (c === "meal") return "#e74c3c";
    return "#95a5a6";
  });

  chartInstance = new Chart(ctx, {
    type: "doughnut",
    data: {
      labels: catLabels,
      datasets: [
        {
          data: catData,
          backgroundColor: catColors,
          borderWidth: 0,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { position: "right", labels: { color: "#ccc" } },
      },
    },
  });
}

// --- RESIZE (Multi Select Enabled) ---
function initResize(e, evt, cardElement) {
  e.stopPropagation();
  e.preventDefault();
  pushHistory(); // Record state before resize starts

  const startY = e.clientY;
  const startHeight = parseFloat(getComputedStyle(cardElement).height);
  const startMins = getMinutesFromTime(evt.start);

  // If resizing one, select it (if not already part of selection)
  if (!selectedEventIds.has(evt.id)) {
    selectedEventIds.clear();
    selectedEventIds.add(evt.id);
    renderEvents();
  }

  function onMouseMove(moveEvent) {
    const dy = moveEvent.clientY - startY;
    // Visual feedback only for the main card being dragged
    if (startHeight + dy > 20)
      cardElement.style.height = `${startHeight + dy}px`;
  }

  function onMouseUp(upEvent) {
    window.removeEventListener("mousemove", onMouseMove);
    window.removeEventListener("mouseup", onMouseUp);

    const dy = upEvent.clientY - startY;
    const addedHeight = Math.max(startHeight + dy, 20) - startHeight;
    const addedMins = (addedHeight / PIXELS_PER_HOUR) * 60;

    // Apply resize to ALL selected events
    selectedEventIds.forEach((id) => {
      const ev = myEvents.find((event) => event.id === id);
      if (ev) {
        const s = getMinutesFromTime(ev.start);
        const oldE = getMinutesFromTime(ev.end);
        // Calculate new end based on added pixels
        let newE = oldE + addedMins;
        // Snap
        newE = Math.round(newE / SNAP_MINUTES) * SNAP_MINUTES;
        if (newE >= 24 * 60) newE -= 24 * 60;

        ev.end = minsToTimeStr(newE);
      }
    });

    saveData(false);
    renderEvents();
  }
  window.addEventListener("mousemove", onMouseMove);
  window.addEventListener("mouseup", onMouseUp);
}

// --- DROP (Auto-Snap Logic) ---
function handleDrop(e) {
  e.preventDefault();
  this.classList.remove("drop-target");
  const col = e.currentTarget;
  if (!col.classList.contains("day-column")) return;

  const rawData = e.dataTransfer.getData("application/json");
  if (!rawData) return;
  const data = JSON.parse(rawData);

  pushHistory(); // Record state

  const rect = col.getBoundingClientRect();
  const relativeY = e.clientY - rect.top - 40;
  const minsFromGridStart = (relativeY / PIXELS_PER_HOUR) * 60;

  // Initial Snap
  let dropTimeMins =
    Math.round(minsFromGridStart / SNAP_MINUTES) * SNAP_MINUTES;
  const newDay = col.dataset.day;

  // --- AUTO SNAP TO ADJACENT / GAP ---
  // Look for events on the same day
  const dayEvents = myEvents.filter(
    (e) => e.day === newDay && (!data.leadId || e.id !== data.leadId)
  ); // Ignore self if moving

  // Find closest boundary within tolerance (e.g. 15 mins)
  const SNAP_TOLERANCE = 15;
  let bestSnap = dropTimeMins;
  let minDiff = Infinity;

  dayEvents.forEach((ev) => {
    const end = getMinutesFromTime(ev.end);
    const diff = Math.abs(dropTimeMins - end);
    if (diff < SNAP_TOLERANCE && diff < minDiff) {
      bestSnap = end;
      minDiff = diff;
    }
  });

  // Also check Day Start (0)
  if (
    Math.abs(dropTimeMins - 0) < SNAP_TOLERANCE &&
    Math.abs(dropTimeMins - 0) < minDiff
  ) {
    bestSnap = 0;
  }

  dropTimeMins = bestSnap; // Apply advanced snap

  // --- MULTI MOVE LOGIC ---
  if (data.origin === "existing") {
    const deltaMins = dropTimeMins - data.leadStartMins;

    const leadEvt = myEvents.find((ev) => ev.id === data.leadId);
    if (!leadEvt) return;

    const oldDayIdx = DAYS.indexOf(leadEvt.day);
    const newDayIdx = DAYS.indexOf(newDay);
    const dayDiff = newDayIdx - oldDayIdx;

    const idsToMove =
      selectedEventIds.size > 0 ? Array.from(selectedEventIds) : [data.leadId];

    idsToMove.forEach((id) => {
      const ev = myEvents.find((e) => e.id === id);
      if (ev) {
        const oldStart = getMinutesFromTime(ev.start);
        const oldEnd = getMinutesFromTime(ev.end);
        const dur = oldEnd - oldStart;

        let newStart = oldStart + deltaMins;
        while (newStart < 0) newStart += 24 * 60;
        while (newStart >= 24 * 60) newStart -= 24 * 60;

        let newEnd = newStart + dur;
        while (newEnd >= 24 * 60) newEnd -= 24 * 60;

        ev.start = minsToTimeStr(newStart);
        ev.end = minsToTimeStr(newEnd);

        let currentDayIdx = DAYS.indexOf(ev.day);
        let targetDayIdx = currentDayIdx + dayDiff;
        if (targetDayIdx < 0) targetDayIdx += 7;
        if (targetDayIdx >= 7) targetDayIdx %= 7;
        ev.day = DAYS[targetDayIdx];
      }
    });
  } else {
    // Template Drop
    let code = data.title;
    let dur = data.duration || 60;

    // Auto Fit Gap Logic: Check if there is an event soon after drop
    // If dropTime + duration overlaps next event, shrink duration to fit?
    // OR better: if next event starts within (duration + 15m), snap END to next event start.

    // Find next event start time
    let nextEventStart = 24 * 60; // Default end of day
    dayEvents.forEach((ev) => {
      const s = getMinutesFromTime(ev.start);
      if (s > dropTimeMins && s < nextEventStart) {
        nextEventStart = s;
      }
    });

    // If defined duration fits, keep it.
    // If it barely overlaps or leaves tiny gap (<15m), SNAP end to next event
    if (
      dropTimeMins + dur > nextEventStart ||
      nextEventStart - (dropTimeMins + dur) < 15
    ) {
      // Only resize if the resulting duration is reasonable (>15m)
      if (nextEventStart - dropTimeMins >= 15) {
        dur = nextEventStart - dropTimeMins;
      }
    }

    if (data.type === "study") {
      const input = prompt(
        "Enter Course Code for Study (e.g. CSCI 3150):",
        "CSCI 3150"
      );
      if (input) code = input;
    }

    code = code
      .replace(/[\u{1F600}-\u{1F6FF}]/gu, "")
      .replace(/\(.*\)$/, "")
      .trim();

    let endMins = dropTimeMins + dur;
    if (endMins >= 24 * 60) endMins -= 24 * 60;

    myEvents.push({
      id: Date.now(),
      code: code,
      type: data.type,
      day: newDay,
      start: minsToTimeStr(dropTimeMins),
      end: minsToTimeStr(endMins),
      category: data.category,
    });
  }
  saveData(false);
  renderEvents();
}

// --- BOILERPLATE HELPERS ---
function setupButtons() {
  document.getElementById("btn-export").onclick = () => {
    const dataStr =
      "data:text/json;charset=utf-8," +
      encodeURIComponent(JSON.stringify(myEvents, null, 2));
    const anchor = document.createElement("a");
    anchor.href = dataStr;
    anchor.download = "schedule_pro.json";
    anchor.click();
  };

  document.querySelectorAll(".icon-option").forEach((opt) => {
    opt.addEventListener("click", () => {
      document
        .querySelectorAll(".icon-option")
        .forEach((o) => o.classList.remove("selected"));
      opt.classList.add("selected");
      document.getElementById("tpl-icon").value = opt.dataset.icon;
    });
  });

  document.querySelectorAll(".dur-preset").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.getElementById("tpl-duration").value = btn.dataset.val;
    });
  });

  document.getElementById("form-create-template").onsubmit = (e) => {
    e.preventDefault();
    const title = document.getElementById("tpl-title").value;
    const duration = document.getElementById("tpl-duration").value;
    const cat = document.getElementById("tpl-cat").value;
    const icon = document.getElementById("tpl-icon").value;

    const container = document.getElementById("toolbox-container");
    const div = document.createElement("div");
    div.className = `draggable-template t-${cat}`;
    div.draggable = true;
    div.dataset.type = "custom";
    div.dataset.duration = duration;
    div.dataset.cat = cat;
    div.innerHTML = `<i class="${icon}"></i> ${title} (${duration}m)`;

    div.addEventListener("dragstart", (e) => {
      e.dataTransfer.effectAllowed = "copyMove";
      const payload = {
        origin: "template",
        type: "custom",
        duration: parseInt(duration),
        category: cat,
        title: title,
      };
      e.dataTransfer.setData("application/json", JSON.stringify(payload));
    });
    container.appendChild(div);

    const modalEl = document.getElementById("createEventModal");
    const modal = bootstrap.Modal.getInstance(modalEl);
    modal.hide();
  };
}

function setupTemplateDraggables() {
  document.querySelectorAll(".draggable-template").forEach((t) => {
    t.addEventListener("dragstart", (e) => {
      e.dataTransfer.effectAllowed = "copyMove";
      const payload = {
        origin: "template",
        type: t.dataset.type,
        duration: parseInt(t.dataset.duration),
        category: t.dataset.cat,
        title: t.innerText.trim(),
      };
      e.dataTransfer.setData("application/json", JSON.stringify(payload));
    });
  });
}

function setupTrashZone() {
  const zone = document.getElementById("trash-zone");
  zone.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    zone.classList.add("drag-over");
  });
  zone.addEventListener("dragleave", () => zone.classList.remove("drag-over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("drag-over");
    const rawData = e.dataTransfer.getData("application/json");
    if (rawData) {
      const data = JSON.parse(rawData);
      if (data.origin === "existing") {
        pushHistory();
        if (selectedEventIds.has(data.leadId)) {
          myEvents = myEvents.filter((ev) => !selectedEventIds.has(ev.id));
          selectedEventIds.clear();
        } else {
          const targetId = data.leadId || data.id;
          myEvents = myEvents.filter((ev) => ev.id !== targetId);
        }
        saveData(false);
        renderEvents();
      }
    }
  });
}

function openEditModal(evt) {
  const newCode = prompt("Edit Title:", evt.code);
  if (newCode !== null) {
    pushHistory();
    evt.code = newCode;
    saveData(false);
    renderEvents();
  }
}

function handleDragOver(e) {
  e.preventDefault();
  e.dataTransfer.dropEffect = "move";
  this.classList.add("drop-target");
}
function handleDragLeave(e) {
  this.classList.remove("drop-target");
}

function getMinutesFromTime(timeStr) {
  const [h, m] = timeStr.split(":").map(Number);
  return h * 60 + m;
}
function minsToHrs(mins) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}
function minsToTimeStr(totalMins) {
  let h = Math.floor(totalMins / 60);
  let m = totalMins % 60;
  return `${h.toString().padStart(2, "0")}:${m.toString().padStart(2, "0")}`;
}
function getColorClass(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++)
    hash = str.charCodeAt(i) + ((hash << 5) - hash);
  // Use wider range of colors (0-9)
  return `c-${Math.abs(hash % 10)}`;
}
