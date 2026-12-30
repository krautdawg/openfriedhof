import { z } from 'zod';
import { email, levelSchema } from './auth.ts';

export const MODULE_LABEL: Record<string, string> = {
  graves: 'Gräber',
  fees: 'Gebühren',
  checks: 'Prüfungen',
  persons: 'Personen',
  communication: 'Kommunikation',
  documents: 'Dokumente',
  settings: 'Einstellungen',
  audit: 'Protokoll',
  exports: 'Export',
  api: 'API',
};
export const FIELD_LABEL: Record<string, string> = { note: 'Notizen', birth_date: 'Geburtsdatum', email: 'E-Mail', phone: 'Telefon', religion: 'Religion', infectious: 'Infektionshinweis' };
/** Name of the built-in admin role (ov_seed_builtin_roles, migration 1000); built-in roles cannot be renamed. */
export const ADMIN_ROLE = 'Leitung';
export const LEVEL_LABEL = { none: 'Kein Zugriff', read: 'Lesen', write: 'Schreiben' } as const;

export const role = z.object({
  id: z.uuid(),
  name: z.string(),
  builtin: z.boolean(),
  permissions: z.record(z.string(), levelSchema),
  restrictedFields: z.array(z.string()),
});
export type Role = z.infer<typeof role>;

export const roleCreate = z.object({
  name: z.string().trim().min(2).max(80),
  permissions: z.record(z.string(), levelSchema),
  restrictedFields: z.array(z.string()).default([]),
});

export const grantInput = z.object({ roleId: z.uuid() });

export const user = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  status: z.enum(['active', 'disabled']),
  invited: z.boolean(),
  lastLoginAt: z.string().nullable(),
  totpEnabled: z.boolean(),
  grants: z.array(z.object({ id: z.uuid(), roleId: z.uuid(), roleName: z.string() })),
});
export type User = z.infer<typeof user>;

export const userCreate = z.object({ name: z.string().trim().min(2).max(120), email, grants: z.array(grantInput).min(1, 'Mindestens eine Rolle.') });
export const userPatch = z.object({ name: z.string().trim().min(2).max(120).optional(), status: z.enum(['active', 'disabled']).optional(), grants: z.array(grantInput).min(1).optional() });
export const inviteResult = z.object({ user, inviteToken: z.string(), expiresAt: z.string(), mailed: z.boolean() });

export const effectivePermissions = z.object({
  modules: z.array(z.object({ module: z.string(), level: levelSchema })),
  restrictedFields: z.array(z.string()),
});

export const apiToken = z.object({
  id: z.uuid(),
  name: z.string(),
  prefix: z.string(),
  roleId: z.uuid(),
  roleName: z.string(),
  expiresAt: z.string(),
  lastUsedAt: z.string().nullable(),
  revoked: z.boolean(),
});
export const apiTokenCreate = z.object({
  name: z.string().trim().min(2).max(80),
  roleId: z.uuid(),
  expiresInDays: z.number().int().min(1).max(365).default(365),
});

