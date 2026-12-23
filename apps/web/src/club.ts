/** Display names for the club picker. The server rejects an id it does not know. */
export const CLUB_CHOICES = [
  ['LG', 'LG 트윈스'], ['HH', '한화 이글스'], ['SK', 'SSG 랜더스'], ['SS', '삼성 라이온즈'], ['NC', 'NC 다이노스'],
  ['KT', 'kt wiz'], ['LT', '롯데 자이언츠'], ['HT', 'KIA 타이거즈'], ['OB', '두산 베어스'], ['WO', '키움 히어로즈'],
] as const;

/** A server-issued player identity is a path segment; names and list indices aren't stable. */
export const clubPlayerHash = (saveId: string, playerKey: string) =>
  `#/club/${encodeURIComponent(saveId)}/S16/${encodeURIComponent(playerKey)}`;
