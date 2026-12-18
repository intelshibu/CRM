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

export async function saveDocumentBlob(
  docId: string,
  blob: Blob,
  fileName: string,
  fileType: string,
): Promise<void> {
  try {
    const db = await openDocumentDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const record: StoredFileRecord = {
        id: docId,
        fileName,
        fileType: fileType || 'application/octet-stream',
        blob,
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
  } catch {
    // IndexedDB is a local cache; cloud storage remains primary when unavailable (e.g. private mode).
  }
}

export async function saveDocumentFile(docId: string, file: File): Promise<void> {
  await saveDocumentBlob(docId, file, file.name, file.type || 'application/octet-stream');
}

export async function getDocumentFile(
  docId: string,
): Promise<{ fileName: string; fileType: string; blob: Blob } | null> {
  try {
    const db = await openDocumentDb();
    return await new Promise((resolve, reject) => {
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
  } catch {
    return null;
  }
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

function uint8ToBase64(bytes: Uint8Array): string {
  const SLICE = 0x8000; // 32 KB per String.fromCharCode call to prevent call stack overflow
  let binary = '';
  for (let i = 0; i < bytes.length; i += SLICE) {
    const sub = bytes.subarray(i, Math.min(i + SLICE, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function blobToBase64Chunks(blob: Blob, chunkRawBytes: number): Promise<string[]> {
  const buf = await blob.arrayBuffer();
  const bytes = new Uint8Array(buf);
  if (bytes.length === 0) {
    throw new Error('Selected file is empty and cannot be uploaded.');
  }
  const chunks: string[] = [];
  for (let offset = 0; offset < bytes.length; offset += chunkRawBytes) {
    const slice = bytes.subarray(offset, Math.min(offset + chunkRawBytes, bytes.length));
    chunks.push(uint8ToBase64(slice));
  }
  return chunks;
}

export function base64ChunksToBlob(base64Chunks: string[], fileType: string): Blob {
  const parts: Uint8Array<ArrayBuffer>[] = base64Chunks.map((chunk) => base64ToUint8(chunk));
  return new Blob(parts, { type: fileType || 'application/octet-stream' });
}
