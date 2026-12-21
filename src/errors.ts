import { Notice } from "obsidian";
import { logError } from "./logging";

export function reportError(
  message: string,
  scope: string,
  event: string,
  details?: unknown,
): void {
  logError(scope, event, details ?? message);
  new Notice(message);
}
