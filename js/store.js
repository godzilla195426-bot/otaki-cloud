const DB_NAME = "alba-drive";
const DB_VERSION = 1;
const FILE_STORE = "files";
const META_STORE = "metadata";

// El repositorio mantiene separadas las operaciones de almacenamiento de la interfaz.
export class IndexedDBFileRepository {
  constructor() {
    this.database = this.openDatabase();
  }

  openDatabase() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in window)) {
        reject(new Error("Este navegador no permite almacenamiento local con IndexedDB."));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(FILE_STORE)) {
          const files = database.createObjectStore(FILE_STORE, { keyPath: "id" });
          files.createIndex("parentId", "parentId");
          files.createIndex("trashed", "trashed");
        }
        if (!database.objectStoreNames.contains(META_STORE)) {
          database.createObjectStore(META_STORE, { keyPath: "key" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("No se pudo abrir la base de datos local."));
      request.onblocked = () => reject(new Error("Cierra otras pestañas de Alba para actualizar el almacenamiento."));
    });
  }

  async request(storeName, mode, action) {
    const database = await this.database;
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      const request = action(transaction.objectStore(storeName));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error("No se pudo completar la operación de almacenamiento."));
      transaction.onabort = () => reject(transaction.error || new Error("La operación de almacenamiento fue cancelada."));
    });
  }

  getAll() { return this.request(FILE_STORE, "readonly", store => store.getAll()); }
  get(id) { return this.request(FILE_STORE, "readonly", store => store.get(id)); }
  put(record) { return this.request(FILE_STORE, "readwrite", store => store.put(record)); }
  delete(id) { return this.request(FILE_STORE, "readwrite", store => store.delete(id)); }
  async getSetting(key) {
    const value = await this.request(META_STORE, "readonly", store => store.get(key));
    return value?.value;
  }
  setSetting(key, value) { return this.request(META_STORE, "readwrite", store => store.put({ key, value })); }
}

// Adaptador de ejemplo para sustituir IndexedDB por una API remota.
export class CloudFileRepository {
  constructor({ baseUrl, fetchImpl = fetch }) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.fetchImpl = fetchImpl;
  }

  async request(path, options = {}) {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, options);
    if (!response.ok) throw new Error(`El servicio de archivos respondió con ${response.status}.`);
    return response.status === 204 ? undefined : response.json();
  }

  getAll() { return this.request("/files"); }
  get(id) { return this.request(`/files/${encodeURIComponent(id)}`); }
  put(record) { return this.request(`/files/${encodeURIComponent(record.id)}`, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(record) }); }
  delete(id) { return this.request(`/files/${encodeURIComponent(id)}`, { method: "DELETE" }); }
}
