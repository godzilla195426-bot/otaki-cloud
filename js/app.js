import { IndexedDBFileRepository } from "./store.js";

const STORAGE_LIMIT = 5 * 1024 ** 3;
const DOCUMENT_EXTENSIONS = new Set(["pdf", "doc", "docx", "txt", "md", "rtf", "odt", "xls", "xlsx", "csv", "ppt", "pptx", "json"]);
const state = {
  repository: new IndexedDBFileRepository(),
  files: [],
  section: "drive",
  folderId: null,
  search: "",
  filter: "all",
  view: "grid",
  menu: null,
  toastTimer: null
};

const el = selector => document.querySelector(selector);
const grid = el("#fileGrid");
const modalBackdrop = el("#modalBackdrop");

function id() {
  return crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function extension(name) {
  return name.includes(".") ? name.split(".").pop().toLowerCase() : "";
}

function fileType(file) {
  if (file.kind === "folder") return "folder";
  if (file.mime?.startsWith("image/")) return "image";
  if (file.mime?.startsWith("text/") || DOCUMENT_EXTENSIONS.has(extension(file.name)) || file.mime?.includes("pdf")) return "document";
  return "other";
}

function iconFor(file) {
  if (file.kind === "folder") return "▰";
  const type = fileType(file);
  if (type === "image") return "▧";
  if (type === "document") return extension(file.name) === "pdf" ? "▤" : "▧";
  return "◇";
}

function formatSize(bytes) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`;
}

function formatDate(timestamp) {
  if (!timestamp) return "—";
  return new Intl.DateTimeFormat("es", { day: "numeric", month: "short", year: "numeric" }).format(new Date(timestamp));
}

function showToast(message) {
  const toast = el("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
}

async function refresh() {
  state.files = await state.repository.getAll();
  render();
}

function visibleFiles() {
  let items = state.files;
  if (state.section === "trash") items = items.filter(file => file.trashed);
  else {
    items = items.filter(file => !file.trashed);
    if (state.section === "favorites") items = items.filter(file => file.favorite);
    else if (state.section === "recent") items = items.filter(file => file.lastOpened || file.createdAt)
      .sort((a, b) => (b.lastOpened || b.createdAt) - (a.lastOpened || a.createdAt));
    else if (!state.search) items = items.filter(file => file.parentId === state.folderId);
  }
  if (state.search) {
    const term = state.search.toLocaleLowerCase("es");
    items = items.filter(file => file.name.toLocaleLowerCase("es").includes(term));
  }
  if (state.section !== "trash" && state.filter !== "all") {
    items = items.filter(file => fileType(file) === state.filter);
  }
  if (state.section === "drive" && !state.search) {
    items = items.slice().sort((a, b) => (a.kind === "folder" ? 0 : 1) - (b.kind === "folder" ? 0 : 1) || a.name.localeCompare(b.name, "es"));
  }
  return items;
}

function renderBreadcrumbs() {
  const breadcrumbs = el("#breadcrumbs");
  if (state.section !== "drive" || !state.folderId || state.search) {
    breadcrumbs.innerHTML = "";
    return;
  }
  const folder = state.files.find(file => file.id === state.folderId);
  if (!folder) {
    state.folderId = null;
    breadcrumbs.innerHTML = "";
    return;
  }
  const ancestors = [];
  let current = folder;
  while (current) {
    ancestors.unshift(current);
    current = state.files.find(file => file.id === current.parentId && file.kind === "folder");
  }
  breadcrumbs.innerHTML = `<button data-breadcrumb="root">Mi unidad</button>${ancestors.map((item, index) =>
    `<span>›</span><button class="${index === ancestors.length - 1 ? "current-crumb" : ""}" data-breadcrumb="${escapeHTML(item.id)}">${escapeHTML(item.name)}</button>`
  ).join("")}`;
  breadcrumbs.querySelectorAll("[data-breadcrumb]").forEach(button => button.addEventListener("click", () => {
    state.folderId = button.dataset.breadcrumb === "root" ? null : button.dataset.breadcrumb;
    render();
  }));
}

function updateHeading() {
  const titles = { drive: "Mi unidad", recent: "Recientes", favorites: "Favoritos", trash: "Papelera" };
  el("#pageTitle").innerHTML = `${escapeHTML(titles[state.section])}<span class="heading-period">.</span>`;
  el("#eyebrow").textContent = state.section === "drive" ? "TU ESPACIO PERSONAL" : "TODO, EN SU LUGAR";
  el("#newFolderButton").hidden = state.section !== "drive" || Boolean(state.search);
  document.querySelectorAll(".nav-link").forEach(button => button.classList.toggle("active", button.dataset.section === state.section));
}

function updateStorage() {
  const bytes = state.files.filter(file => !file.trashed && file.kind !== "folder").reduce((total, file) => total + (file.size || 0), 0);
  const percent = Math.min(bytes / STORAGE_LIMIT * 100, 100);
  el("#storageLabel").textContent = `${formatSize(bytes)} de 5 GB`;
  el("#storageBar").style.width = `${Math.max(percent, bytes ? 1 : 0)}%`;
  el("#storageCaption").textContent = bytes >= STORAGE_LIMIT ? "Tu espacio está completo." : bytes > STORAGE_LIMIT * 0.8 ? "Tu espacio empieza a llenarse." : "Tu espacio está listo para ti.";
}

function previewMarkup(file) {
  if (file.kind === "folder") return `<div class="file-type-icon">▰</div>`;
  if (file.mime?.startsWith("image/") && file.blob) return `<img src="${URL.createObjectURL(file.blob)}" alt="">`;
  const image = fileType(file) === "image";
  return `<div class="file-type-icon">${iconFor(file)}</div>`;
}

function renderCard(file) {
  const folder = file.kind === "folder";
  const menuName = escapeHTML(file.name);
  return `<article class="file-card" data-card="${escapeHTML(file.id)}">
    <div class="file-preview ${!folder && fileType(file) === "image" ? "image-placeholder" : ""}" data-open="${escapeHTML(file.id)}" ${folder ? `aria-label="Abrir carpeta ${menuName}"` : `aria-label="Vista previa de ${menuName}"`}>
      ${previewMarkup(file)}${folder ? "" : '<span class="preview-open" aria-hidden="true">↗</span>'}
    </div>
    <div class="file-meta">
      <span class="file-kind ${folder ? "folder-kind" : ""}">${iconFor(file)}</span>
      <div class="file-info"><div class="file-name" data-open="${escapeHTML(file.id)}">${menuName}</div>
        <div class="file-subtitle">${folder ? "Carpeta" : `${formatSize(file.size)} · ${formatDate(file.createdAt)}`}</div></div>
      ${file.favorite ? '<span class="favorite-mark" title="Favorito">♥</span>' : ""}
      <button class="file-more" data-menu="${escapeHTML(file.id)}" aria-label="Más opciones para ${menuName}">···</button>
    </div>
  </article>`;
}

function render() {
  updateHeading();
  renderBreadcrumbs();
  updateStorage();
  el("#clearSearch").hidden = !state.search;
  const items = visibleFiles();
  grid.classList.toggle("list-view", state.view === "list");
  grid.innerHTML = items.map(renderCard).join("");
  grid.querySelectorAll("[data-open]").forEach(button => button.addEventListener("click", () => openItem(button.dataset.open)));
  grid.querySelectorAll("[data-menu]").forEach(button => button.addEventListener("click", event => {
    event.stopPropagation();
    openMenu(button, button.dataset.menu);
  }));
  const count = items.length;
  el("#itemCount").textContent = `${count} ${count === 1 ? "elemento" : "elementos"}`;
  el("#footerCount").textContent = `${state.files.filter(file => !file.trashed).length} archivos y carpetas`;
  const empty = count === 0;
  el("#emptyState").hidden = !empty;
  grid.hidden = empty;
  const emptyTrash = state.section === "trash";
  el("#emptyTitle").textContent = emptyTrash ? "La papelera está vacía." : state.search ? "No encontramos ese archivo." : "Un espacio para tus ideas.";
  el("#emptyMessage").textContent = emptyTrash ? "Los archivos que elimines aparecerán aquí." : state.search ? "Prueba con otro nombre o cambia los filtros." : "Sube tu primer archivo o crea una carpeta para empezar.";
  el("#emptyUpload").hidden = emptyTrash || Boolean(state.search);
  el("#emptyUpload").textContent = "Subir un archivo ↗";
  el("#dropHint").style.display = state.section === "drive" ? "" : "none";
}

function openItem(fileId) {
  const file = state.files.find(entry => entry.id === fileId);
  if (!file) return;
  if (file.kind === "folder" && !file.trashed) {
    state.section = "drive";
    state.folderId = file.id;
    render();
    return;
  }
  if (file.trashed) return;
  file.lastOpened = Date.now();
  state.repository.put(file).then(() => render()).catch(error => showToast(`No se pudo actualizar: ${error.message}`));
  showPreview(file);
}

function closeMenu() {
  state.menu?.remove();
  state.menu = null;
}

function openMenu(anchor, fileId) {
  closeMenu();
  const file = state.files.find(entry => entry.id === fileId);
  if (!file) return;
  const menu = document.createElement("div");
  menu.className = "context-menu";
  const entries = file.trashed
    ? [["restore", "Restaurar"], ["delete", "Eliminar definitivamente"]]
    : [
      ["preview", "Vista previa"],
      ["download", "Descargar"],
      ["favorite", file.favorite ? "Quitar de favoritos" : "Añadir a favoritos"],
      ["rename", "Cambiar nombre"],
      ["move", "Mover a carpeta"],
      ["trash", "Mover a la papelera"]
    ];
  menu.innerHTML = entries.map(([action, label]) => `<button data-action="${action}" class="${action === "delete" || action === "trash" ? "danger-item" : ""}">${label}</button>`).join("<hr>");
  document.body.append(menu);
  const rect = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(rect.right - 180, innerWidth - 188))}px`;
  menu.style.top = `${Math.min(rect.bottom + 5, innerHeight - menu.offsetHeight - 8)}px`;
  menu.addEventListener("click", event => {
    const action = event.target.closest("[data-action]")?.dataset.action;
    if (action) handleAction(action, file);
  });
  state.menu = menu;
}

