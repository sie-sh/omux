import { describe, expect, test } from "bun:test";
import {
  customKeybindId,
  keybindHint,
  keybindLabel,
  makeKeybindSpec,
  parseCustomKeybind,
  pickerKeybindChoice,
  resolvePickerKeybind,
} from "../../src/picker/keybinds";

describe("picker keybinds", () => {
  test("resolves default, ctrl, and custom choices", () => {
    expect(resolvePickerKeybind("sort", "default").label).toBe("Alt+E");
    expect(resolvePickerKeybind("sort", "ctrl").label).toBe("Ctrl+E");
    expect(resolvePickerKeybind("swapPrevious", "default").label).toBe("Alt+↑");
    expect(resolvePickerKeybind("swapPrevious", "ctrl").label).toBe("Ctrl+↑");
    expect(pickerKeybindChoice("sort", "alt-e")).toBe("default");
    expect(pickerKeybindChoice("sort", "ctrl-e")).toBe("custom");
    expect(pickerKeybindChoice("sort", "custom:...")).toBe("custom");
  });

  test("round-trips custom keybinds with labels and hints", () => {
    const spec = makeKeybindSpec(["Ctrl", "Shift"], "E");
    const id = customKeybindId(spec);
    expect(parseCustomKeybind(id)).toEqual(spec);
    expect(keybindLabel(spec)).toBe("Ctrl+Shift+E");
    expect(keybindHint(spec)).toBe("ctrl shift e");
    expect(resolvePickerKeybind("sort", id)).toMatchObject({
      label: "Ctrl+Shift+E",
      hint: "ctrl shift e",
    });
    expect(parseCustomKeybind("custom:not-json")).toBeNull();
    expect(parseCustomKeybind("alt-e")).toBeNull();
  });
});
