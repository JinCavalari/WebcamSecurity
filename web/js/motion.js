"use strict";

/* =========================================
   DETECÇÃO DE MOVIMENTO
========================================= */

function detectMotion() {
   if (!monitoring || !mediaStream) {
      return;
   }

   if (cameraVideo.readyState < 2) {
      return;
   }

   try {
      canvasContext.drawImage(
         cameraVideo,
         0,
         0,
         canvas.width,
         canvas.height
      );

      const frame = canvasContext.getImageData(
         0,
         0,
         canvas.width,
         canvas.height
      ).data;

      const gray = new Uint8Array(
         canvas.width * canvas.height
      );

      for (
         let i = 0, p = 0;
         i < frame.length;
         i += 4, p++
      ) {
         gray[p] =
            frame[i] * 0.299 +
            frame[i + 1] * 0.587 +
            frame[i + 2] * 0.114;
      }

      if (!previousFrame) {
         previousFrame = gray;
         return;
      }

      let difference = 0;
      let changedPixels = 0;

      for (let i = 0; i < gray.length; i++) {
         const delta = Math.abs(
            gray[i] - previousFrame[i]
         );

         difference += delta;

         if (delta > CHANGED_PIXEL_THRESHOLD) {
            changedPixels++;
         }
      }

      previousFrame = gray;

      const averageDifference =
         difference / gray.length;

      const changedPercentage =
         (changedPixels / gray.length) * 100;

      const movementDetected =
         averageDifference > MOTION_THRESHOLD &&
         changedPercentage > CHANGED_PERCENTAGE_THRESHOLD;

      latestMotionDetected = movementDetected;

      if (movementDetected) {
         lastMotionAt = Date.now();

         setMotionIndicator(true);

         setStatus(
            "motionStatus",
            "Movimento detectado!"
         );

         if (!recording && !eventFinalizing) {
            startRecording();
         }

         if (recording) {
            setStatus(
               "recordingStatus",
               "Gravando — movimento detectado."
            );
         }

      } else {
         setMotionIndicator(false);

         if (recording) {
            const inactiveSeconds =
               (Date.now() - lastMotionAt) / 1000;

            const remainingSeconds = Math.max(
               0,
               Math.ceil(
                  INACTIVITY_SECONDS - inactiveSeconds
               )
            );

            if (remainingSeconds > 0) {
               setStatus(
                  "recordingStatus",
                  "Gravando — encerra em " +
                  remainingSeconds +
                  " segundo(s) sem movimento."
               );
            }

            if (inactiveSeconds >= INACTIVITY_SECONDS) {
               finishRecording();
            }

         } else if (!eventFinalizing) {
            setStatus(
               "motionStatus",
               "Monitorando ambiente."
            );

            setRecordingStatus(false);
         }
      }

   } catch (error) {
      console.error(
         "Erro na detecção de movimento:",
         error
      );
   }
}
