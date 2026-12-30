import type { Db } from '../db.ts';
import { putBlob } from '../files/store.ts';
import { audit } from '../audit.ts';
import type { Actor } from '../policy.ts';
import type { GraveFilePurpose } from '../../shared/friedhof/common.ts';

export interface GraveFileInput {
  purpose: GraveFilePurpose;
  name: string;
  /** Type and bytes as `readUpload` returned them, or a PDF the app made itself. */
  mimeType: string;
  bytes: Buffer;
  cemeteryId?: string;
  graveId?: string;
  burialId?: string;
  graveStepId?: string;
  /** The living person a letter or notice is addressed to: the file belongs to their Art. 15 export and erasure. */
  personId?: string;
}

/** Stores a file of a grave, a case or a cemetery, with its audit entry, in the caller's transaction. */
export async function storeFile(tx: Db, actor: Actor, f: GraveFileInput) {
  const row = await tx.insertInto('file').values({
    organization_id: actor.organizationId, purpose: f.purpose, name: f.name.slice(0, 255), mime_type: f.mimeType, size_bytes: f.bytes.length, sha256: await putBlob(f.bytes),
    cemetery_id: f.cemeteryId ?? null, grave_id: f.graveId ?? null, burial_id: f.burialId ?? null, grave_step_id: f.graveStepId ?? null, person_id: f.personId ?? null, uploaded_by: actor.userId,
  }).returningAll().executeTakeFirstOrThrow();
  await audit(tx, actor.organizationId, actor, { action: 'grave_file.created', entityType: 'grave_file', entityId: row.id, personId: f.personId, diff: { purpose: [null, f.purpose] } });
  return row;
}