async function handleAction(action, file) {
  closeMenu();
  try {
    if (action === "preview") openItem(file.id);
    if (action === "download") await downloadFile(file);
    if (action === "favorite") {
      file.favorite = !file.favorite;
      await state.repository.put(file);
      await refresh();
      showToast(file.favorite ? "Añadido a tus favoritos." : "Quitado de tus favoritos.");
    }
    if (action === "rename") showNameDialog("Cambiar nombre", "Escribe un nombre nuevo para este elemento.", file.name, async name => {
      file.name = name;
      await state.repository.put(file);
      await refresh();
      showToast("Nombre actualizado.");
    });
    if (action === "move") showMoveDialog(file);
    if (action === "trash") {
      await setTreeTrashed(file, true);
      await refresh();
      showToast("El archivo se movió a la papelera.");
    }
    if (action === "restore") {
      await setTreeTrashed(file, false);
      await refresh();
      showToast("Elemento restaurado.");
    }
    if (action === "delete") confirmDialog("Eliminar definitivamente", "Este elemento se eliminará para siempre. Esta acción no se puede deshacer.", async () => {
      await deleteTree(file.id);
      await refresh();
      showToast("Elemento eliminado definitivamente.");
    }, "Eliminar");
  } catch (error) {
    showToast(`No se pudo completar la acción: ${error.message}`);
  }
}

