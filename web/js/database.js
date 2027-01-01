"use strict";

/* =========================================
   BANCO DE DADOS INDEXEDDB
========================================= */

function openDatabase() {
  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = event => {
      const db = event.target.result;

      if (!db.objectStoreNames.contains("recordings")) {
        const store = db.createObjectStore("recordings", {
          keyPath: "id",
          autoIncrement: true
        });

        store.createIndex("createdAt", "createdAt", {
          unique: false
        });
      }

      if (!db.objectStoreNames.contains("videoBlobs")) {
        db.createObjectStore("videoBlobs", {
          keyPath: "id"
        });
      }
    };

    request.onsuccess = () => {
      const db = request.result;

      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };

      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };

    request.onblocked = () => {
      console.warn("A abertura do banco foi bloqueada.");
    };
  });

  return dbPromise;
}

function getAllMetadata() {
  return openDatabase().then(db => {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(
        "recordings",
        "readonly"
      );

      const request = transaction
        .objectStore("recordings")
        .getAll();

      request.onsuccess = () => {
        resolve(request.result || []);
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  });
}

function getStoredBlob(id) {
  return openDatabase().then(db => {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(
        "videoBlobs",
        "readonly"
      );

      const request = transaction
        .objectStore("videoBlobs")
        .get(id);

      request.onsuccess = () => {
        resolve(request.result ? request.result.blob : null);
      };

      request.onerror = () => {
        reject(request.error);
      };
    });
  });
}

function deleteStoredRecording(id) {
  return openDatabase().then(db => {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(
        ["recordings", "videoBlobs"],
        "readwrite"
      );

      transaction.objectStore("recordings").delete(id);
      transaction.objectStore("videoBlobs").delete(id);

      transaction.oncomplete = () => resolve();

      transaction.onerror = () => {
        reject(transaction.error);
      };

      transaction.onabort = () => {
        reject(transaction.error || new Error("Exclusão cancelada."));
      };
    });
  });
}

function insertRecording(metadata, blob) {
  return openDatabase().then(db => {
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(
        ["recordings", "videoBlobs"],
        "readwrite"
      );

      const metadataStore = transaction.objectStore("recordings");
      const blobStore = transaction.objectStore("videoBlobs");

      const request = metadataStore.add(metadata);

      request.onsuccess = () => {
        const id = request.result;

        blobStore.add({
          id,
          blob
        });
      };

      transaction.oncomplete = () => {
        resolve();
      };

      transaction.onerror = () => {
        reject(transaction.error);
      };

      transaction.onabort = () => {
        reject(
          transaction.error ||
          new Error("Não foi possível salvar a gravação.")
        );
      };
    });
  });
}
