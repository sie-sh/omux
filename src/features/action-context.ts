import type { PickerActionId } from "../core/actions";
import type { SwapDirection } from "../core/order";

export interface ActionContext {
  openPickerAction(id: PickerActionId): void;
  newSpace(): void;
  renameSpace(): void;
  closeSpace(): Promise<void> | void;
  nextSpace(): Promise<void> | void;
  previousSpace(): Promise<void> | void;
  gotoSpace(slot: number): Promise<void> | void;
  swapSpace(direction: SwapDirection): Promise<void> | void;
  recentSpace(): Promise<void> | void;
  newPreset(): void;
  renamePreset(): void;
  closePreset(): Promise<void> | void;
  nextPreset(): Promise<void> | void;
  previousPreset(): Promise<void> | void;
  swapPreset(direction: SwapDirection): Promise<void> | void;
  recentPreset(): Promise<void> | void;
  moveCurrentTabToSpace(): void;
}
