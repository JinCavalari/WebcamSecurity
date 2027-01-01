"use strict";

/* =========================================
   INSTALAÇÃO DO PWA
========================================= */

window.addEventListener(
   "beforeinstallprompt",
   event => {
      event.preventDefault();

      deferredInstallPrompt = event;
      $("installButton").hidden = false;
   }
);

$("installButton").addEventListener(
   "click",
   async () => {
      if (!deferredInstallPrompt) {
         return;
      }

      deferredInstallPrompt.prompt();

      const choice = await deferredInstallPrompt.userChoice;

      if (choice.outcome === "accepted") {
         $("installButton").hidden = true;
      }

      deferredInstallPrompt = null;
   }
);

window.addEventListener("appinstalled", () => {
   $("installButton").hidden = true;
   deferredInstallPrompt = null;
});
