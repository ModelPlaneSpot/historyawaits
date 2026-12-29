export const possessiveOf = (n: string): string => `${n}${n.endsWith('s') ? "'" : "'s"}`
