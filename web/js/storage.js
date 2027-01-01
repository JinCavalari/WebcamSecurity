"use strict";

/* =========================================
   ARMAZENAMENTO CIRCULAR
========================================= */

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return "0 MB";
  }

  const units = ["B", "KB", "MB", "GB", "TB"];
  const index = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1
  );

  const value = bytes / Math.pow(1024, index);

  return value.toFixed(index >= 2 ? 2 : 0) +
    " " + units[index];
}

async function getStoredUsage() {
  const recordings = await getAllMetadata();

  return recordings.reduce(
    (total, item) => total + (item.size || 0),
    0
  );
}

async function makeStorageRoom(incomingBytes) {
  if (incomingBytes > STORAGE_LIMIT_BYTES) {
    throw new Error(
      "Esta gravação sozinha ultrapassa o limite de 10 GB."
    );
  }

  let recordings = await getAllMetadata();

  recordings.sort(
    (a, b) => a.createdAt - b.createdAt
  );

  let usedBytes = recordings.reduce(
    (total, item) => total + (item.size || 0),
    0
  );

  while (
    usedBytes + incomingBytes > STORAGE_LIMIT_BYTES &&
    recordings.length > 0
  ) {
    const oldest = recordings.shift();

    await deleteStoredRecording(oldest.id);

    usedBytes -= oldest.size || 0;

    setStatus(
      "storageStatus",
      "Liberando espaço: removendo gravação antiga..."
    );
  }

  if (usedBytes + incomingBytes > STORAGE_LIMIT_BYTES) {
    throw new Error(
      "Não foi possível liberar espaço suficiente."
    );
  }
}

async function requestPersistentStorage() {
  if (!navigator.storage) {
    setStatus(
      "persistenceStatus",
      "Seu navegador não informa o estado do armazenamento persistente."
    );

    return false;
  }

  try {
    if (navigator.storage.persist) {
      const alreadyPersistent =
        await navigator.storage.persisted();

      const persistent = alreadyPersistent ||
        await navigator.storage.persist();

      setStatus(
        "persistenceStatus",
        persistent
          ? "Armazenamento persistente concedido pelo navegador."
          : "O navegador não concedeu armazenamento persistente. Os dados ainda podem ser removidos pelo sistema."
      );

      return persistent;
    }
  } catch (error) {
    console.warn("Não foi possível solicitar persistência:", error);
  }

  setStatus(
    "persistenceStatus",
    "Não foi possível confirmar a persistência do armazenamento."
  );

  return false;
}

async function updateStorageDisplay() {
  try {
    const usedBytes = await getStoredUsage();

    const percentage = Math.min(
      100,
      (usedBytes / STORAGE_LIMIT_BYTES) * 100
    );

    $("storageUsed").textContent =
      formatBytes(usedBytes) + " utilizados";

    $("storagePercent").textContent =
      percentage.toFixed(1) + "%";

    $("storageBarFill").style.width =
      percentage + "%";

    if (navigator.storage?.estimate) {
      const estimate = await navigator.storage.estimate();

      const quota = estimate.quota || 0;

      if (quota > 0 && quota < STORAGE_LIMIT_BYTES) {
        setStatus(
          "storageStatus",
          "O navegador informa uma cota de " +
          formatBytes(quota) +
          ". O limite de 10 GB depende do espaço e da cota efetivamente disponibilizados pelo Android."
        );
      } else {
        setStatus(
          "storageStatus",
          "Armazenamento local: " +
          formatBytes(usedBytes) +
          " de 10 GB utilizados."
        );
      }
    } else {
      setStatus(
        "storageStatus",
        "Armazenamento local: " +
        formatBytes(usedBytes) +
        " de 10 GB utilizados."
      );
    }
  } catch (error) {
    console.error(error);

    setStatus(
      "storageStatus",
      "Erro ao consultar armazenamento: " + error.message
    );
  }
}
