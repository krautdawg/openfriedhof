/**
 * A resource version from its change timestamps (several when a resource spans tables): the ETag of the API and what
 * If-Match must carry. The web app makes it from `updatedAt`: `versionOf(new Date(grave.updatedAt))`.
 */
export const versionOf = (...stamps: (Date | null | undefined)[]) => stamps.map((d) => (d ? d.getTime().toString(36) : '0')).join('.');
