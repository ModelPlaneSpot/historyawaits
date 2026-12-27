/** Text compared without case, articles and punctuation. */
export const normal = (t: string): string => t.toLowerCase().replace(/[^a-z0-9à-ÿ ]+/g, ' ').replace(/\b(the|please)\b/g, ' ').replace(/\s+/g, ' ').trim()
