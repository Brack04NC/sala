import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

/** Native modal dialogs make the background inert and contain focus, including nested dialogs. */
export function Modal({
  children,
  onClose,
  label,
  returnFocusRef,
}: {
  children: ReactNode;
  onClose: () => void;
  label?: string;
  returnFocusRef?: RefObject<HTMLElement | null>;
}) {
  const dialog = useRef<HTMLDialogElement>(null),
    close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const element = dialog.current!,
      origin = returnFocusRef?.current ?? (document.activeElement as HTMLElement | null);
    element.showModal();
    const focus = element.querySelector<HTMLElement>(
      '[autofocus],input:not(:disabled),select:not(:disabled),button:not(:disabled),[tabindex="0"]',
    );
    focus?.focus();
    const trap = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const targets = [
        ...element.querySelectorAll<HTMLElement>(
          'button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),a[href],[tabindex]:not([tabindex="-1"])',
        ),
      ].filter((node) => node.tabIndex >= 0 && node.getClientRects().length);
      const first = targets[0],
        last = targets.at(-1);
      if (!first) {
        event.preventDefault();
        element.focus();
        return;
      }
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !element.contains(document.activeElement))
      ) {
        event.preventDefault();
        last?.focus();
      } else if (
        !event.shiftKey &&
        (document.activeElement === last ||
          !element.contains(document.activeElement))
      ) {
        event.preventDefault();
        first.focus();
      }
    };
    element.addEventListener("keydown", trap);
    return () => {
      element.removeEventListener("keydown", trap);
      element.close();
      if (origin?.isConnected) origin.focus();
    };
  }, [returnFocusRef]);
  return createPortal(
    <dialog
      className="modal-host"
      ref={dialog}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        close.current();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) close.current();
      }}
    >
      {children}
    </dialog>,
    document.body,
  );
}
const drafts = new Map<symbol, string>();
export function useUnsavedChanges(label: string, dirty: boolean) {
  const id = useRef(Symbol(label));
  useEffect(() => {
    if (dirty) drafts.set(id.current, label);
    else drafts.delete(id.current);
    const beforeUnload = (event: BeforeUnloadEvent) => {
      if (drafts.size) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", beforeUnload);
    return () => {
      drafts.delete(id.current);
      window.removeEventListener("beforeunload", beforeUnload);
    };
  }, [label, dirty]);
}
export function confirmNavigation() {
  return (
    !drafts.size ||
    window.confirm(
      `Ci sono modifiche non salvate: ${[...new Set(drafts.values())].join(", ")}. Vuoi scartarle e continuare?`,
    )
  );
}
export const confirmDiscard = (dirty: boolean) =>
  !dirty ||
  window.confirm("Ci sono modifiche non salvate. Vuoi scartarle e chiudere?");

export function assertPanelSave(owner: string) {
  const others = [
    ...new Set([...drafts.values()].filter((label) => label !== owner)),
  ];
  if (others.length)
    throw Error(
      `Salva o scarta prima le altre bozze: ${others.join(", ")}. Nessuna bozza è stata sovrascritta.`,
    );
}
