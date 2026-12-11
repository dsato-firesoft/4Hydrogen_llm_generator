import { CorpusWorkspace, GlossaryEntry } from "../types/corpus";

const DB_NAME = "zipup-loader-db";
const DB_VERSION = 1;
const STORE_WORKSPACE = "workspace";
const STORE_GLOSSARY = "glossary";
const ACTIVE_WORKSPACE_KEY = "active-corpus";
const GLOSSARY_KEY = "active-glossary";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_WORKSPACE)) {
        db.createObjectStore(STORE_WORKSPACE);
      }
      if (!db.objectStoreNames.contains(STORE_GLOSSARY)) {
        db.createObjectStore(STORE_GLOSSARY);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveWorkspaceToDb(workspace: CorpusWorkspace | null): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_WORKSPACE, "readwrite");
    const store = tx.objectStore(STORE_WORKSPACE);
    if (workspace) {
      store.put(workspace, ACTIVE_WORKSPACE_KEY);
    } else {
      store.delete(ACTIVE_WORKSPACE_KEY);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadWorkspaceFromDb(): Promise<CorpusWorkspace | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_WORKSPACE, "readonly");
    const store = tx.objectStore(STORE_WORKSPACE);
    const req = store.get(ACTIVE_WORKSPACE_KEY);
    req.onsuccess = () => resolve((req.result as CorpusWorkspace) ?? null);
    req.onerror = () => reject(req.error);
  });
}

export async function saveGlossaryToDb(glossary: GlossaryEntry[]): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_GLOSSARY, "readwrite");
    const store = tx.objectStore(STORE_GLOSSARY);
    store.put(glossary, GLOSSARY_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadGlossaryFromDb(): Promise<GlossaryEntry[] | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_GLOSSARY, "readonly");
    const store = tx.objectStore(STORE_GLOSSARY);
    const req = store.get(GLOSSARY_KEY);
    req.onsuccess = () => resolve((req.result as GlossaryEntry[]) ?? null);
    req.onerror = () => reject(req.error);
  });
}
