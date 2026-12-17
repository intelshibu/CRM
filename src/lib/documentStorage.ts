const DB_NAME = 'ShivEnterpriseERP_Documents';
const DB_VERSION = 1;
const STORE_NAME = 'files';

interface StoredFileRecord {
  id: string;
  fileName: string;
  fileType: string;
  blob: Blob;
  updatedAt: number;
}

function openDocumentDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open document storage.'));
  });
}

export async function saveDocumentFile(docId: string, file: File): Promise<void> {
  const db = await openDocumentDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const store = tx.objectStore(STORE_NAME);
    const record: StoredFileRecord = {
      id: docId,
      fileName: file.name,
      fileType: file.type || 'application/octet-stream',
      blob: file,
      updatedAt: Date.now(),
    };
    store.put(record);
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error ?? new Error('Failed to save document file.'));
    };
  });
}

export async function getDocumentFile(
  docId: string,
): Promise<{ fileName: string; fileType: string; blob: Blob } | null> {
  const db = await openDocumentDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const store = tx.objectStore(STORE_NAME);
    const req = store.get(docId);
    req.onsuccess = () => {
      db.close();
      const res = req.result as StoredFileRecord | undefined;
      if (!res) {
        resolve(null);
      } else {
        resolve({ fileName: res.fileName, fileType: res.fileType, blob: res.blob });
      }
    };
    req.onerror = () => {
      db.close();
      reject(req.error ?? new Error('Failed to read document file.'));
    };
  });
}

export async function deleteDocumentFile(docId: string): Promise<void> {
  try {
    const db = await openDocumentDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(docId);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Failed to delete document file.'));
      };
    });
  } catch {
    // Ignore cleanup errors if IndexedDB is unavailable
  }
}