async function deleteTree(fileId) {
  const children = state.files.filter(file => file.parentId === fileId);
  for (const child of children) await deleteTree(child.id);
  await state.repository.delete(fileId);
}

async function setTreeTrashed(file, trashed) {
  file.trashed = trashed;
  if (trashed) file.trashedAt = Date.now();
  else delete file.trashedAt;
  await state.repository.put(file);
  if (file.kind === "folder") {
    const children = state.files.filter(entry => entry.parentId === file.id && entry.trashed !== trashed);
    for (const child of children) await setTreeTrashed(child, trashed);
  }
}

function downloadFile(file) {
  if (!file.blob) throw new Error("No hay datos disponibles para descargar.");
  const url = URL.createObjectURL(file.blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = file.name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function showModal(content, className = "") {
  const modal = el("#modal");
  modal.className = `modal ${className}`.trim();
  modal.innerHTML = content;
  modalBackdrop.hidden = false;
  modal.querySelector("input, button, select")?.focus();
}

function closeModal() {
  modalBackdrop.hidden = true;
  el("#modal").innerHTML = "";
}

function showNameDialog(title, description, initial, onSave) {
  showModal(`<h2 id="modalTitle">${title}</h2><p>${description}</p>
    <label class="modal-label" for="nameInput">Nombre</label><input class="modal-input" id="nameInput" maxlength="160" value="${escapeHTML(initial)}">
    <div class="modal-actions"><button data-cancel>Cancelar</button><button class="primary" data-save>Guardar</button></div>`);
  const input = el("#nameInput");
  input.select();
  el("[data-cancel]").addEventListener("click", closeModal);
  el("[data-save]").addEventListener("click", async () => {
    const name = input.value.trim();
    if (!name) { input.focus(); return; }
    closeModal();
    try { await onSave(name); }
    catch (error) { showToast(`No se pudo guardar el cambio: ${error.message}`); }
  });
  input.addEventListener("keydown", event => { if (event.key === "Enter") el("[data-save]").click(); });
}

function confirmDialog(title, description, onConfirm, confirmLabel = "Confirmar") {
  showModal(`<h2 id="modalTitle">${title}</h2><p>${description}</p><div class="modal-actions"><button data-cancel>Cancelar</button><button class="danger" data-confirm>${confirmLabel}</button></div>`);
  el("[data-cancel]").addEventListener("click", closeModal);
  el("[data-confirm]").addEventListener("click", async () => {
    closeModal();
    try { await onConfirm(); } catch (error) { showToast(`No se pudo completar la acción: ${error.message}`); }
  });
}

function showMoveDialog(file) {
  const folders = state.files.filter(entry => entry.kind === "folder" && !entry.trashed && entry.id !== file.id && !isDescendant(entry, file.id));
  showModal(`<h2 id="modalTitle">Mover a una carpeta</h2><p>Elige dónde quieres guardar “${escapeHTML(file.name)}”.</p>
    <label class="modal-label" for="folderSelect">Destino</label><select class="modal-select" id="folderSelect"><option value="">Mi unidad</option>
    ${folders.map(folder => `<option value="${escapeHTML(folder.id)}">${escapeHTML(folderPath(folder))}</option>`).join("")}</select>
    <div class="modal-actions"><button data-cancel>Cancelar</button><button class="primary" data-save>Mover aquí</button></div>`);
  el("[data-cancel]").addEventListener("click", closeModal);
  el("[data-save]").addEventListener("click", async () => {
    file.parentId = el("#folderSelect").value || null;
    closeModal();
    try { await state.repository.put(file); await refresh(); showToast("Elemento movido."); }
    catch (error) { showToast(`No se pudo mover el elemento: ${error.message}`); }
  });
}

function folderPath(folder) {
  const parts = [folder.name];
  let parent = state.files.find(file => file.id === folder.parentId);
  while (parent) { parts.unshift(parent.name); parent = state.files.find(file => file.id === parent.parentId); }
  return parts.join(" / ");
}

function isDescendant(folder, ancestorId) {
  let parentId = folder.parentId;
  while (parentId) {
    if (parentId === ancestorId) return true;
    parentId = state.files.find(file => file.id === parentId)?.parentId;
  }
  return false;
}

async function createFolder() {
  showNameDialog("Nueva carpeta", "Dale un nombre a tu nueva carpeta.", "", async name => {
    if (state.files.some(file => !file.trashed && file.parentId === state.folderId && file.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
      showToast("Ya existe un elemento con ese nombre en esta carpeta.");
      return;
    }
    await state.repository.put({ id: id(), name, kind: "folder", parentId: state.folderId, createdAt: Date.now(), favorite: false, trashed: false, size: 0 });
    await refresh();
    showToast(`Carpeta “${name}” creada.`);
  });
}

async function uploadFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  try {
    const currentSize = state.files.filter(file => !file.trashed && file.kind !== "folder").reduce((total, file) => total + file.size, 0);
    const incomingSize = files.reduce((total, file) => total + file.size, 0);
    if (currentSize + incomingSize > STORAGE_LIMIT) {
      showToast("La subida supera el límite local de 5 GB.");
      return;
    }
    for (const file of files) {
      await state.repository.put({
        id: id(), name: file.name, kind: "file", mime: file.type || "application/octet-stream",
        size: file.size, parentId: state.folderId, createdAt: Date.now(), favorite: false, trashed: false, blob: file
      });
    }
    await refresh();
    showToast(files.length === 1 ? "Archivo subido correctamente." : `${files.length} archivos subidos correctamente.`);
  } catch (error) {
    showToast(`No se pudieron guardar los archivos: ${error.message}`);
  }
}

function showPreview(file) {
  let body;
  if (file.mime?.startsWith("image/") && file.blob) {
    body = `<img src="${URL.createObjectURL(file.blob)}" alt="${escapeHTML(file.name)}">`;
  } else if (file.mime?.startsWith("text/") || ["txt", "md", "json", "csv", "log", "html", "css", "js"].includes(extension(file.name))) {
    body = `<div class="no-preview">Cargando vista previa…</div>`;
  } else {
    body = `<div class="no-preview"><div class="file-type-icon">${iconFor(file)}</div><p>La vista previa no está disponible para este tipo de archivo.</p><button class="empty-action" data-download>Descargar archivo ↗</button></div>`;
  }
  showModal(`<div class="preview-head"><h2 id="modalTitle">${escapeHTML(file.name)}</h2><button class="preview-close" aria-label="Cerrar">×</button></div><div class="preview-body">${body}</div>`, "preview-modal");
  el(".preview-close").addEventListener("click", closeModal);
  el("[data-download]")?.addEventListener("click", () => downloadFile(file));
  if (body.includes("Cargando vista previa")) {
    file.blob.text().then(text => {
      if (!modalBackdrop.hidden) el(".preview-body").innerHTML = `<pre>${escapeHTML(text.slice(0, 100_000))}${text.length > 100_000 ? "\n\n…Vista previa limitada a 100.000 caracteres." : ""}</pre>`;
    }).catch(error => {
      if (!modalBackdrop.hidden) el(".preview-body").innerHTML = `<div class="no-preview">No se pudo leer este archivo: ${escapeHTML(error.message)}</div>`;
    });
  }
}

function initEvents() {
  el("#uploadButton").addEventListener("click", () => el("#fileInput").click());
  el("#emptyUpload").addEventListener("click", () => el("#fileInput").click());
  el("#fileInput").addEventListener("change", event => {
    uploadFiles(event.target.files);
    event.target.value = "";
  });
  el("#newFolderButton").addEventListener("click", createFolder);
  el("#searchInput").addEventListener("input", event => { state.search = event.target.value.trim(); render(); });
  el("#clearSearch").addEventListener("click", () => { el("#searchInput").value = ""; state.search = ""; render(); el("#searchInput").focus(); });
  document.querySelectorAll(".nav-link").forEach(button => button.addEventListener("click", () => {
    state.section = button.dataset.section;
    state.folderId = null;
    state.search = "";
    el("#searchInput").value = "";
    state.filter = "all";
    document.querySelectorAll(".filter-chip").forEach(chip => chip.classList.toggle("selected", chip.dataset.filter === "all"));
    el("#sidebar").classList.remove("open");
    render();
  }));
  document.querySelectorAll(".filter-chip").forEach(button => button.addEventListener("click", () => {
    state.filter = button.dataset.filter;
    document.querySelectorAll(".filter-chip").forEach(chip => chip.classList.toggle("selected", chip === button));
    render();
  }));
  document.querySelectorAll(".view-button").forEach(button => button.addEventListener("click", () => {
    state.view = button.dataset.view;
    document.querySelectorAll(".view-button").forEach(view => view.classList.toggle("selected", view === button));
    render();
  }));
  el("#mobileMenu").addEventListener("click", () => el("#sidebar").classList.toggle("open"));
  const workspace = el("#dropZone");
  workspace.addEventListener("dragover", event => { event.preventDefault(); if (state.section === "drive") workspace.classList.add("drag-over"); });
  workspace.addEventListener("dragleave", event => { if (!workspace.contains(event.relatedTarget)) workspace.classList.remove("drag-over"); });
  workspace.addEventListener("drop", event => {
    event.preventDefault();
    workspace.classList.remove("drag-over");
    if (state.section === "drive") uploadFiles(event.dataTransfer.files);
  });
  document.addEventListener("click", event => { if (state.menu && !state.menu.contains(event.target)) closeMenu(); });
  modalBackdrop.addEventListener("click", event => { if (event.target === modalBackdrop) closeModal(); });
  document.addEventListener("keydown", event => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") { event.preventDefault(); el("#searchInput").focus(); }
    if (event.key === "Escape") { closeModal(); closeMenu(); el("#sidebar").classList.remove("open"); }
  });
}

initEvents();
refresh().catch(error => {
  showToast(`No se pudo iniciar el almacenamiento: ${error.message}`);
  el("#emptyTitle").textContent = "No se pudo abrir tu espacio.";
  el("#emptyMessage").textContent = "Revisa los permisos de almacenamiento de tu navegador y vuelve a cargar la página.";
  el("#emptyState").hidden = false;
  grid.hidden = true;
});
