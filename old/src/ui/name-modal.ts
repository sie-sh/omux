import { App, Modal, Notice } from "obsidian";

interface NameModalOptions {
  title: string;
  placeholder: string;
  initial: string;
  submitLabel?: string;
  onSubmit: (name: string) => Promise<boolean | void> | boolean | void;
}

export class NameModal extends Modal {
  private options: NameModalOptions;
  private inputEl: HTMLInputElement | null = null;

  constructor(app: App, options: NameModalOptions) {
    super(app);
    this.options = options;
  }

  onOpen(): void {
    this.titleEl.setText(this.options.title);
    this.contentEl.empty();

    const input = document.createElement("input");
    input.type = "text";
    input.className = "omux-name-input";
    input.placeholder = this.options.placeholder;
    input.value = this.options.initial;
    this.inputEl = input;
    this.contentEl.appendChild(input);

    const row = document.createElement("div");
    row.className = "modal-button-container";
    const cancel = document.createElement("button");
    cancel.type = "button";
    cancel.textContent = "Cancel";
    cancel.addEventListener("click", () => this.close());
    const submit = document.createElement("button");
    submit.type = "button";
    submit.className = "mod-cta";
    submit.textContent = this.options.submitLabel ?? "Create";
    submit.addEventListener("click", () => void this.submit());
    row.appendChild(cancel);
    row.appendChild(submit);
    this.contentEl.appendChild(row);

    input.addEventListener("keydown", (evt) => {
      if (evt.key === "Enter" && !evt.isComposing) {
        evt.preventDefault();
        void this.submit();
      }
    });

    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 0);
  }

  onClose(): void {
    this.contentEl.empty();
    this.inputEl = null;
  }

  private async submit(): Promise<void> {
    const name = this.inputEl?.value.trim() ?? "";
    if (!name) {
      new Notice("Enter a name.");
      this.inputEl?.focus();
      return;
    }
    const result = await this.options.onSubmit(name);
    if (result !== false) this.close();
  }
}
