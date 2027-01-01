"use strict";

/* =========================================
   CÂMERA E MICROFONE
========================================= */

async function loadCameras() {
   const select = $("cameraSelect");

   if (!select || !navigator.mediaDevices?.enumerateDevices) {
      return;
   }

   try {
      const devices = await navigator.mediaDevices.enumerateDevices();

      availableCameras = devices.filter(
         device => device.kind === "videoinput"
      );

      const previousSelection = selectedCameraId;

      select.innerHTML = "";

      availableCameras.forEach((camera, index) => {
         const option = document.createElement("option");

         option.value = camera.deviceId;
         option.textContent =
            camera.label || `Câmera ${index + 1}`;

         select.appendChild(option);
      });

      if (
         previousSelection &&
         availableCameras.some(
            camera => camera.deviceId === previousSelection
         )
      ) {
         select.value = previousSelection;
      } else {
         selectedCameraId = "";
         select.value = "";
      }

   } catch (error) {
      console.error("Erro ao listar câmeras:", error);
   }
}


async function startCamera() {
   if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error(
         "Seu navegador não oferece suporte à câmera. Use HTTPS."
      );
   }

   const videoConstraints = {
      width: { ideal: CAMERA_IDEAL_WIDTH },
      height: { ideal: CAMERA_IDEAL_HEIGHT },
      frameRate: { ideal: OUTPUT_FPS, max: 20 }
   };

   if (selectedCameraId) {
      videoConstraints.deviceId = {
         exact: selectedCameraId
      };
   } else {
      videoConstraints.facingMode = {
         ideal: "environment"
      };
   }

   mediaStream = await navigator.mediaDevices.getUserMedia({
      audio: {
         echoCancellation: false,
         noiseSuppression: false,
         autoGainControl: false
      },
      video: videoConstraints
   });

   video.srcObject = mediaStream;

   await video.play();

   // Aguarda a resolução real da câmera.
   if (!video.videoWidth || !video.videoHeight) {
      await new Promise(resolve => {
         video.addEventListener("loadedmetadata", resolve, {
            once: true
         });
      });
   }

   configureOutputCanvas();

   video.classList.add("visible");
   $("placeholder").classList.add("hidden");

   await loadCameras();

   drawOutputFrame();

   const settings = mediaStream.getVideoTracks()[0].getSettings();

   setStatus(
      "cameraStatus",
      `Câmera ativa: ${settings.width} × ${settings.height}. Gravação: ${outputCanvas.width} × ${outputCanvas.height}.`
   );
}



function stopCamera() {
   if (mediaStream) {
      if (outputAnimationFrame !== null) {
         cancelAnimationFrame(outputAnimationFrame);
         outputAnimationFrame = null;
      }
      mediaStream.getTracks().forEach(track => {
         track.stop();
      });

      mediaStream = null;
   }

   video.srcObject = null;
   video.classList.remove("visible");
   $("placeholder").classList.remove("hidden");

   setStatus("cameraStatus", "Câmera desligada.");
}
