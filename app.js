/**
 * ============================================================================
 * AGENDA PERSONAL & PLANIFICADOR OFFLINE - LÓGICA COMPLETA EN JAVASCRIPT NATIVO
 * ============================================================================
 */
(function () {
  "use strict";

  const STORAGE_KEY = "agenda_personal_actividades_v1";
  const CATEGORIES_KEY = "agenda_personal_categorias_v2";
  const THEME_KEY = "agenda_personal_tema_v1";
  const BACKUP_META_KEY = "agenda_personal_respaldo_meta_v1";

  // ==========================================================================
  // CONEXIÓN A FIREBASE (FIRESTORE)
  // ==========================================================================
  const firebaseConfig = {
    apiKey: "AIzaSyCW3RHpnXj74yKHDXGvu80fC9H212KcRUw",
    authDomain: "agenda-personal-64b43.firebaseapp.com",
    projectId: "agenda-personal-64b43",
    storageBucket: "agenda-personal-64b43.firebasestorage.app",
    messagingSenderId: "620934517581",
    appId: "1:620934517581:web:b1858429894c4c4d58dd04"
  };

  let db = null;
  let isSyncingFromCloud = false;

  if (typeof firebase !== "undefined" && firebaseConfig.apiKey) {
    firebase.initializeApp(firebaseConfig);
    db = firebase.firestore();
  }

  // Lista exacta de tus 10 íconos personalizados
  const AVAILABLE_ICONS = ["📁", "🎓", "📚", "📝", "🏠", "🚨", "💻", "🛠️", "🎮", "💼"];

  // Categorías iniciales adaptadas a estudiante
  const DEFAULT_CATEGORIES = [
    { id: "cat_uni", name: "Universidad", type: "Categoría", icon: "🎓", color: "#2563eb", subcategories: [] },
    { id: "cat_estudio", name: "Estudio", type: "Categoría", icon: "📚", color: "#0d9488", subcategories: [] },
    { id: "cat_codigo", name: "Programación", type: "Categoría", icon: "💻", color: "#4f46e5", subcategories: [] },
    { id: "cat_personal", name: "Personal", type: "Categoría", icon: "🏠", color: "#7c3aed", subcategories: [] },
    { id: "cat_urgente", name: "Urgente", type: "Categoría", icon: "🚨", color: "#dc2626", subcategories: [] },
    {
      id: "proj_ejemplo_1",
      name: "Proyecto de Clase",
      type: "Proyecto",
      icon: "📁",
      color: "#ea580c",
      subcategories: [
        { id: "sub_1", name: "Unidad I: Investigación" },
        { id: "sub_2", name: "Unidad II: Desarrollo" },
        { id: "sub_3", name: "Entrega Final" }
      ]
    }
  ];

  let state = {
    tasks: [],
    categories: [],
    currentFilter: "ALL",
    selectedDate: null,
    searchQuery: "",
    categoryFilter: "ALL",
    subcategoryFilter: "ALL",
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(),
    notifiedIds: new Set(),
    soundEnabled: true,
    weeklyDrawerOpen: false,
    directoryHandle: null,
    autoBackupToFolder: false,
    lastFolderBackup: null
  };

  let confirmCallback = null;

  // ==========================================================================
  // UTILIDADES DE FECHA Y HORA
  // ==========================================================================
  function getTodayStr() {
    return formatDateISO(new Date());
  }

  function formatDateISO(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, "0");
    const d = String(dateObj.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function parseTaskDateTime(task) {
    const timePart = task.time && task.time.includes(":") ? task.time : "23:59";
    return new Date(`${task.date}T${timePart}:00`);
  }

  function formatFriendlyDate(dateStr) {
    if (!dateStr) return "";
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    const today = getTodayStr();
    const tomorrowDt = new Date();
    tomorrowDt.setDate(tomorrowDt.getDate() + 1);
    const tomorrow = formatDateISO(tomorrowDt);

    if (dateStr === today) return "Hoy";
    if (dateStr === tomorrow) return "Mañana";

    return dt.toLocaleDateString("es-ES", {
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric"
    });
  }

  function isTaskOverdue(task) {
    if (task.status === "Completada") return false;
    return parseTaskDateTime(task).getTime() < Date.now();
  }

  function isTaskInNext7Days(task) {
    if (task.status === "Completada") return false;
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const endOf7Days = new Date(startOfToday);
    endOf7Days.setDate(endOf7Days.getDate() + 7);
    endOf7Days.setHours(23, 59, 59, 999);

    const taskTime = parseTaskDateTime(task).getTime();
    return taskTime >= startOfToday.getTime() && taskTime <= endOf7Days.getTime();
  }

  // ==========================================================================
  // NOTIFICACIONES VISUALES (TOAST) Y SONORAS
  // ==========================================================================
  function showToast(message, type = "info", duration = 4200) {
    const container = document.getElementById("toastContainer");
    const toast = document.createElement("div");
    toast.className = `toast ${type}`;
    toast.innerHTML = `
      <span>${escapeHTML(message)}</span>
      <button type="button" style="background:none;border:none;cursor:pointer;font-weight:bold;color:var(--text-muted);">&times;</button>
    `;
    toast.querySelector("button").addEventListener("click", () => toast.remove());
    container.appendChild(toast);
    setTimeout(() => {
      if (toast.parentNode) toast.remove();
    }, duration);
  }

  function playReminderSound() {
    if (!state.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880, ctx.currentTime + 0.15);
      gain.gain.setValueAtTime(0.18, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.55);
    } catch (e) {}
  }

  function triggerSystemNotification(task) {
    playReminderSound();
    showToast(`Recordatorio: "${task.title}" (${task.time})`, "warning", 8000);

    if ("Notification" in window && Notification.permission === "granted") {
      try {
        new Notification("Recordatorio de Agenda Personal", {
          body: `${task.title} - ${formatFriendlyDate(task.date)} a las ${task.time}`,
          tag: task.id
        });
      } catch (e) {}
    }
  }

  // ==========================================================================
  // PERSISTENCIA EN LOCALSTORAGE Y AUTO-RESPALDO
  // ==========================================================================
  function saveAllData(triggerFolderBackup = true) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.tasks));
      localStorage.setItem(CATEGORIES_KEY, JSON.stringify(state.categories));
    } catch (err) {
      showToast("Error al guardar en el almacenamiento local del navegador.", "danger");
    }

    if (triggerFolderBackup && state.autoBackupToFolder && state.directoryHandle) {
      writeBackupToDirectory(true);
    }

    // Sincronizar con Firebase
    if (db && !isSyncingFromCloud) {
      db.collection("agenda").doc("datos_personales").set({
        tasks: state.tasks,
        categories: state.categories,
        updatedAt: new Date().toISOString()
      }).catch(err => {
        console.error("Error sincronizando con Firebase:", err);
        showToast("Guardado local ok, pero sin conexión a la nube.", "warning");
      });
    }
  }

  function initFirebaseSync() {
    if (!db) return;
    db.collection("agenda").doc("datos_personales").onSnapshot((doc) => {
      if (doc.exists) {
        const data = doc.data();
        isSyncingFromCloud = true;
        if (Array.isArray(data.categories) && data.categories.length > 0) {
          state.categories = data.categories;
        }
        if (Array.isArray(data.tasks)) {
          state.tasks = data.tasks.map(t => migrateTaskCategory(t));
        }
        saveAllData(false); // Actualiza la memoria local sin crear bucle
        renderAll();
        isSyncingFromCloud = false;
      } else {
        // Si la nube está vacía la primera vez, sube tus datos actuales
        saveAllData(false);
      }
    }, (err) => {
      console.error("Error conectando con Firebase:", err);
    });
  }

  function loadCategories() {
    try {
      const raw = localStorage.getItem(CATEGORIES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          state.categories = parsed;
          return;
        }
      }
    } catch (err) {
      console.error("Error leyendo categorías:", err);
    }
    state.categories = JSON.parse(JSON.stringify(DEFAULT_CATEGORIES));
    localStorage.setItem(CATEGORIES_KEY, JSON.stringify(state.categories));
  }

  function loadTasks() {
    loadCategories();
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          state.tasks = parsed.map(t => migrateTaskCategory(t));
          return;
        }
      }
    } catch (err) {
      console.error("Error leyendo localStorage:", err);
    }

    const today = getTodayStr();
    const tomorrowDt = new Date();
    tomorrowDt.setDate(tomorrowDt.getDate() + 1);
    const tomorrow = formatDateISO(tomorrowDt);

    const in3DaysDt = new Date();
    in3DaysDt.setDate(in3DaysDt.getDate() + 3);
    const in3Days = formatDateISO(in3DaysDt);

    state.tasks = [
      {
        id: generateId(),
        title: "Organizar pendientes de la semana",
        description: "Revisar fechas de entrega, guías de estudio y proyectos personales.",
        date: today,
        time: "14:00",
        categoryId: "cat_uni",
        subcategoryId: "",
        priority: "Alta",
        status: "Pendiente",
        isExample: true,
        createdAt: new Date().toISOString()
      },
      {
        id: generateId(),
        title: "Avanzar investigación inicial",
        description: "Ejemplo de tarea vinculada a un proyecto con subcategoría.",
        date: tomorrow,
        time: "10:00",
        categoryId: "proj_ejemplo_1",
        subcategoryId: "sub_1",
        priority: "Alta",
        status: "Pendiente",
        isExample: true,
        createdAt: new Date().toISOString()
      },
      {
        id: generateId(),
        title: "Pruebas de código y revisión",
        description: "Verificar que todo compile bien antes de la entrega.",
        date: in3Days,
        time: "16:00",
        categoryId: "proj_ejemplo_1",
        subcategoryId: "sub_2",
        priority: "Media",
        status: "Pendiente",
        isExample: true,
        createdAt: new Date().toISOString()
      }
    ];
    saveAllData(false);
  }

  function migrateTaskCategory(task) {
    if (task.categoryId) return task;
    const found = state.categories.find(c => c.name.toLowerCase() === String(task.category || "").toLowerCase());
    return {
      ...task,
      categoryId: found ? found.id : (state.categories[0] ? state.categories[0].id : "cat_uni"),
      subcategoryId: task.subcategoryId || ""
    };
  }

  function getCategoryById(catId) {
    return state.categories.find(c => c.id === catId) || {
      id: "unknown",
      name: "General",
      type: "Categoría",
      icon: "📌",
      color: "#64748b",
      archived: false,
      subcategories: []
    };
  }

  function generateId(prefix = "id") {
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).substring(2, 7)}`;
  }

  function escapeHTML(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function getSubcategoryName(cat, subId) {
    if (!cat || !subId || !Array.isArray(cat.subcategories)) return "";
    const sub = cat.subcategories.find(s => s.id === subId);
    return sub ? sub.name : "";
  }

  // ==========================================================================
  // SELECTORES DE SUBCATEGORÍAS Y RECORDATORIOS
  // ==========================================================================
  function updateFilterSubcategoryDropdown() {
    const subSelect = document.getElementById("subcategoryFilter");
    if (!subSelect) return;
    if (state.categoryFilter === "ALL") {
      subSelect.style.display = "none";
      subSelect.innerHTML = `<option value="ALL">Todas las subcategorías</option>`;
      state.subcategoryFilter = "ALL";
      return;
    }
    const cat = getCategoryById(state.categoryFilter);
    if (!cat.subcategories || cat.subcategories.length === 0) {
      subSelect.style.display = "none";
      subSelect.innerHTML = `<option value="ALL">Todas las subcategorías</option>`;
      state.subcategoryFilter = "ALL";
      return;
    }
    subSelect.style.display = "inline-block";
    const prevVal = state.subcategoryFilter;
    subSelect.innerHTML = `<option value="ALL">Todas las subcategorías</option>` +
      cat.subcategories.map(s => `<option value="${s.id}">› ${escapeHTML(s.name)}</option>`).join("");
    subSelect.value = [...subSelect.options].some(o => o.value === prevVal) ? prevVal : "ALL";
    state.subcategoryFilter = subSelect.value;
  }

  function updateTaskSubcategoryDropdown(selectedSubId = "") {
    const catSelect = document.getElementById("taskCategory");
    const subSelect = document.getElementById("taskSubcategory");
    const subGroup = document.getElementById("taskSubcategoryGroup");
    if (!catSelect || !subSelect || !subGroup) return;

    const cat = getCategoryById(catSelect.value);
    if (!cat.subcategories || cat.subcategories.length === 0) {
      subGroup.style.opacity = "0.6";
      subSelect.innerHTML = `<option value="">-- Sin subcategorías definidas --</option>`;
      subSelect.value = "";
      return;
    }
    subGroup.style.opacity = "1";
    subSelect.innerHTML = `<option value="">-- Sin subcategoría --</option>` +
      cat.subcategories.map(s => `<option value="${s.id}">${escapeHTML(s.name)}</option>`).join("");
    subSelect.value = [...subSelect.options].some(o => o.value === selectedSubId) ? selectedSubId : "";
  }

  function renderRemindersBanner() {
    const pillsEl = document.getElementById("reminderPills");
    const nextUpEl = document.getElementById("nextUpStrip");
    const drawerEl = document.getElementById("weeklyDrawer");
    const today = getTodayStr();

    const overdueTasks = state.tasks.filter(t => isTaskOverdue(t));
    const todayTasks = state.tasks.filter(t => t.status === "Pendiente" && t.date === today && !isTaskOverdue(t));
    const weekTasks = state.tasks.filter(t => isTaskInNext7Days(t));

    let pillsHTML = "";
    if (overdueTasks.length > 0) {
      pillsHTML += `<span class="pill-stat pill-overdue" data-banner-filter="OVERDUE">⚠ ${overdueTasks.length} Atrasada(s)</span>`;
    }
    pillsHTML += `<span class="pill-stat pill-today" data-banner-filter="TODAY">📌 ${todayTasks.length} Para Hoy</span>`;
    pillsHTML += `<span class="pill-stat pill-week" data-banner-filter="WEEK">📆 ${weekTasks.length} Esta Semana (7d)</span>`;
    if (overdueTasks.length === 0 && todayTasks.length === 0 && weekTasks.length === 0) {
      pillsHTML += `<span class="pill-stat pill-ok">✅ Todo al día</span>`;
    }
    pillsEl.innerHTML = pillsHTML;

    pillsEl.querySelectorAll("[data-banner-filter]").forEach(pill => {
      pill.addEventListener("click", () => setFilter(pill.getAttribute("data-banner-filter")));
    });

    if (state.weeklyDrawerOpen) {
      drawerEl.classList.add("open");
      if (weekTasks.length === 0) {
        drawerEl.innerHTML = `<span style="font-size:0.84rem; color:var(--text-muted);">No hay actividades pendientes programadas para los próximos 7 días.</span>`;
      } else {
        const sortedWeek = [...weekTasks].sort((a, b) => parseTaskDateTime(a) - parseTaskDateTime(b));
        const grouped = new Map();
        sortedWeek.forEach(t => {
          if (!grouped.has(t.date)) grouped.set(t.date, []);
          grouped.get(t.date).push(t);
        });

        drawerEl.innerHTML = Array.from(grouped.entries()).map(([dateStr, items]) => `
          <div class="weekly-day-group">
            <div class="weekly-day-title">${formatFriendlyDate(dateStr)} (${dateStr})</div>
            <div class="weekly-day-tasks">
              ${items.map(t => {
                const cat = getCategoryById(t.categoryId);
                const subName = getSubcategoryName(cat, t.subcategoryId);
                return `
                  <span class="next-up-item" data-jump-task="${t.id}">
                    <span style="color:${cat.color}; font-weight:700;">${cat.icon}</span>
                    <strong>${escapeHTML(t.time)}</strong>
                    <span>${escapeHTML(t.title)}</span>
                    ${subName ? `<span style="font-size:0.75rem; color:var(--text-muted);">(${escapeHTML(subName)})</span>` : ""}
                  </span>
                `;
              }).join("")}
            </div>
          </div>
        `).join("");
      }
    } else {
      drawerEl.classList.remove("open");
    }

    const upcoming = [...state.tasks]
      .filter(t => t.status === "Pendiente")
      .sort((a, b) => parseTaskDateTime(a) - parseTaskDateTime(b))
      .slice(0, 4);

    if (upcoming.length === 0) {
      nextUpEl.innerHTML = `<span style="color:var(--text-muted);">No tienes actividades pendientes próximas.</span>`;
    } else {
      nextUpEl.innerHTML = `<strong style="color:var(--text-muted); align-self:center;">Próximas:</strong>` +
        upcoming.map(t => {
          const cat = getCategoryById(t.categoryId);
          return `
            <span class="next-up-item" data-jump-task="${t.id}">
              <span>${cat.icon}</span>
              <strong>${formatFriendlyDate(t.date)} ${escapeHTML(t.time)}</strong>
              <span>${escapeHTML(t.title)}</span>
            </span>
          `;
        }).join("");
    }

    document.querySelectorAll("[data-jump-task]").forEach(el => {
      el.addEventListener("click", () => openTaskModal(el.getAttribute("data-jump-task")));
    });
  }

  // ==========================================================================
  // CALENDARIO MENSUAL
  // ==========================================================================
  function renderCalendar() {
    const grid = document.getElementById("calendarGrid");
    const label = document.getElementById("calMonthLabel");
    const year = state.calYear;
    const month = state.calMonth;

    const monthDate = new Date(year, month, 1);
    label.textContent = monthDate.toLocaleDateString("es-ES", { month: "long", year: "numeric" });

    const firstWeekday = (monthDate.getDay() + 6) % 7;
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const prevMonthDays = new Date(year, month, 0).getDate();
    const todayStr = getTodayStr();

    const dateStats = new Map();
    state.tasks.forEach(t => {
      if (!dateStats.has(t.date)) {
        dateStats.set(t.date, { overdue: false, pending: false, done: false });
      }
      const st = dateStats.get(t.date);
      if (t.status === "Completada") {
        st.done = true;
      } else if (isTaskOverdue(t)) {
        st.overdue = true;
      } else {
        st.pending = true;
      }
    });

    let cellsHTML = "";

    for (let i = firstWeekday - 1; i >= 0; i--) {
      cellsHTML += `<div class="cal-day other-month">${prevMonthDays - i}</div>`;
    }

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      const isToday = dateStr === todayStr;
      const isSelected = state.currentFilter === "DATE" && state.selectedDate === dateStr;
      const st = dateStats.get(dateStr);

      let dots = "";
      if (st) {
        if (st.overdue) dots += `<span class="dot dot-overdue"></span>`;
        if (st.pending) dots += `<span class="dot dot-pending"></span>`;
        if (st.done) dots += `<span class="dot dot-done"></span>`;
      }

      cellsHTML += `
        <div class="cal-day ${isToday ? "is-today" : ""} ${isSelected ? "is-selected" : ""}" data-cal-date="${dateStr}">
          <span>${d}</span>
          <div class="cal-dots">${dots}</div>
        </div>
      `;
    }

    const totalCells = firstWeekday + daysInMonth;
    const trailing = totalCells % 7 === 0 ? 0 : 7 - (totalCells % 7);
    for (let i = 1; i <= trailing; i++) {
      cellsHTML += `<div class="cal-day other-month">${i}</div>`;
    }

    grid.innerHTML = cellsHTML;

    grid.querySelectorAll("[data-cal-date]").forEach(cell => {
      cell.addEventListener("click", () => {
        const clickedDate = cell.getAttribute("data-cal-date");
        if (state.currentFilter === "DATE" && state.selectedDate === clickedDate) {
          state.selectedDate = null;
          setFilter("ALL");
        } else {
          state.selectedDate = clickedDate;
          const tabDate = document.getElementById("tabSelectedDate");
          tabDate.style.display = "inline-block";
          tabDate.textContent = `Fecha: ${formatFriendlyDate(clickedDate)}`;
          setFilter("DATE");
        }
      });
    });
  }

  // ==========================================================================
  // CATEGORÍAS Y BARRA RÁPIDA DE PROYECTOS
  // ==========================================================================
  function populateCategoryDropdowns() {
    const filterCatSelect = document.getElementById("categoryFilter");
    const prevFilterVal = state.categoryFilter || filterCatSelect.value || "ALL";

    const activeCats = state.categories.filter(c => !c.archived);
    const archivedCats = state.categories.filter(c => c.archived);

    let filterOptions = `<option value="ALL">Todas las categorías / proyectos</option>`;
    if (activeCats.length > 0) {
      filterOptions += `<optgroup label="Activos">` + activeCats.map(c => {
        const prefix = c.type === "Proyecto" ? "[Proyecto] " : "";
        return `<option value="${c.id}">${c.icon} ${prefix}${escapeHTML(c.name)}</option>`;
      }).join("") + `</optgroup>`;
    }
    if (archivedCats.length > 0) {
      filterOptions += `<optgroup label="Dados de baja (Historial)">` + archivedCats.map(c => {
        return `<option value="${c.id}">${c.icon} [Baja] ${escapeHTML(c.name)}</option>`;
      }).join("") + `</optgroup>`;
    }
    filterCatSelect.innerHTML = filterOptions;

    if ([...filterCatSelect.options].some(o => o.value === prevFilterVal)) {
      filterCatSelect.value = prevFilterVal;
      state.categoryFilter = prevFilterVal;
    } else {
      filterCatSelect.value = "ALL";
      state.categoryFilter = "ALL";
      state.subcategoryFilter = "ALL";
    }
    updateFilterSubcategoryDropdown();
    renderProjectsQuickBar();

    const taskCatSelect = document.getElementById("taskCategory");
    const prevTaskCatVal = taskCatSelect.value;
    taskCatSelect.innerHTML = state.categories.map(c => {
      const prefix = c.type === "Proyecto" ? "[Proyecto] " : "";
      const bajaTag = c.archived ? " (Dado de baja)" : "";
      return `<option value="${c.id}">${c.icon} ${prefix}${escapeHTML(c.name)}${bajaTag}</option>`;
    }).join("");

    if (prevTaskCatVal && [...taskCatSelect.options].some(o => o.value === prevTaskCatVal)) {
      taskCatSelect.value = prevTaskCatVal;
    }
    updateTaskSubcategoryDropdown();
  }

  function renderProjectsQuickBar() {
    const bar = document.getElementById("projectsQuickBar");
    if (!bar) return;
    const projects = state.categories.filter(c => c.type === "Proyecto");

    if (projects.length === 0) {
      bar.innerHTML = "";
      return;
    }

    const selectedProject = projects.find(p => p.id === state.categoryFilter);

    bar.innerHTML = `<span style="font-size:0.78rem; font-weight:700; color:var(--text-muted);">Proyectos:</span>` +
      projects.map(p => {
        const isSelected = state.categoryFilter === p.id;
        const count = state.tasks.filter(t => t.categoryId === p.id && t.status === "Pendiente").length;
        const activeStyle = isSelected
          ? `background-color:${p.color}; color:#fff;`
          : `border-color:${p.color}55; color:${p.color};`;
        return `
          <button type="button" class="project-pill ${isSelected ? "active" : ""}" data-quick-proj="${p.id}" style="${activeStyle}" title="${p.archived ? "Proyecto dado de baja - clic para ver historial" : "Filtrar actividades de este proyecto"}">
            <span>${p.icon} ${escapeHTML(p.name)}</span>
            ${p.archived ? `<span style="font-size:0.68rem; opacity:0.85;">(Baja)</span>` : `<span style="font-size:0.7rem; opacity:0.85;">(${count})</span>`}
          </button>
        `;
      }).join("") +
      (selectedProject ? `
        <button type="button" class="btn btn-danger" id="btnQuickDeleteSelectedProj" style="padding:0.25rem 0.65rem; font-size:0.76rem; margin-left:auto;">
          🗑️ Eliminar "${escapeHTML(selectedProject.name)}"
        </button>
      ` : "");

    bar.querySelectorAll("[data-quick-proj]").forEach(btn => {
      btn.addEventListener("click", () => {
        const projId = btn.getAttribute("data-quick-proj");
        state.categoryFilter = state.categoryFilter === projId ? "ALL" : projId;
        state.subcategoryFilter = "ALL";
        document.getElementById("categoryFilter").value = state.categoryFilter;
        updateFilterSubcategoryDropdown();
        renderProjectsQuickBar();
        renderTasksList();
      });
    });

    const quickDelBtn = document.getElementById("btnQuickDeleteSelectedProj");
    if (quickDelBtn && selectedProject) {
      quickDelBtn.addEventListener("click", () => promptDeleteCategoryOrProject(selectedProject.id));
    }
  }

  // ==========================================================================
  // LISTA DE ACTIVIDADES
  // ==========================================================================
  function renderTasksList() {
    const container = document.getElementById("tasksList");
    const today = getTodayStr();
    const query = state.searchQuery.trim().toLowerCase();

    let filtered = state.tasks.filter(t => {
      if (state.categoryFilter !== "ALL" && t.categoryId !== state.categoryFilter) {
        return false;
      }
      if (state.subcategoryFilter !== "ALL" && t.subcategoryId !== state.subcategoryFilter) {
        return false;
      }
      if (query) {
        const cat = getCategoryById(t.categoryId);
        const subName = getSubcategoryName(cat, t.subcategoryId);
        const haystack = `${t.title} ${t.description || ""} ${cat.name} ${subName}`.toLowerCase();
        if (!haystack.includes(query)) return false;
      }
      switch (state.currentFilter) {
        case "TODAY":
          return t.date === today;
        case "WEEK":
          return isTaskInNext7Days(t);
        case "OVERDUE":
          return isTaskOverdue(t);
        case "PENDING":
          return t.status === "Pendiente";
        case "COMPLETED":
          return t.status === "Completada";
        case "DATE":
          return t.date === state.selectedDate;
        default:
          return true;
      }
    });

    filtered.sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === "Pendiente" ? -1 : 1;
      }
      return parseTaskDateTime(a) - parseTaskDateTime(b);
    });

    if (filtered.length === 0) {
      container.innerHTML = `
        <div class="empty-state">
          <svg width="42" height="42" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="opacity:0.5;"><rect x="3" y="4" width="18" height="18" rx="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
          <h3>No hay actividades en esta vista</h3>
          <p>Pulsa <strong>"+ Nueva Actividad"</strong> para planificar una tarea o cambia los filtros.</p>
        </div>
      `;
      return;
    }

    container.innerHTML = filtered.map(task => {
      const completed = task.status === "Completada";
      const overdue = isTaskOverdue(task);
      const cat = getCategoryById(task.categoryId);
      const subName = getSubcategoryName(cat, task.subcategoryId);

      return `
        <article class="task-item ${completed ? "is-completed" : ""} ${overdue ? "is-overdue" : ""}">
          <input type="checkbox" class="task-check" ${completed ? "checked" : ""} data-toggle-id="${task.id}" title="Marcar como ${completed ? "pendiente" : "completada"}" />

          <div class="task-content">
            <div class="task-top-row">
              <span class="task-title">${escapeHTML(task.title)}</span>
              <span class="badge" style="background-color:${cat.color}20; color:${cat.color}; border:1px solid ${cat.color}40;">
                ${cat.icon} ${escapeHTML(cat.name)}
              </span>
              ${subName ? `<span class="badge badge-sub">› ${escapeHTML(subName)}</span>` : ""}
              <span class="badge prio-${escapeHTML(task.priority)}">Prioridad ${escapeHTML(task.priority)}</span>
            </div>

            ${task.description ? `<p class="task-desc">${escapeHTML(task.description)}</p>` : ""}

            <div class="task-meta">
              <span class="meta-tag">
                📅 ${formatFriendlyDate(task.date)} &bull; 🕒 ${escapeHTML(task.time)}
              </span>
              ${overdue ? `<span class="meta-tag meta-overdue">⚠ Atrasada</span>` : ""}
              <span class="meta-tag">${completed ? "✅ Completada" : "⏳ Pendiente"}</span>
            </div>
          </div>

          <div class="task-actions">
            <button type="button" class="btn btn-icon" data-edit-id="${task.id}" title="Editar actividad" aria-label="Editar">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
            </button>
            <button type="button" class="btn btn-icon btn-danger" data-delete-id="${task.id}" title="Eliminar actividad" aria-label="Eliminar">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
            </button>
          </div>
        </article>
      `;
    }).join("");

    container.querySelectorAll("[data-toggle-id]").forEach(chk => {
      chk.addEventListener("change", () => toggleTaskStatus(chk.getAttribute("data-toggle-id")));
    });
    container.querySelectorAll("[data-edit-id]").forEach(btn => {
      btn.addEventListener("click", () => openTaskModal(btn.getAttribute("data-edit-id")));
    });
    container.querySelectorAll("[data-delete-id]").forEach(btn => {
      btn.addEventListener("click", () => requestDeleteTask(btn.getAttribute("data-delete-id")));
    });
  }

  function renderAll() {
    populateCategoryDropdowns();
    renderRemindersBanner();
    renderCalendar();
    renderTasksList();
  }

  function setFilter(filterName) {
    state.currentFilter = filterName;
    if (filterName !== "DATE") {
      document.getElementById("tabSelectedDate").style.display = "none";
    }
    document.querySelectorAll("#filterTabs .tab-btn").forEach(btn => {
      btn.classList.toggle("active", btn.getAttribute("data-filter") === filterName);
    });
    renderAll();
  }

  // ==========================================================================
  // CRUD DE ACTIVIDADES
  // ==========================================================================
  function openTaskModal(taskId = null) {
    const modal = document.getElementById("taskModal");
    const titleEl = document.getElementById("taskModalTitle");
    const form = document.getElementById("taskForm");
    form.reset();
    populateCategoryDropdowns();

    if (taskId) {
      const task = state.tasks.find(t => t.id === taskId);
      if (!task) return;
      titleEl.textContent = "Editar Actividad";
      document.getElementById("taskId").value = task.id;
      document.getElementById("taskTitle").value = task.title;
      document.getElementById("taskDate").value = task.date;
      document.getElementById("taskTime").value = task.time;
      document.getElementById("taskCategory").value = task.categoryId;
      updateTaskSubcategoryDropdown(task.subcategoryId || "");
      document.getElementById("taskPriority").value = task.priority;
      document.getElementById("taskStatus").value = task.status;
      document.getElementById("taskDescription").value = task.description || "";
    } else {
      titleEl.textContent = "Nueva Actividad";
      document.getElementById("taskId").value = "";
      document.getElementById("taskDate").value = state.selectedDate || getTodayStr();
      const nextHour = new Date();
      nextHour.setHours(nextHour.getHours() + 1, 0, 0, 0);
      document.getElementById("taskTime").value = `${String(nextHour.getHours()).padStart(2, "0")}:00`;
      const firstActiveCat = state.categories.find(c => !c.archived);
      if (state.categoryFilter !== "ALL") {
        document.getElementById("taskCategory").value = state.categoryFilter;
      } else if (firstActiveCat) {
        document.getElementById("taskCategory").value = firstActiveCat.id;
      }
      updateTaskSubcategoryDropdown(state.subcategoryFilter !== "ALL" ? state.subcategoryFilter : "");
    }

    modal.classList.add("open");
    document.getElementById("taskTitle").focus();
  }

  function closeTaskModal() {
    document.getElementById("taskModal").classList.remove("open");
  }

  function handleSaveTask(e) {
    e.preventDefault();
    const id = document.getElementById("taskId").value;
    const payload = {
      title: document.getElementById("taskTitle").value.trim(),
      date: document.getElementById("taskDate").value,
      time: document.getElementById("taskTime").value,
      categoryId: document.getElementById("taskCategory").value,
      subcategoryId: document.getElementById("taskSubcategory").value || "",
      priority: document.getElementById("taskPriority").value,
      status: document.getElementById("taskStatus").value,
      description: document.getElementById("taskDescription").value.trim(),
      isExample: false
    };

    if (!payload.title || !payload.date || !payload.time) {
      showToast("Por favor completa título, fecha y hora.", "warning");
      return;
    }

    if (id) {
      const idx = state.tasks.findIndex(t => t.id === id);
      if (idx !== -1) {
        state.tasks[idx] = { ...state.tasks[idx], ...payload };
        state.notifiedIds.delete(id);
        showToast("Actividad actualizada correctamente.", "success");
      }
    } else {
      state.tasks.push({
        id: generateId("act"),
        ...payload,
        createdAt: new Date().toISOString()
      });
      showToast("Actividad agendada correctamente.", "success");
    }

    saveAllData(true);
    closeTaskModal();
    renderAll();
  }

  function toggleTaskStatus(id) {
    const task = state.tasks.find(t => t.id === id);
    if (!task) return;
    task.status = task.status === "Completada" ? "Pendiente" : "Completada";
    saveAllData(true);
    renderAll();
    showToast(
      task.status === "Completada" ? "Actividad marcada como completada." : "Actividad reabierta como pendiente.",
      "success"
    );
  }

  function openConfirmDialog({ title, message, okText = "Eliminar", okClass = "btn-danger", extraHTML = "", onConfirm }) {
    document.getElementById("confirmTitle").textContent = title;
    document.getElementById("confirmMessage").textContent = message;
    const okBtn = document.getElementById("btnConfirmOk");
    okBtn.textContent = okText;
    okBtn.className = `btn ${okClass}`;

    const extraBox = document.getElementById("confirmExtraOptions");
    if (extraHTML) {
      extraBox.innerHTML = extraHTML;
      extraBox.style.display = "flex";
    } else {
      extraBox.innerHTML = "";
      extraBox.style.display = "none";
    }

    document.getElementById("confirmModal").classList.add("open");
    confirmCallback = onConfirm;
  }

  function requestDeleteTask(id) {
    const task = state.tasks.find(t => t.id === id);
    if (!task) return;
    openConfirmDialog({
      title: "Eliminar actividad",
      message: `¿Estás seguro de eliminar "${task.title}"? Esta acción no se puede deshacer.`,
      okText: "Eliminar",
      onConfirm: () => {
        state.tasks = state.tasks.filter(t => t.id !== id);
        saveAllData(true);
        renderAll();
        showToast("Actividad eliminada.", "info");
      }
    });
  }

  // ==========================================================================
  // GESTOR DE CATEGORÍAS, PROYECTOS Y SUBCATEGORÍAS
  // ==========================================================================
  function openCategoriesManager() {
    renderCategoriesManagerList();
    document.getElementById("categoriesModal").classList.add("open");
  }

  function handleCreateCategory(e) {
    e.preventDefault();
    const name = document.getElementById("newCatName").value.trim();
    const type = document.getElementById("newCatType").value;
    const icon = document.getElementById("newCatIcon").value;
    const color = document.getElementById("newCatColor").value;
    const rawSubs = document.getElementById("newCatSubcategories").value;

    if (!name) return;

    const subcategories = rawSubs
      .split(",")
      .map(s => s.trim())
      .filter(Boolean)
      .map(subName => ({ id: generateId("sub"), name: subName }));

    state.categories.push({
      id: generateId(type === "Proyecto" ? "proj" : "cat"),
      name,
      type,
      icon,
      color,
      archived: false,
      subcategories
    });

    document.getElementById("newCategoryForm").reset();
    document.getElementById("newCatColor").value = "#2563eb";
    saveAllData(true);
    renderCategoriesManagerList();
    renderAll();
    showToast(`${type} "${name}" creado correctamente.`, "success");
  }

  function promptDeleteCategoryOrProject(catId) {
    const cat = state.categories.find(c => c.id === catId);
    if (!cat) return;

    const relatedTasks = state.tasks.filter(t => t.categoryId === catId);
    const otherCategories = state.categories.filter(c => c.id !== catId);

    let extraHTML = "";
    if (relatedTasks.length > 0) {
      const fallbackTargetName = otherCategories.length > 0 ? otherCategories[0].name : "General";
      extraHTML = `
        <label class="delete-option-card">
          <input type="radio" name="delProjectTaskAction" value="reassign" checked style="margin-top:3px; accent-color:var(--primary);" />
          <span>
            <strong>Conservar sus ${relatedTasks.length} actividad(es)</strong> y moverlas a
            ${otherCategories.length > 0
              ? `<select id="reassignTargetSelect" class="input-control" style="margin-top:0.35rem; padding:0.3rem 0.5rem; font-size:0.82rem;">
                  ${otherCategories.map(o => `<option value="${o.id}">${o.icon} ${escapeHTML(o.name)}</option>`).join("")}
                </select>`
              : `la categoría base <strong>"${escapeHTML(fallbackTargetName)}"</strong>.`
            }
          </span>
        </label>
        <label class="delete-option-card">
          <input type="radio" name="delProjectTaskAction" value="delete_all" style="margin-top:3px; accent-color:var(--danger);" />
          <span>
            <strong style="color:var(--danger);">Eliminar también las ${relatedTasks.length} actividad(es)</strong> asociadas a este ${cat.type.toLowerCase()}.
          </span>
        </label>
      `;
    }

    openConfirmDialog({
      title: `Eliminar ${cat.type}`,
      message: relatedTasks.length > 0
        ? `El ${cat.type.toLowerCase()} "${cat.name}" tiene ${relatedTasks.length} actividad(es) vinculada(s). Elige qué hacer con ellas:`
        : `¿Eliminar definitivamente "${cat.name}"? No tiene actividades vinculadas.`,
      okText: `Eliminar ${cat.type}`,
      extraHTML,
      onConfirm: () => {
        const actionEl = document.querySelector('input[name="delProjectTaskAction"]:checked');
        const action = actionEl ? actionEl.value : "reassign";

        if (relatedTasks.length > 0 && action === "delete_all") {
          state.tasks = state.tasks.filter(t => t.categoryId !== catId);
        } else if (relatedTasks.length > 0) {
          let fallbackId;
          const selectEl = document.getElementById("reassignTargetSelect");
          if (selectEl) {
            fallbackId = selectEl.value;
          } else if (otherCategories.length > 0) {
            fallbackId = otherCategories[0].id;
          } else {
            const defaultBase = {
              id: "cat_general",
              name: "General",
              type: "Categoría",
              icon: "📌",
              color: "#64748b",
              archived: false,
              subcategories: []
            };
            state.categories.push(defaultBase);
            fallbackId = defaultBase.id;
          }

          state.tasks.forEach(t => {
            if (t.categoryId === catId) {
              t.categoryId = fallbackId;
              t.subcategoryId = "";
            }
          });
        }

        state.categories = state.categories.filter(c => c.id !== catId);

        if (state.categories.length === 0) {
          state.categories.push({
            id: "cat_general",
            name: "General",
            type: "Categoría",
            icon: "📌",
            color: "#64748b",
            archived: false,
            subcategories: []
          });
        }

        if (state.categoryFilter === catId) {
          state.categoryFilter = "ALL";
          state.subcategoryFilter = "ALL";
        }

        saveAllData(true);
        if (document.getElementById("categoriesModal").classList.contains("open")) {
          renderCategoriesManagerList();
        }
        renderAll();
        showToast(`${cat.type} "${cat.name}" eliminado correctamente.`, "info");
      }
    });
  }

  function renderCategoriesManagerList() {
    const listEl = document.getElementById("categoriesManagerList");
    listEl.innerHTML = state.categories.map(cat => {
      const isArchived = Boolean(cat.archived);
      const taskCount = state.tasks.filter(t => t.categoryId === cat.id).length;
      return `
        <div class="cat-manager-item ${isArchived ? "is-archived" : ""}">
          <div class="cat-manager-header">
            <div style="display:flex; flex-wrap:wrap; align-items:center; gap:0.5rem;">
              <span class="cat-color-dot" style="background-color:${cat.color};"></span>
              <strong>${cat.icon} ${escapeHTML(cat.name)}</strong>
              <span class="badge" style="background-color:${cat.color}20; color:${cat.color};">${escapeHTML(cat.type)}</span>
              <span class="badge badge-sub">${taskCount} act.</span>
              ${isArchived ? `<span class="badge prio-Alta">Dado de baja</span>` : `<span class="badge" style="background-color:var(--success-soft); color:var(--success);">Activo</span>`}
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:0.35rem;">
              <button type="button" class="btn" data-edit-cat="${cat.id}" style="padding:0.3rem 0.6rem; font-size:0.78rem;">✏️ Editar</button>
              <button type="button" class="btn ${isArchived ? "btn-success" : ""}" data-toggle-archive="${cat.id}" style="padding:0.3rem 0.6rem; font-size:0.78rem;">
                ${isArchived ? "♻️ Reactivar" : "📥 Dar de baja"}
              </button>
              <button type="button" class="btn btn-danger" data-del-cat="${cat.id}" style="padding:0.3rem 0.6rem; font-size:0.78rem;">🗑️ Eliminar</button>
            </div>
          </div>

          <div class="subcat-chips">
            <span style="font-size:0.78rem; color:var(--text-muted);">Subcategorías / Etapas:</span>
            ${cat.subcategories.length === 0 ? `<span style="font-size:0.78rem; color:var(--text-muted); font-style:italic;">Ninguna</span>` : ""}
            ${cat.subcategories.map(sub => `
              <span class="subcat-chip" data-sub-chip="${cat.id}:${sub.id}">
                <span class="subcat-label">${escapeHTML(sub.name)}</span>
                <button type="button" data-edit-sub="${cat.id}:${sub.id}" title="Editar nombre de subcategoría" style="color:var(--primary); font-size:0.75rem;">✎</button>
                <button type="button" data-del-sub="${cat.id}:${sub.id}" title="Eliminar subcategoría">&times;</button>
              </span>
            `).join("")}
          </div>

          ${!isArchived ? `
            <div style="display:flex; gap:0.4rem; margin-top:0.2rem;">
              <input type="text" class="input-control" data-sub-input="${cat.id}" placeholder="Nueva subcategoría o etapa en ${escapeHTML(cat.name)}..." style="padding:0.4rem 0.65rem; font-size:0.83rem;" />
              <button type="button" class="btn btn-primary" data-add-sub="${cat.id}" style="padding:0.4rem 0.75rem; font-size:0.82rem;">+ Agregar</button>
            </div>
          ` : ""}
        </div>
      `;
    }).join("");

    listEl.querySelectorAll("[data-add-sub]").forEach(btn => {
      btn.addEventListener("click", () => {
        const catId = btn.getAttribute("data-add-sub");
        const input = listEl.querySelector(`[data-sub-input="${catId}"]`);
        const val = input.value.trim();
        if (!val) return;
        const cat = state.categories.find(c => c.id === catId);
        if (cat) {
          cat.subcategories.push({ id: generateId("sub"), name: val });
          saveAllData(true);
          renderCategoriesManagerList();
          renderAll();
          showToast(`Subcategoría "${val}" agregada.`, "success");
        }
      });
    });

    listEl.querySelectorAll("[data-sub-input]").forEach(inp => {
      inp.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          const catId = inp.getAttribute("data-sub-input");
          listEl.querySelector(`[data-add-sub="${catId}"]`).click();
        }
      });
    });

    listEl.querySelectorAll("[data-edit-sub]").forEach(btn => {
      btn.addEventListener("click", () => {
        const [catId, subId] = btn.getAttribute("data-edit-sub").split(":");
        const cat = state.categories.find(c => c.id === catId);
        if (!cat) return;
        const sub = cat.subcategories.find(s => s.id === subId);
        if (!sub) return;

        const chip = btn.closest(".subcat-chip");
        chip.innerHTML = `
          <input type="text" class="input-control" value="${escapeHTML(sub.name)}" style="padding:0.15rem 0.45rem; font-size:0.78rem; width:145px;" />
          <button type="button" class="btn-save-sub" style="color:var(--success); font-size:0.8rem;">✓</button>
          <button type="button" class="btn-cancel-sub" style="color:var(--text-muted); font-size:0.8rem;">&times;</button>
        `;
        const inp = chip.querySelector("input");
        inp.focus();
        inp.select();

        const commitSubEdit = () => {
          const newVal = inp.value.trim();
          if (newVal) {
            sub.name = newVal;
            saveAllData(true);
            renderAll();
            showToast("Subcategoría actualizada.", "success");
          }
          renderCategoriesManagerList();
        };

        chip.querySelector(".btn-save-sub").addEventListener("click", commitSubEdit);
        chip.querySelector(".btn-cancel-sub").addEventListener("click", () => renderCategoriesManagerList());
        inp.addEventListener("keydown", (e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commitSubEdit();
          } else if (e.key === "Escape") {
            renderCategoriesManagerList();
          }
        });
      });
    });

    listEl.querySelectorAll("[data-del-sub]").forEach(btn => {
      btn.addEventListener("click", () => {
        const [catId, subId] = btn.getAttribute("data-del-sub").split(":");
        const cat = state.categories.find(c => c.id === catId);
        if (cat) {
          cat.subcategories = cat.subcategories.filter(s => s.id !== subId);
          state.tasks.forEach(t => {
            if (t.categoryId === catId && t.subcategoryId === subId) {
              t.subcategoryId = "";
            }
          });
          saveAllData(true);
          renderCategoriesManagerList();
          renderAll();
          showToast("Subcategoría eliminada.", "info");
        }
      });
    });

    listEl.querySelectorAll("[data-edit-cat]").forEach(btn => {
      btn.addEventListener("click", () => {
        const catId = btn.getAttribute("data-edit-cat");
        const cat = state.categories.find(c => c.id === catId);
        if (!cat) return;
        const headerDiv = btn.closest(".cat-manager-header");
        headerDiv.innerHTML = `
          <div style="display:flex; flex-wrap:wrap; flex:1; gap:0.4rem; align-items:center;">
            <select class="input-control" id="editIcon_${catId}" style="width:auto; padding:0.35rem;">
              ${AVAILABLE_ICONS.map(ic => `<option value="${ic}" ${cat.icon === ic ? "selected" : ""}>${ic}</option>`).join("")}
            </select>
            <input type="text" class="input-control" id="editName_${catId}" value="${escapeHTML(cat.name)}" style="flex:1; min-width:160px; padding:0.35rem 0.6rem;" />
            <select class="input-control" id="editType_${catId}" style="width:auto; padding:0.35rem;">
              <option value="Proyecto" ${cat.type === "Proyecto" ? "selected" : ""}>Proyecto</option>
              <option value="Categoría" ${cat.type === "Categoría" ? "selected" : ""}>Categoría</option>
            </select>
            <input type="color" class="input-control" id="editColor_${catId}" value="${cat.color}" style="width:38px; height:34px; padding:2px; cursor:pointer;" />
            <button type="button" class="btn btn-primary" id="saveEdit_${catId}" style="padding:0.35rem 0.7rem;">Guardar</button>
            <button type="button" class="btn" id="cancelEdit_${catId}" style="padding:0.35rem 0.6rem;">Cancelar</button>
          </div>
        `;
        const inp = document.getElementById(`editName_${catId}`);
        inp.focus();
        inp.select();

        document.getElementById(`saveEdit_${catId}`).addEventListener("click", () => {
          const newName = inp.value.trim();
          if (newName) {
            cat.name = newName;
            cat.icon = document.getElementById(`editIcon_${catId}`).value;
            cat.type = document.getElementById(`editType_${catId}`).value;
            cat.color = document.getElementById(`editColor_${catId}`).value;
            saveAllData(true);
            renderAll();
            showToast(`${cat.type} actualizado correctamente.`, "success");
          }
          renderCategoriesManagerList();
        });

        document.getElementById(`cancelEdit_${catId}`).addEventListener("click", () => {
          renderCategoriesManagerList();
        });
      });
    });

    listEl.querySelectorAll("[data-toggle-archive]").forEach(btn => {
      btn.addEventListener("click", () => {
        const catId = btn.getAttribute("data-toggle-archive");
        const cat = state.categories.find(c => c.id === catId);
        if (!cat) return;

        if (!cat.archived) {
          openConfirmDialog({
            title: `Dar de baja ${cat.type}`,
            message: `¿Dar de baja "${cat.name}"? Sus actividades históricas se conservarán en los reportes y búsquedas, pero quedará marcado como inactivo.`,
            okText: "Dar de baja",
            okClass: "btn-primary",
            onConfirm: () => {
              cat.archived = true;
              saveAllData(true);
              renderCategoriesManagerList();
              renderAll();
              showToast(`${cat.type} "${cat.name}" dado de baja.`, "info");
            }
          });
        } else {
          cat.archived = false;
          saveAllData(true);
          renderCategoriesManagerList();
          renderAll();
          showToast(`${cat.type} "${cat.name}" reactivado.`, "success");
        }
      });
    });

    listEl.querySelectorAll("[data-del-cat]").forEach(btn => {
      btn.addEventListener("click", () => {
        promptDeleteCategoryOrProject(btn.getAttribute("data-del-cat"));
      });
    });
  }

  // ==========================================================================
  // RESPALDO Y PORTABILIDAD
  // ==========================================================================
  function buildBackupPayload() {
    return {
      app: "Agenda Personal Offline",
      version: 2,
      exportedAt: new Date().toISOString(),
      totalActivities: state.tasks.length,
      categories: state.categories,
      activities: state.tasks
    };
  }

  async function selectBackupDirectory() {
    if (!("showDirectoryPicker" in window)) {
      showToast("Tu navegador no soporta selección directa de carpetas. Usa 'Guardar como...' o 'Descargar copia rápida'.", "warning", 5500);
      return;
    }
    try {
      const dirHandle = await window.showDirectoryPicker({ mode: "readwrite" });
      state.directoryHandle = dirHandle;
      document.getElementById("selectedFolderName").textContent = `📁 ${dirHandle.name}`;
      document.getElementById("btnSaveToFolder").disabled = false;
      await writeBackupToDirectory(false);
    } catch (err) {
      if (err.name !== "AbortError") {
        showToast("No se pudo acceder a la carpeta seleccionada.", "danger");
      }
    }
  }

  async function writeBackupToDirectory(isSilent = false) {
    if (!state.directoryHandle) {
      if (!isSilent) showToast("Primero selecciona una carpeta destino.", "warning");
      return;
    }
    try {
      const perm = await state.directoryHandle.queryPermission({ mode: "readwrite" });
      if (perm !== "granted") {
        const req = await state.directoryHandle.requestPermission({ mode: "readwrite" });
        if (req !== "granted") {
          throw new Error("Permiso denegado");
        }
      }

      const fileHandle = await state.directoryHandle.getFileHandle("respaldo_agenda_personal.json", { create: true });
      const writable = await fileHandle.createWritable();
      const jsonStr = JSON.stringify(buildBackupPayload(), null, 2);
      await writable.write(jsonStr);
      await writable.close();

      const nowStr = new Date().toLocaleString("es-ES");
      state.lastFolderBackup = nowStr;
      document.getElementById("lastFolderBackupTime").textContent = nowStr;
      localStorage.setItem(BACKUP_META_KEY, JSON.stringify({
        folderName: state.directoryHandle.name,
        lastTime: nowStr
      }));

      if (!isSilent) {
        showToast(`Respaldo guardado en carpeta "${state.directoryHandle.name}".`, "success");
      }
    } catch (err) {
      if (!isSilent) {
        showToast("Error al escribir en la carpeta. Vuelve a seleccionarla o usa descarga directa.", "danger");
      }
    }
  }

  async function saveAsBackupJSON() {
    const jsonStr = JSON.stringify(buildBackupPayload(), null, 2);
    if ("showSaveFilePicker" in window) {
      try {
        const handle = await window.showSaveFilePicker({
          suggestedName: `respaldo_agenda_${getTodayStr()}.json`,
          types: [{
            description: "Archivo de Respaldo JSON",
            accept: { "application/json": [".json"] }
          }]
        });
        const writable = await handle.createWritable();
        await writable.write(jsonStr);
        await writable.close();
        showToast("Respaldo guardado en la ubicación elegida.", "success");
        return;
      } catch (err) {
        if (err.name === "AbortError") return;
      }
    }
    exportBackupJSON();
  }

  function exportBackupJSON() {
    const jsonStr = JSON.stringify(buildBackupPayload(), null, 2);
    const blob = new Blob([jsonStr], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = url;
    a.download = `respaldo_agenda_${getTodayStr()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast("Archivo de respaldo .json descargado.", "success");
  }

  function handleImportJSON(e) {
    const file = e.target.files[0];
    if (!file) return;

    const mode = document.getElementById("importMode").value;
    const reader = new FileReader();

    reader.onload = function (event) {
      try {
        const parsed = JSON.parse(event.target.result);
        const incomingTasks = Array.isArray(parsed) ? parsed : parsed.activities;
        const incomingCats = Array.isArray(parsed.categories) ? parsed.categories : [];

        if (!Array.isArray(incomingTasks)) {
          throw new Error("Formato de respaldo inválido.");
        }

        if (mode === "replace" && incomingCats.length > 0) {
          state.categories = incomingCats;
        } else if (incomingCats.length > 0) {
          const catMap = new Map(state.categories.map(c => [c.id, c]));
          incomingCats.forEach(c => {
            if (catMap.has(c.id)) {
              const existing = catMap.get(c.id);
              const subMap = new Map(existing.subcategories.map(s => [s.id, s]));
              (c.subcategories || []).forEach(s => subMap.set(s.id, s));
              existing.subcategories = Array.from(subMap.values());
            } else {
              catMap.set(c.id, c);
            }
          });
          state.categories = Array.from(catMap.values());
        }

        const sanitizedTasks = incomingTasks
          .filter(item => item && item.title && item.date)
          .map(item => migrateTaskCategory({
            id: item.id || generateId("act"),
            title: String(item.title),
            description: item.description ? String(item.description) : "",
            date: String(item.date),
            time: item.time ? String(item.time) : "08:00",
            categoryId: item.categoryId || "",
            category: item.category || "",
            subcategoryId: item.subcategoryId || "",
            priority: ["Alta", "Media", "Baja"].includes(item.priority) ? item.priority : "Media",
            status: item.status === "Completada" ? "Completada" : "Pendiente",
            createdAt: item.createdAt || new Date().toISOString()
          }));

        if (mode === "replace") {
          state.tasks = sanitizedTasks;
        } else {
          const map = new Map(state.tasks.map(t => [t.id, t]));
          sanitizedTasks.forEach(item => map.set(item.id, item));
          state.tasks = Array.from(map.values());
        }

        saveAllData(false);
        renderAll();
        document.getElementById("backupModal").classList.remove("open");
        showToast(`Se cargaron ${sanitizedTasks.length} actividades exitosamente.`, "success");
      } catch (err) {
        showToast("El archivo seleccionado no es un respaldo válido de la agenda.", "danger");
      } finally {
        e.target.value = "";
      }
    };

    reader.readAsText(file);
  }

  function exportCSV() {
    const headers = ["Fecha", "Hora", "Título", "Categoría / Proyecto", "Subcategoría", "Prioridad", "Estado", "Descripción"];
    const rows = state.tasks.map(t => {
      const cat = getCategoryById(t.categoryId);
      const subName = getSubcategoryName(cat, t.subcategoryId);
      return [
        t.date,
        t.time,
        `"${(t.title || "").replace(/"/g, '""')}"`,
        `"${(cat.name || "").replace(/"/g, '""')}"`,
        `"${(subName || "").replace(/"/g, '""')}"`,
        t.priority,
        t.status,
        `"${(t.description || "").replace(/"/g, '""').replace(/\n/g, " ")}"`
      ];
    });

    const csvContent = "\uFEFF" + [headers.join(","), ...rows.map(r => r.join(","))].join("\n");
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);

    const a = document.createElement("a");
    a.href = url;
    a.download = `agenda_actividades_${getTodayStr()}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast("Reporte CSV descargado para Excel.", "success");
  }

  function clearExampleData() {
    const examplesCount = state.tasks.filter(t => t.isExample).length;
    if (examplesCount === 0) {
      showToast("No hay datos de ejemplo pendientes por limpiar.", "info");
      return;
    }
    state.tasks = state.tasks.filter(t => !t.isExample);
    saveAllData(true);
    renderAll();
    showToast(`Se eliminaron ${examplesCount} actividades de ejemplo.`, "success");
  }

  // ==========================================================================
  // RECORDATORIOS EN TIEMPO REAL Y TEMA
  // ==========================================================================
  function checkRealTimeReminders() {
    const now = Date.now();
    state.tasks.forEach(task => {
      if (task.status !== "Pendiente") return;
      if (state.notifiedIds.has(task.id)) return;

      const targetTime = parseTaskDateTime(task).getTime();
      const diffMs = targetTime - now;

      if (diffMs <= 5 * 60 * 1000 && diffMs >= -2 * 60 * 1000) {
        state.notifiedIds.add(task.id);
        triggerSystemNotification(task);
      }
    });
  }

  function toggleNotificationsPermission() {
    state.soundEnabled = !state.soundEnabled;
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().then(perm => {
        if (perm === "granted") {
          showToast("Notificaciones del navegador activadas.", "success");
        }
      });
    }
    playReminderSound();
    showToast(
      state.soundEnabled ? "Alertas sonoras activadas." : "Alertas sonoras silenciadas.",
      "info"
    );
  }

  function initTheme() {
    const savedTheme = localStorage.getItem(THEME_KEY);
    const prefersDark = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches;
    const theme = savedTheme || (prefersDark ? "dark" : "light");
    applyTheme(theme);
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_KEY, theme);
    const icon = document.getElementById("themeIcon");
    if (theme === "dark") {
      icon.innerHTML = `<circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line>`;
    } else {
      icon.innerHTML = `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path>`;
    }
  }

  // ==========================================================================
  // INICIALIZACIÓN
  // ==========================================================================
  function init() {
    initTheme();
    loadTasks();

    const now = new Date();
    document.getElementById("currentDateDisplay").textContent = now.toLocaleDateString("es-ES", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric"
    });

    document.getElementById("btnNewTask").addEventListener("click", () => openTaskModal());
    document.getElementById("btnManageCategories").addEventListener("click", openCategoriesManager);
    document.getElementById("btnOpenBackup").addEventListener("click", () => {
      document.getElementById("backupModal").classList.add("open");
    });
    document.getElementById("btnNotifToggle").addEventListener("click", toggleNotificationsPermission);
    document.getElementById("btnThemeToggle").addEventListener("click", () => {
      const current = document.documentElement.getAttribute("data-theme");
      applyTheme(current === "dark" ? "light" : "dark");
    });

    document.getElementById("btnToggleWeeklyDrawer").addEventListener("click", () => {
      state.weeklyDrawerOpen = !state.weeklyDrawerOpen;
      document.getElementById("btnToggleWeeklyDrawer").textContent = state.weeklyDrawerOpen
        ? "🔼 Ocultar resumen semanal"
        : "📆 Ver resumen semanal";
      renderRemindersBanner();
    });

    document.getElementById("btnPrevMonth").addEventListener("click", () => {
      state.calMonth--;
      if (state.calMonth < 0) {
        state.calMonth = 11;
        state.calYear--;
      }
      renderCalendar();
    });

    document.getElementById("btnNextMonth").addEventListener("click", () => {
      state.calMonth++;
      if (state.calMonth > 11) {
        state.calMonth = 0;
        state.calYear++;
      }
      renderCalendar();
    });

    document.getElementById("btnGoToday").addEventListener("click", () => {
      const today = new Date();
      state.calYear = today.getFullYear();
      state.calMonth = today.getMonth();
      state.selectedDate = getTodayStr();
      const tabDate = document.getElementById("tabSelectedDate");
      tabDate.style.display = "inline-block";
      tabDate.textContent = "Fecha: Hoy";
      setFilter("DATE");
    });

    document.getElementById("searchInput").addEventListener("input", (e) => {
      state.searchQuery = e.target.value;
      renderTasksList();
    });

    document.getElementById("categoryFilter").addEventListener("change", (e) => {
      state.categoryFilter = e.target.value;
      state.subcategoryFilter = "ALL";
      updateFilterSubcategoryDropdown();
      renderProjectsQuickBar();
      renderTasksList();
    });

    document.getElementById("subcategoryFilter").addEventListener("change", (e) => {
      state.subcategoryFilter = e.target.value;
      renderTasksList();
    });

    document.querySelectorAll("#filterTabs .tab-btn").forEach(btn => {
      btn.addEventListener("click", () => setFilter(btn.getAttribute("data-filter")));
    });

    document.getElementById("taskCategory").addEventListener("change", () => updateTaskSubcategoryDropdown());
    document.getElementById("taskForm").addEventListener("submit", handleSaveTask);
    document.getElementById("btnCloseTaskModal").addEventListener("click", closeTaskModal);
    document.getElementById("btnCancelTask").addEventListener("click", closeTaskModal);

    document.getElementById("newCategoryForm").addEventListener("submit", handleCreateCategory);
    document.getElementById("btnCloseCategoriesModal").addEventListener("click", () => {
      document.getElementById("categoriesModal").classList.remove("open");
    });
    document.getElementById("btnDoneCategories").addEventListener("click", () => {
      document.getElementById("categoriesModal").classList.remove("open");
    });

    document.getElementById("btnSelectFolder").addEventListener("click", selectBackupDirectory);
    document.getElementById("btnSaveToFolder").addEventListener("click", () => writeBackupToDirectory(false));
    document.getElementById("chkAutoBackupFolder").addEventListener("change", (e) => {
      if (e.target.checked && !state.directoryHandle) {
        e.target.checked = false;
        showToast("Primero selecciona una carpeta destino para activar el auto-respaldo.", "warning");
        return;
      }
      state.autoBackupToFolder = e.target.checked;
      showToast(state.autoBackupToFolder ? "Auto-respaldo en carpeta activado." : "Auto-respaldo desactivado.", "info");
    });
    document.getElementById("btnSaveAsJSON").addEventListener("click", saveAsBackupJSON);
    document.getElementById("btnExportJSON").addEventListener("click", exportBackupJSON);
    document.getElementById("fileImportJSON").addEventListener("change", handleImportJSON);
    document.getElementById("btnExportCSV").addEventListener("click", exportCSV);
    document.getElementById("btnClearExamples").addEventListener("click", clearExampleData);
    document.getElementById("btnPrintPDF").addEventListener("click", () => {
      document.getElementById("backupModal").classList.remove("open");
      setTimeout(() => window.print(), 200);
    });
    document.getElementById("btnCloseBackupModal").addEventListener("click", () => {
      document.getElementById("backupModal").classList.remove("open");
    });
    document.getElementById("btnDoneBackup").addEventListener("click", () => {
      document.getElementById("backupModal").classList.remove("open");
    });

    document.getElementById("btnConfirmCancel").addEventListener("click", () => {
      document.getElementById("confirmModal").classList.remove("open");
      confirmCallback = null;
    });
    document.getElementById("btnConfirmOk").addEventListener("click", () => {
      document.getElementById("confirmModal").classList.remove("open");
      if (typeof confirmCallback === "function") confirmCallback();
      confirmCallback = null;
    });

    document.querySelectorAll(".modal-backdrop").forEach(backdrop => {
      backdrop.addEventListener("click", (e) => {
        if (e.target === backdrop) backdrop.classList.remove("open");
      });
    });

    renderAll();
    initFirebaseSync();
    checkRealTimeReminders();
    setInterval(checkRealTimeReminders, 30000);
  }

  window.addEventListener("DOMContentLoaded", init);
})();