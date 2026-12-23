declare global {
  interface WindowEventMap {
    "pika-drag": CustomEvent<"start" | "files" | "drop">;
  }
}

/** Lets the page see files that are dragged onto it, which WebKitGTK hides from it (src-tauri/src/views/linux.rs). */
export function receiveDroppedFiles() {
  const hover = new DataTransfer();
  hover.items.add(new File([], ""));
  let hasFiles = false;
  let target: EventTarget | null = null;
  // Kept here so that it is not collected while it waits for the files.
  let input: HTMLInputElement;

  const repeat = (type: string, on: EventTarget, dataTransfer: DataTransfer) =>
    on.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer }));

  for (const type of ["dragenter", "dragover", "dragleave", "drop"] as const) {
    addEventListener(
      type,
      (event) => {
        const on = event.target;
        if (!hasFiles || !on || !event.isTrusted || event.dataTransfer?.types.includes("Files")) return;
        event.stopImmediatePropagation();
        target = on;
        if (type === "drop" || !repeat(type, on, hover)) event.preventDefault();
      },
      true,
    );
  }

  addEventListener("pika-drag", ({ detail }) => {
    if (detail !== "drop") {
      hasFiles = detail === "files";
      target = null;
      return;
    }
    const on = target;
    if (!on) return;
    input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.onchange = () => {
      const files = new DataTransfer();
      for (const file of input.files ?? []) files.items.add(file);
      repeat("drop", on, files);
    };
    input.click();
  });
}
