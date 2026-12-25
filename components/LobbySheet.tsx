"use client";

import { ReactNode, useEffect, useRef } from "react";

/** Slides over the Lobby: from the bottom on a phone, in the middle on a computer. */
export function LobbySheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // The browser's own dialog keeps the keyboard inside it and closes on Escape.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog?.open) dialog?.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={title}
      onClose={onClose}
      onClick={(event) => event.target === ref.current && ref.current?.close()}
      className="m-0 mt-auto max-h-[88dvh] w-full max-w-none overflow-visible bg-transparent p-0 backdrop:bg-black/50 sm:m-auto sm:max-w-md"
    >
      <div className="flex max-h-[88dvh] flex-col rounded-t-3xl bg-white shadow-xl sm:rounded-3xl">
        <div className="flex items-center justify-between gap-3 px-5 pb-2 pt-4">
          <h2 className="text-lg font-bold">{title}</h2>
          <button
            onClick={() => ref.current?.close()}
            aria-label="Close"
            className="-mr-2 h-10 w-10 rounded-full text-xl text-neutral-500 hover:bg-neutral-100"
          >
            ×
          </button>
        </div>
        <div className="overflow-y-auto overscroll-contain px-5 pb-6">{children}</div>
      </div>
    </dialog>
  );
}