export const auditEvent = z.object({ id: z.number(), at: z.string(), actor: z.string(), action: z.string(), entityType: z.string(), entityId: z.string().nullable(), diff: z.unknown() });
export const auditQuery = z.object({
  entityType: z.string().max(40).optional(),
  entityId: z.string().max(60).optional(),
  action: z.string().max(60).optional(),
  cursor: z.coerce.number().int().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

export const ACTION_LABEL: Record<string, string> = {
  'organization.setup': 'Organisation eingerichtet',
  'consent.granted': 'Einwilligung erfasst',
  'consent.withdrawn': 'Einwilligung widerrufen',
  'person.legal_hold': 'Löschsperre gesetzt',
  'person.legal_hold_released': 'Löschsperre aufgehoben',
  'person.anonymised': 'Anonymisiert',
  'person.exported': 'Auskunft erstellt',
  'organization.update': 'Stammdaten der Organisation geändert',
    'auth.login': 'Angemeldet',
  'auth.login_failed': 'Anmeldung fehlgeschlagen',
  'auth.login_locked': 'Anmeldung gesperrt',
  'auth.invite_accepted': 'Einladung angenommen',
  'person.updated': 'Stammdaten geändert',
  'user.created': 'Zugang angelegt',
  'user.updated': 'Zugang geändert',
  'user.invited': 'Einladung erstellt',
  'role.created': 'Rolle angelegt',
  'role.updated': 'Rolle geändert',
  'role.deleted': 'Rolle gelöscht',
  'api_token.created': 'API-Schlüssel erstellt',
  'api_token.revoked': 'API-Schlüssel widerrufen',
  'auth.totp_enabled': 'Authenticator-App eingerichtet',
  'auth.totp_failed': 'Falscher Bestätigungscode',
  'auth.totp_reset': 'Zweiter Faktor zurückgesetzt',
  'auth.passkey_registered': 'Passkey hinzugefügt',
  'auth.passkey_removed': 'Passkey gelöscht',
  'auth.login_recovery_code': 'Anmeldung per Wiederherstellungscode',
  'auth.step_up': 'Aktion mit zweitem Faktor bestätigt',
  'auth.step_up_recovery_code': 'Aktion mit Wiederherstellungscode bestätigt',
  'auth.step_up_password': 'Aktion mit dem Passwort bestätigt',
  'auth.step_up_oidc': 'Aktion mit neuer Anmeldung beim Organisations-Konto bestätigt',
  'auth.step_up_failed': 'Bestätigung der Aktion abgelehnt',
  'auth.sessions_revoked': 'Alle anderen Sitzungen abgemeldet',
  'auth.login_oidc': 'Angemeldet über das Organisations-Konto',
  'auth.login_oidc_mfa': 'Angemeldet über das Organisations-Konto, zweiter Faktor vom Anbieter',
  'auth.oidc_linked': 'Organisations-Konto verknüpft',
  'auth.oidc_refused': 'Anmeldung über das Organisations-Konto abgelehnt',
  'settings.oidc': 'Anmeldung über das Organisations-Konto geändert',
  'person.created': 'Person angelegt',
  'person.archived': 'Person archiviert',
  'person.unarchived': 'Person wiederhergestellt',
  'person.letter': 'Brief erstellt',
  'statute.created': 'Satzung angelegt',
  'statute.updated': 'Regel der Satzung geändert',
  'statute.confirmed': 'Satzung bestätigt',
  'grave_type.created': 'Grabart angelegt',
  'grave_type.updated': 'Grabart geändert',
  'rest_rule.created': 'Ruhezeit eingetragen',
  'rest_rule.deleted': 'Ruhezeit gelöscht',
  'cemetery.created': 'Friedhof angelegt',
  'cemetery.updated': 'Friedhof geändert',
  'section.created': 'Feld angelegt',
  'section.updated': 'Feld geändert',
  'grave.created': 'Grab angelegt',
  'grave.updated': 'Grab geändert',
  'grave.deleted': 'Grab gelöscht',
  'grave.cleared': 'Räumung eingetragen',
  'grave.restricted': 'Beendete Einträge gesperrt',
  'grave_file.created': 'Datei am Grab gespeichert',
  'grave_file.deleted': 'Datei am Grab gelöscht',
  'burial.created': 'Beisetzung begonnen',
  'burial.updated': 'Beisetzung geändert',
  'burial.deleted': 'Entwurf einer Beisetzung gelöscht',
  'burial.registered': 'Beisetzung ins Register eingetragen',
  'burial.corrected': 'Registereintrag berichtigt',
  'burial.moved': 'Umbettung eingetragen',
  'right.granted': 'Nutzungsrecht verliehen',
  'right.taken_over': 'Nutzungsrecht übernommen',
  'right.extended': 'Nutzungsrecht verlängert',
  'right.transferred': 'Nutzungsrecht übertragen',
  'right.corrected': 'Nutzungsrecht berichtigt',
  'right.closed': 'Nutzungsrecht beendet',
  'right.successor': 'Nachfolge eingetragen',
  'holder_info.updated': 'Angaben zur Erreichbarkeit geändert',
  'grave_step.created': 'Schritt am Grab festgehalten',
  'tariff.created': 'Tarif angelegt',
  'tariff.updated': 'Tarif geändert',
  'tariff_item.created': 'Tarifposten angelegt',
  'tariff_item.updated': 'Tarifposten geändert',
  'tariff_item.deleted': 'Tarifposten gelöscht',
  'fee_line.created': 'Anspruch eingetragen',
  'fee_line.dropped': 'Anspruch fallen gelassen',
  'fee_line.recalculated': 'Anspruch neu berechnet',
  'fee_notice.created': 'Bescheid begonnen',
  'fee_notice.updated': 'Bescheid geändert',
  'fee_notice.deleted': 'Entwurf eines Bescheids gelöscht',
  'fee_notice.issued': 'Bescheid festgesetzt',
  'fee_notice.posted': 'Bescheid zur Post gegeben',
  'fee_notice.cancelled': 'Bescheid aufgehoben',
  'payment.created': 'Zahlung eingetragen',
  'text_template.updated': 'Eigener Text geändert',
  'text_template.adopted': 'Eigener Text übernommen',
  'import.previewed': 'Liste gelesen',
  'import.mapped': 'Spalten zugeordnet',
  'import.committed': 'Liste übernommen',
  'import.row_updated': 'Zeile der Liste geändert',
  'import.undone': 'Import rückgängig gemacht',
  'marker.created': 'Grabmal eingetragen',
  'marker.updated': 'Grabmal geändert',
  'marker_check.created': 'Standsicherheit geprüft',
  'friedhof_settings.updated': 'Einstellungen des Friedhofs geändert',
  'friedhof_agents.enabled': 'Agentenzugriff eingeschaltet',
  'friedhof_agents.disabled': 'Agentenzugriff ausgeschaltet',
};

/** Free name for a copy of a role: "Lesezugriff (Kopie)", then "Lesezugriff (Kopie 2)". A copy of a copy counts on instead of stacking. */
export function copyName(name: string, roles: { name: string }[], word = 'Kopie') {
  const original = name.replace(/( \((Kopie|copy)( \d+)?\))+$/, '');
  for (let n = 1; ; n++) {
    const suffix = n === 1 ? ` (${word})` : ` (${word} ${n})`;
    const free = original.slice(0, 80 - suffix.length).trimEnd() + suffix;
    if (!roles.some((r) => r.name === free)) return free;
  }
}
