/* Room Security PWA — protótipo inicial.
   Captura exige HTTPS e página ativa. Vídeos são enviados após finalizar cada evento. */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const DB_NAME = "room-security-db", STORE = "pending";
  const BUCKET = "recordings";
  let supabase = null, user = null, mediaStream = null, recorder = null;
  let chunks = [], recording = false, lastMotionAt = 0, recordingStartedAt = 0;
  let previous = null, detectorTimer = null, inactivityTimer = null;
  let selectedMime = "", currentObjectUrl = null;

  const video = $("preview");
  const canvas = document.createElement("canvas");
  canvas.width = 160; canvas.height = 120;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });

  function setStatus(message) { $("status").textContent = message; }
  function onlineStatus() {
    $("connection").textContent = navigator.onLine ? "Online" : "Offline";
  }
  window.addEventListener("online", () => { onlineStatus(); syncQueue(); });
  window.addEventListener("offline", onlineStatus);
  onlineStatus();

  function openDB() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }
  async function queueBlob(blob, metadata) {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).put({ id: metadata.id, blob, metadata, createdAt: Date.now() });
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    db.close(); await updateQueueCount();
  }
  async function getQueue() {
    const db = await openDB();
    const result = await new Promise((resolve, reject) => {
      const req = db.transaction(STORE).objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    db.close(); return result;
  }
  async function deleteQueued(id) {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, "readwrite");
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    });
    db.close(); await updateQueueCount();
  }
  async function updateQueueCount() {
    try { const q = await getQueue(); $("queueCount").textContent = `${q.length} vídeo(s)`; }
    catch { $("queueCount").textContent = "indisponível"; }
  }

  function initSupabase() {
    const url = $("supabaseUrl").value.trim();
    const key = $("supabaseKey").value.trim();
    if (!url || !key || !window.supabase) throw new Error("Informe a URL e a chave pública do Supabase.");
    if (!supabase || supabase.supabaseUrl !== url) {
      supabase = window.supabase.createClient(url, key, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
      });
      supabase.auth.onAuthStateChange((_event, session) => {
        user = session?.user || null;
        updateCloudUI();
      });
    }
    return supabase;
  }
  function updateCloudUI() {
    $("cloudStatus").textContent = user ? `Conectado: ${user.email}` : "Não autenticado";
    $("loginBtn").disabled = !!user;
    $("logoutBtn").disabled = !user;
  }
  $("loginBtn").addEventListener("click", async () => {
    try {
      const client = initSupabase();
      const { data, error } = await client.auth.signInWithPassword({
        email: $("email").value.trim(), password: $("password").value
      });
      if (error) throw error;
      user = data.user; updateCloudUI(); await loadRecordings(); await syncQueue();
    } catch (e) { alert("Falha no login: " + e.message); }
  });
  $("logoutBtn").addEventListener("click", async () => {
    if (supabase) await supabase.auth.signOut();
    user = null; updateCloudUI(); $("recordings").innerHTML = '<p class="empty">Sessão encerrada.</p>';
  });
  $("refreshBtn").addEventListener("click", loadRecordings);

  function chooseMime() {
    const candidates = ["video/mp4;codecs=h264,aac", "video/mp4", "video/webm;codecs=vp8,opus", "video/webm"];
    return candidates.find(type => MediaRecorder.isTypeSupported(type)) || "";
  }

  async function startMonitoring() {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("A câmera exige HTTPS. Abra o site pelo GitHub Pages.");
    }
    if (!window.MediaRecorder) throw new Error("Este navegador não oferece MediaRecorder.");
    mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      video: { facingMode: { ideal: "environment" }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 15, max: 20 } }
    });
    video.srcObject = mediaStream;
    video.style.display = "block";
    $("previewPlaceholder").style.display = "none";
    await video.play();
    selectedMime = chooseMime();
    if (!selectedMime) throw new Error("Nenhum formato MediaRecorder compatível foi encontrado.");
    $("formatState").textContent = selectedMime.includes("mp4") ? "MP4" : "WebM";
    if (!selectedMime.includes("mp4")) {
      setStatus("Aviso: navegador sem gravação MP4 nativa; este aparelho está usando WebM.");
    } else setStatus("Monitoramento ativo — aguardando movimento.");
    previous = null;
    detectorTimer = setInterval(detectMotion, 400);
    $("startBtn").disabled = true; $("stopBtn").disabled = false;
  }

  function detectMotion() {
    if (!video.videoWidth || video.readyState < 2) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
    if (previous) {
      let changed = 0;
      // Amostra a cada 4 pixels para reduzir CPU no Moto G7 Power.
      for (let p = 0; p < pixels.length; p += 16) {
        const d = Math.abs(pixels[p] - previous[p]) +
                  Math.abs(pixels[p + 1] - previous[p + 1]) +
                  Math.abs(pixels[p + 2] - previous[p + 2]);
        if (d > 65) changed++;
      }
      const sampleCount = (canvas.width * canvas.height) / 4;
      const percent = changed / sampleCount * 100;
      const threshold = Number($("sensitivity").value);
      if (percent >= threshold) {
        lastMotionAt = Date.now();
        $("motionIndicator").classList.add("show");
        $("motionState").textContent = `Movimento (${percent.toFixed(1)}%)`;
        if (!recording) startRecording();
      } else {
        $("motionIndicator").classList.remove("show");
        $("motionState").textContent = "Sem movimento";
      }
    }
    previous = new Uint8ClampedArray(pixels);
    if (recording && Date.now() - lastMotionAt > Number($("inactivity").value) * 1000) {
      stopRecording();
    }
  }

  function startRecording() {
    if (!mediaStream || recording) return;
    chunks = [];
    try {
      recorder = new MediaRecorder(mediaStream, { mimeType: selectedMime, videoBitsPerSecond: 650000, audioBitsPerSecond: 64000 });
    } catch (e) {
      setStatus("Não foi possível iniciar o gravador: " + e.message); return;
    }
    recordingStartedAt = Date.now();
    recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
    recorder.onerror = event => setStatus("Erro no gravador: " + (event.error?.message || "desconhecido"));
    recorder.onstop = finalizeRecording;
    recorder.start(1000);
    recording = true;
    $("recordingBadge").textContent = "GRAVANDO";
    $("recordingBadge").classList.add("active");
    setStatus("Movimento detectado — gravando áudio e vídeo.");
  }

  async function finalizeRecording() {
    const blob = new Blob(chunks, { type: selectedMime });
    const startedAt = new Date(recordingStartedAt);
    const id = `${Date.now()}-${crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`;
    const extension = selectedMime.includes("mp4") ? "mp4" : "webm";
    const metadata = {
      id, startedAt: startedAt.toISOString(), endedAt: new Date().toISOString(),
      durationSeconds: Math.max(0, Math.round((Date.now() - recordingStartedAt) / 1000)),
      mimeType: selectedMime, extension, sizeBytes: blob.size
    };
    if (blob.size > 0) {
      await queueBlob(blob, metadata);
      await syncQueue();
    }
    chunks = [];
    $("recordingBadge").textContent = "INATIVO";
    $("recordingBadge").classList.remove("active");
    setStatus("Evento encerrado. Aguardando movimento.");
  }

  function stopRecording() {
    if (recorder && recorder.state !== "inactive") recorder.stop();
    recording = false;
  }

  async function stopMonitoring() {
    clearInterval(detectorTimer); detectorTimer = null;
    if (recording) stopRecording();
    if (mediaStream) mediaStream.getTracks().forEach(track => track.stop());
    mediaStream = null; video.srcObject = null; video.style.display = "none";
    $("previewPlaceholder").style.display = "grid";
    $("startBtn").disabled = false; $("stopBtn").disabled = true;
    $("motionIndicator").classList.remove("show");
    $("motionState").textContent = "Parado";
    setStatus("Monitoramento parado.");
  }

  $("startBtn").addEventListener("click", async () => {
    try { await startMonitoring(); }
    catch (e) { alert("Não foi possível iniciar: " + e.message); await stopMonitoring(); }
  });
  $("stopBtn").addEventListener("click", stopMonitoring);

  async function syncQueue() {
    if (!user || !supabase || !navigator.onLine) return;
    let items;
    try { items = await getQueue(); } catch { return; }
    for (const item of items) {
      try {
        const { metadata, blob } = item;
        const path = `${user.id}/${metadata.id}.${metadata.extension}`;
        const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, blob, {
          contentType: metadata.mimeType, upsert: true
        });
        if (uploadError) throw uploadError;
        const { error: insertError } = await supabase.from("recordings").insert({
          id: metadata.id, user_id: user.id, storage_path: path,
          started_at: metadata.startedAt, ended_at: metadata.endedAt,
          duration_seconds: metadata.durationSeconds, mime_type: metadata.mimeType,
          size_bytes: metadata.sizeBytes
        });
        if (insertError) {
          // Evita duplicar o objeto se a inserção falhar; a fila permanece para intervenção.
          throw insertError;
        }
        await deleteQueued(metadata.id);
      } catch (e) {
        console.warn("Envio pendente:", e);
        setStatus("Há gravações aguardando envio: " + e.message);
        break;
      }
    }
    await loadRecordings();
  }

  async function purgeExpiredRecordings() {
    if (!user || !supabase) return;
    const cutoff = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: expired, error: queryError } = await supabase
      .from("recordings").select("id,storage_path").lt("started_at", cutoff);
    if (queryError || !expired?.length) return;
    const paths = expired.map(item => item.storage_path);
    const { error: storageError } = await supabase.storage.from(BUCKET).remove(paths);
    if (storageError) {
      console.warn("Não foi possível remover vídeos expirados:", storageError);
      return;
    }
    const ids = expired.map(item => item.id);
    const { error: deleteError } = await supabase.from("recordings").delete().in("id", ids);
    if (deleteError) console.warn("Não foi possível remover metadados expirados:", deleteError);
  }

  async function loadRecordings() {
    if (!user || !supabase) return;
    $("recordings").innerHTML = '<p class="empty">Carregando…</p>';
    await purgeExpiredRecordings();
    const { data, error } = await supabase.from("recordings")
      .select("id,storage_path,started_at,duration_seconds,size_bytes,mime_type")
      .order("started_at", { ascending: false }).limit(100);
    if (error) { $("recordings").innerHTML = `<p class="empty">Erro: ${escapeHtml(error.message)}</p>`; return; }
    if (!data.length) { $("recordings").innerHTML = '<p class="empty">Nenhuma gravação na nuvem.</p>'; return; }
    $("recordings").replaceChildren();
    for (const item of data) {
      const { data: signed, error: signedError } = await supabase.storage.from(BUCKET).createSignedUrl(item.storage_path, 300);
      const row = document.createElement("div"); row.className = "recording";
      const left = document.createElement("div");
      const date = new Date(item.started_at).toLocaleString("pt-BR");
      const size = (item.size_bytes / 1024 / 1024).toFixed(1);
      left.innerHTML = `<strong>${escapeHtml(date)}</strong><small>${item.duration_seconds}s · ${size} MB · ${escapeHtml(item.mime_type)}</small>`;
      if (!signedError) {
        const link = document.createElement("a"); link.href = signed.signedUrl; link.target = "_blank"; link.rel = "noopener"; link.textContent = "Abrir vídeo";
        row.append(left, link);
      } else { row.append(left, document.createTextNode("Link indisponível")); }
      $("recordings").append(row);
    }
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c])); }

  updateQueueCount();
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    window.addEventListener("load", () => navigator.serviceWorker.register("./service-worker.js").catch(console.warn));
  }
  // Restaura sessão se o usuário já tiver inicializado a configuração nesta sessão.
  $("supabaseUrl").addEventListener("change", () => { supabase = null; user = null; updateCloudUI(); });
})();
