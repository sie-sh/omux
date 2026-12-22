import { Setting, type ButtonComponent, type DropdownComponent } from "obsidian";
import type OmuxPlugin from "../main";
import {
  customKeybindId,
  keybindLabel,
  makeKeybindSpec,
  parseCustomKeybind,
  pickerKeybindChoice,
  resolvePickerKeybind,
  type PickerKeybindChoice,
  type PickerKeybindControl,
  type PickerKeybindModifier,
  type PickerKeybindSpec,
} from "./keybinds";

function eventKeyName(key: string): string | null {
  if (key === " " || key === "Spacebar") return "Space";
  if (key === "Escape") return null;
  if (key.length === 1) return key.toUpperCase();
  if (key === "Control" || key === "Alt" || key === "Shift" || key === "Meta") return null;
  return key;
}

export function renderPickerKeybindSetting(setting: Setting, control: PickerKeybindControl, plugin: OmuxPlugin): void {
  const stored = plugin.getPickerKeybind(control.action);
  let choice = pickerKeybindChoice(control.action, stored);
  let customSpec: PickerKeybindSpec =
    parseCustomKeybind(stored) ??
    resolvePickerKeybind(control.action, stored).specs[0] ??
    makeKeybindSpec([], "E");
  let listening = false;
  let keyButton: ButtonComponent | null = null;
  let keyDownListener: ((evt: KeyboardEvent) => void) | null = null;

  const stopListening = () => {
    if (!listening) return;
    listening = false;
    if (keyDownListener) document.removeEventListener("keydown", keyDownListener, true);
    keyDownListener = null;
    keyButton?.buttonEl.classList.remove("is-listening");
    keyButton?.setButtonText(keybindLabel(customSpec));
  };

  const startListening = () => {
    if (!keyButton) return;
    if (listening) {
      stopListening();
      return;
    }
    listening = true;
    keyButton.buttonEl.classList.add("is-listening");
    keyButton.setButtonText("Press keys…");
    keyDownListener = (evt: KeyboardEvent) => {
      if (!listening) return;
      if (evt.key === "Escape") {
        evt.preventDefault();
        evt.stopPropagation();
        stopListening();
        return;
      }
      const key = eventKeyName(evt.key);
      if (!key) return;
      evt.preventDefault();
      evt.stopPropagation();
      const modifiers: PickerKeybindModifier[] = [];
      if (evt.ctrlKey) modifiers.push("Ctrl");
      if (evt.altKey) modifiers.push("Alt");
      if (evt.shiftKey) modifiers.push("Shift");
      if (evt.metaKey) modifiers.push("Meta");
      stopListening();
      customSpec = makeKeybindSpec(modifiers, key);
      keyButton?.setButtonText(keybindLabel(customSpec));
      void plugin.setPickerKeybind(control.action, customKeybindId(customSpec));
    };
    document.addEventListener("keydown", keyDownListener, true);
  };

  setting.addButton((button) => {
    keyButton = button;
    button.setButtonText(keybindLabel(customSpec));
    button.buttonEl.classList.add("omux-keybind-picker");
    button.buttonEl.style.display = choice === "custom" ? "" : "none";
    button.buttonEl.addEventListener("blur", stopListening);
    button.onClick(startListening);
  });

  const defaultOption = control.options.find((option) => option.id === control.defaultOptionId);
  const defaultLabel = defaultOption?.label ?? resolvePickerKeybind(control.action, "default").label;
  setting.addDropdown((dropdown: DropdownComponent) => {
    dropdown.addOptions({
      default: `${defaultLabel} (default)`,
      ctrl: "Ctrl",
      custom: "Custom >",
    });
    dropdown.setValue(choice);
    dropdown.onChange(async (value) => {
      choice = value as PickerKeybindChoice;
      if (keyButton) keyButton.buttonEl.style.display = choice === "custom" ? "" : "none";
      stopListening();
      if (choice === "custom") {
        await plugin.setPickerKeybind(control.action, customKeybindId(customSpec));
      } else {
        await plugin.setPickerKeybind(control.action, choice);
      }
    });
  });
}
