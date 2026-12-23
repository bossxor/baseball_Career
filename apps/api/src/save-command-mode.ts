/** Game mode belongs to the stored save, never the action's caller. Legacy UI actions drive career saves. */
export function modeMismatch(mode: string, commandType: string): string | undefined {
  if (commandType.startsWith('CLUB_') && mode !== 'CLUB') return 'CLUB_SAVE_REQUIRED';
  if ((commandType.startsWith('CAREER_') || ['UI_SEED','UI_ADVANCE','UI_CHOOSE'].includes(commandType)) && mode !== 'CAREER') return 'CAREER_SAVE_REQUIRED';
}
