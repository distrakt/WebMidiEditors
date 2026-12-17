/**
 * Shared Promise-based Unsaved Changes Modal Controller
 * Presents the standard choices when leaving a dirty scratch buffer:
 *   - 'store-origin' (when scratch came from a writable RAM slot)
 *   - 'store-as'     (open Store To… picker, then continue)
 *   - 'discard'      (discard scratch changes and continue)
 *   - 'cancel'       (stay on current scratch buffer)
 */

export function createUnsavedDialog(dialogEl) {
  const msgEl = dialogEl.querySelector('[data-role="unsaved-msg"]');
  const btnStoreOrigin = dialogEl.querySelector('[data-action="store-origin"]');
  const btnStoreAs = dialogEl.querySelector('[data-action="store-as"]');
  const btnDiscard = dialogEl.querySelector('[data-action="discard"]');
  const btnCancel = dialogEl.querySelector('[data-action="cancel"]');

  return function promptUnsaved({ originLabel, writableOriginLabel = null, nextActionLabel = 'switch patches' }) {
    return new Promise((resolve) => {
      msgEl.textContent = `Scratch buffer (${originLabel}) has unsaved edits. What would you like to do before you ${nextActionLabel}?`;

      if (writableOriginLabel) {
        btnStoreOrigin.textContent = `Store to ${writableOriginLabel}`;
        btnStoreOrigin.classList.remove('hidden');
      } else {
        btnStoreOrigin.classList.add('hidden');
      }

      let settled = false;
      const finish = (choice) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (dialogEl.open) dialogEl.close();
        resolve(choice);
      };

      const onOrigin = () => finish('store-origin');
      const onAs = () => finish('store-as');
      const onDiscard = () => finish('discard');
      const onCancel = () => finish('cancel');
      const onNativeCancel = (e) => {
        e.preventDefault();
        finish('cancel');
      };

      function cleanup() {
        btnStoreOrigin.removeEventListener('click', onOrigin);
        btnStoreAs.removeEventListener('click', onAs);
        btnDiscard.removeEventListener('click', onDiscard);
        btnCancel.removeEventListener('click', onCancel);
        dialogEl.removeEventListener('cancel', onNativeCancel);
      }

      btnStoreOrigin.addEventListener('click', onOrigin);
      btnStoreAs.addEventListener('click', onAs);
      btnDiscard.addEventListener('click', onDiscard);
      btnCancel.addEventListener('click', onCancel);
      dialogEl.addEventListener('cancel', onNativeCancel);

      dialogEl.showModal();
      (writableOriginLabel ? btnStoreOrigin : btnStoreAs).focus();
    });
  };
}
