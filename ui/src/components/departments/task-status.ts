import { ISSUE_STATUSES } from "@paperclipai/shared";

type Translate = (key: string, options?: Record<string, unknown>) => string;

/**
 * Fork: one set of words for a task's status on every fork page (core.json
 * `taskStatus.*`): "Başlatılmadı", "Yapılacak", "Yapılıyor", "İncelemede",
 * "Bekliyor", "Bitti", "İptal". The roadmap, the decision pages, the design
 * build chips, Bina and Ajanların işleri all read it, so a status never has two
 * names (and "Sırada" stays the word for a run waiting in line).
 */
export function isKnownTaskStatus(status: string): boolean {
  return (ISSUE_STATUSES as readonly string[]).includes(status);
}

/** The i18n key of a task status; an unknown status reads "Başka durum". */
export function taskStatusKey(status: string): string {
  return isKnownTaskStatus(status) ? `taskStatus.${status}` : "taskStatus.other";
}

/** A task status in the viewer's language. */
export function taskStatusLabel(status: string, t: Translate): string {
  return t(taskStatusKey(status));
}
