/**
 * Shared Promise-based Unsaved Changes Modal Controller
 * Presents the standard choices when leaving a dirty scratch buffer:
 *   - 'store-origin' (when scratch came from a writable RAM slot)
 *   - 'store-as'     (open Store To… picker, then continue)
 *   - 'discard'      (discard scratch changes and continue)
 *   - 'cancel'       (stay on current scratch buffer)
 */

export function createUnsavedDialog(dialogEl) {
  const titleEl = dialogEl.querySelector('.modal-header h2');
  const msgEl = dialogEl.querySelector('[data-role="unsaved-msg"]');
  const btnStoreOrigin = dialogEl.querySelector('[data-action="store-origin"]');
  const btnStoreAs = dialogEl.querySelector('[data-action="store-as"]');
  const btnDiscard = dialogEl.querySelector('[data-action="discard"]');
  const btnCancel = dialogEl.querySelector('[data-action="cancel"]');

  return function promptUnsaved({
    title = 'Unsaved Scratch Changes',
    message = null,
    originLabel = '',
    writableOriginLabel = null,
    nextActionLabel = 'switch patches',
    primaryLabel = null,
    secondaryLabel = 'Store To…',
    discardLabel = 'Discard Changes',
  }) {
    return new Promise((resolve) => {
      if (titleEl) titleEl.textContent = title;
      msgEl.textContent =
        message ||
        `Scratch buffer (${originLabel}) has unsaved edits. What would you like to do before you ${nextActionLabel}?`;

      btnDiscard.textContent = discardLabel;

      const resolvedPrimary = primaryLabel ?? (writableOriginLabel ? `Store to ${writableOriginLabel}` : null);
      if (resolvedPrimary) {
        btnStoreOrigin.textContent = resolvedPrimary;
        btnStoreOrigin.classList.remove('hidden');
      } else {
        btnStoreOrigin.classList.add('hidden');
      }

      if (secondaryLabel) {
        btnStoreAs.textContent = secondaryLabel;
        btnStoreAs.classList.remove('hidden');
      } else {
        btnStoreAs.classList.add('hidden');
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
      (resolvedPrimary ? btnStoreOrigin : secondaryLabel ? btnStoreAs : btnCancel).focus();
    });
  };
}
