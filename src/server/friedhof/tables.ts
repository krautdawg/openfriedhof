import type { ColumnType, Generated } from 'kysely';
import type { AnnounceBy, Binding, BurialException, BurialKind, BurialStatus, CheckResult, ChecklistItem, ClosedReason, ExtensionEnd, ExtensionRound, FeeArisesOn, Frame, ImportLayout, ImportProblem, ImportStatus, Land, NoticeStatus, PermanentRest, ProofKind, Regime, RestEndRule, RestWord, RightEventKind, Sex, SourceOf, StepKind, TariffPurpose, TariffUnit, TextKey, TimeFrom } from '../../shared/friedhof/common.ts';
import type { Announcement } from '../../shared/friedhof/deadlines.ts';

// Tables of the migrations 1000 to 1003. Opt<…> and Generated<…> mark columns that may be left out on insert; jsonb goes in as a string.
type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;
type Opt<T> = Generated<T | null>;

export interface FriedhofSettingsTable {
  organization_id: string;
  regime: Generated<Regime>;
  authority: Opt<string>;
  rest_word: Generated<RestWord>;
  religion_enabled: Generated<boolean>;
  digest_mail: Generated<boolean>;
  agents_enabled_at: Opt<Date>;
  agents_enabled_by: Opt<string>;
  updated_at: Timestamp;
}

export interface DigestSentTable {
  organization_id: string;
  user_id: string;
  week_of: string;
  sent_at: Timestamp;
}

export interface StatuteTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  land: Land;
  frame: Generated<Frame>;
  rest_end_rule: Opt<RestEndRule>;
  extension_end: Opt<ExtensionEnd>;
  extension_round: Opt<ExtensionRound>;
  extension_min_years: Opt<number>;
  extension_max_years: Opt<number>;
  notice_months: Opt<number>;
  announce_by: Opt<AnnounceBy>;
  clearing_months: Opt<number>;
  successor_months: Opt<number>;
  restrict_months: Opt<number>;
  wait_hours: Opt<number>;
  wait_from: Opt<TimeFrom>;
  latest_value: Opt<number>;
  latest_unit: Opt<'hours' | 'days'>;
  latest_from: Opt<TimeFrom>;
  latest_kind: Opt<Binding>;
  latest_skips_weekend: Generated<boolean>;
  ashes_value: Opt<number>;
  ashes_unit: Opt<'weeks' | 'months'>;
  ashes_kind: Opt<Binding>;
  fee_arises_on: Opt<FeeArisesOn>;
  payment_days: Opt<number>;
  assess_years: Opt<number>;
  collect_years: Opt<number>;
  notice_keep_years: Opt<number>;
  /** What a rest period or waiting time below the legal minimum rests on. */
  minimum_source: Opt<string>;
  checklist: Generated<string[]>;
  sources: ColumnType<Record<string, SourceOf>, string | null | undefined, string>;
  confirmed_at: Opt<Date>;
  confirmed_by: Opt<string>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface CemeteryTable {
  id: Generated<string>;
  organization_id: string;
  statute_id: string;
  name: string;
  street: Opt<string>;
  postal_code: Opt<string>;
  city: Opt<string>;
  register_yearly: Generated<boolean>;
  register_first: Generated<number>;
  closed_on: Opt<string>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface SectionTable {
  id: Generated<string>;
  organization_id: string;
  cemetery_id: string;
  name: string;
  closed_on: Opt<string>;
  created_at: Timestamp;
}

export interface GraveTypeTable {
  id: Generated<string>;
  organization_id: string;
  statute_id: string;
  name: string;
  has_right: boolean;
  extendable: boolean;
  right_years: Opt<number>;
  places: Generated<number>;
  coffins_per_place: number;
  urns_per_place: number;
  anonymous: Generated<boolean>;
  archived_at: Opt<Date>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface RestRuleTable {
  id: Generated<string>;
  organization_id: string;
  statute_id: string;
  grave_type_id: Opt<string>;
  kind: BurialKind;
  age_below: Opt<number>;
  years: number;
  valid_from: Opt<string>;
  source: string;
  created_at: Timestamp;
}

export interface HolderInfoTable {
  person_id: string;
  organization_id: string;
  address_unknown_since: Opt<string>;
  /** Set by the database when an unknown address is known again: letters from before did not arrive. */
  reachable_since: Opt<string>;
  died_on: Opt<string>;
  note: Opt<string>;
  updated_at: Timestamp;
}

export interface ImportRunTable {
  id: Generated<string>;
  organization_id: string;
  cemetery_id: string;
  layout: ImportLayout;
  file_name: string;
  sha256: string;
  status: Generated<ImportStatus>;
  mapping: Opt<unknown>;
  counts: ColumnType<Record<string, number> | null, string | null | undefined, string | null>;
  created_by: Opt<string>;
  created_at: Timestamp;
  updated_at: Timestamp;
  committed_at: Opt<Date>;
  undone_at: Opt<Date>;
}

export interface GraveTable {
  id: Generated<string>;
  organization_id: string;
  cemetery_id: string;
  statute_id: string;
  section_id: Opt<string>;
  number: string;
  grave_type_id: string;
  places: number;
  permanent_rest: Opt<PermanentRest>;
  blocked_reason: Opt<string>;
  reserved_note: Opt<string>;
  reserved_until: Opt<string>;
  former_numbers: Generated<string[]>;
  occupancy_known: Generated<boolean>;
  note: Opt<string>;
  import_run_id: Opt<string>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface BurialTable {
  id: Generated<string>;
  organization_id: string;
  cemetery_id: string;
  grave_id: Opt<string>;
  place_no: Opt<number>;
  status: Generated<BurialStatus>;
  origin: Generated<'app' | 'import'>;
  register_year: Opt<number>;
  register_no: Opt<number>;
  legacy_no: Opt<string>;
  registered_at: Opt<Date>;
  registered_by: Opt<string>;
  last_name: Opt<string>;
  first_names: Opt<string>;
  birth_name: Opt<string>;
  sex: Opt<Sex>;
  birth_date: Opt<string>;
  birth_text: Opt<string>;
  birth_place: Opt<string>;
  died_on: Opt<string>;
  died_text: Opt<string>;
  death_place: Opt<string>;
  last_address: Opt<string>;
  religion: Opt<string>;
  infectious: Opt<boolean>;
  kind: Opt<BurialKind>;
  death_at: Opt<Date>;
  established_at: Opt<Date>;
  cremated_on: Opt<string>;
  buried_on: Opt<string>;
  buried_text: Opt<string>;
  buried_time: Opt<string>;
  first_buried_on: Opt<string>;
  rest_years: Opt<number>;
  rest_until: Opt<string>;
  rest_source: Opt<string>;
  proof_kind: Opt<ProofKind>;
  proof_shown_on: Opt<string>;
  proof_seen_by: Opt<string>;
  registry_office: Opt<string>;
  registry_number: Opt<string>;
  exceptions: ColumnType<BurialException[], string | null | undefined, string>;
  client_person_id: Opt<string>;
  client_relation: Opt<string>;
  undertaker_person_id: Opt<string>;
  holder_person_id: Opt<string>;
  holder_consent_on: Opt<string>;
  announced_on: Opt<string>;
  checklist: ColumnType<ChecklistItem[], string | null | undefined, string>;
  note: Opt<string>;
  via_agent: Generated<boolean>;
  moved_from_id: Opt<string>;
  removed_on: Opt<string>;
  removed_to: Opt<string>;
  removal_authority: Opt<string>;
  removal_reference: Opt<string>;
  removal_decided_on: Opt<string>;
  cleared_on: Opt<string>;
  restricted_at: Opt<Date>;
  import_run_id: Opt<string>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface RegisterCorrectionTable {
  id: Generated<string>;
  organization_id: string;
  burial_id: string;
  reason: string;
  changed: unknown;
  created_by: Opt<string>;
  created_at: Timestamp;
}

export interface UsageRightTable {
  id: Generated<string>;
  organization_id: string;
  grave_id: string;
  holder_person_id: Opt<string>;
  successor_person_id: Opt<string>;
  successor_agreed_on: Opt<string>;
  starts_on: Opt<string>;
  ends_on: Opt<string>;
  ends_text: Opt<string>;
  closed_on: Opt<string>;
  closed_reason: Opt<ClosedReason>;
  restricted_at: Opt<Date>;
  import_run_id: Opt<string>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface UsageRightEventTable {
  id: Generated<string>;
  organization_id: string;
  right_id: string;
  kind: RightEventKind;
  happened_on: string;
  old_ends_on: Opt<string>;
  new_ends_on: Opt<string>;
  old_holder_id: Opt<string>;
  new_holder_id: Opt<string>;
  burial_id: Opt<string>;
  calculation: Opt<unknown>;
  reason: Opt<string>;
  created_by: Opt<string>;
  created_at: Timestamp;
}

export interface GraveStepTable {
  id: Generated<string>;
  organization_id: string;
  grave_id: string;
  kind: StepKind;
  done_on: string;
  text: Opt<string>;
  person_id: Opt<string>;
  about_end: Opt<string>;
  created_by: Opt<string>;
  created_at: Timestamp;
}

export interface TariffTable {
  id: Generated<string>;
  organization_id: string;
  statute_id: string;
  name: string;
  legal_basis: string;
  valid_from: string;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface TariffItemTable {
  id: Generated<string>;
  organization_id: string;
  tariff_id: string;
  code: string;
  name: string;
  purpose: TariffPurpose;
  grave_type_id: Opt<string>;
  burial_kind: Opt<BurialKind>;
  unit: TariffUnit;
  cents: number;
  public_fee: Generated<boolean>;
  tax_text: Opt<string>;
  sort: Generated<number>;
}

export interface TextTemplateTable {
  id: Generated<string>;
  organization_id: string;
  key: TextKey;
  body: string;
  adopted_at: Opt<Date>;
  adopted_by: Opt<string>;
  updated_at: Timestamp;
}

export interface FeeNoticeTable {
  id: Generated<string>;
  organization_id: string;
  grave_id: string;
  debtor_person_id: string;
  status: Generated<NoticeStatus>;
  year: Opt<number>;
  number: Opt<number>;
  issued_on: Opt<string>;
  due_on: Opt<string>;
  posted_on: Opt<string>;
  posted_by: Opt<string>;
  total_cents: Opt<number>;
  snapshot: Opt<unknown>;
  file_id: Opt<string>;
  replaces_id: Opt<string>;
  cancelled_on: Opt<string>;
  cancel_reason: Opt<string>;
  late_reason: Opt<string>;
  via_agent: Generated<boolean>;
  created_by: Opt<string>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface FeeLineTable {
  id: Generated<string>;
  organization_id: string;
  grave_id: string;
  burial_id: Opt<string>;
  right_event_id: Opt<string>;
  notice_id: Opt<string>;
  /** Null together with both amounts: the tariff has no item for it yet. */
  tariff_item_id: string | null;
  purpose: Opt<'grant' | 'extension' | 'burial'>;
  text: string;
  arose_on: string;
  places: Generated<number>;
  months: Generated<number>;
  unit_cents: number | null;
  amount_cents: number | null;
  override_reason: Opt<string>;
  steps: Generated<unknown>;
  dropped_on: Opt<string>;
  drop_reason: Opt<string>;
  created_at: Timestamp;
}

export interface PaymentTable {
  id: Generated<string>;
  organization_id: string;
  notice_id: string;
  paid_on: string;
  cents: number;
  note: Opt<string>;
  created_by: Opt<string>;
  created_at: Timestamp;
}

export interface MarkerTable {
  id: Generated<string>;
  organization_id: string;
  grave_id: string;
  description: string;
  height_cm: Opt<number>;
  permit_on: Opt<string>;
  permit_reference: Opt<string>;
  origin_proof: Opt<string>;
  removed_on: Opt<string>;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface MarkerCheckTable {
  id: Generated<string>;
  organization_id: string;
  marker_id: string;
  checked_on: string;
  tester: string;
  method: string;
  result: CheckResult;
  finding: Opt<string>;
  action: Opt<string>;
  fix_until: Opt<string>;
  file_id: Opt<string>;
  created_by: Opt<string>;
  created_at: Timestamp;
}

export interface ImportRowTable {
  id: Generated<string>;
  organization_id: string;
  run_id: string;
  row_no: number;
  raw: ColumnType<Record<string, string>, string, string>;
  problems: ColumnType<ImportProblem[], string | null | undefined, string>;
  skip: Generated<boolean>;
  grave_id: Opt<string>;
}

export interface ImportMappingTable {
  organization_id: string;
  header_hash: string;
  mapping: unknown;
  updated_at: Timestamp;
}

export interface GraveFactsView {
  grave_id: string;
  organization_id: string;
  cemetery_id: string;
  statute_id: string;
  has_right: boolean;
  permanent_rest: PermanentRest | null;
  blocked_reason: string | null;
  reserved_note: string | null;
  occupancy_known: boolean;
  closed_on: string | null;
  resting: number;
  rest_until: string | null;
  rest_unknown: boolean;
  right_id: string | null;
  starts_on: string | null;
  ends_on: string | null;
  holder_person_id: string | null;
  successor_person_id: string | null;
  address_unknown_since: string | null;
  holder_died_on: string | null;
  last_right_closed_on: string | null;
  last_right_closed_reason: ClosedReason | null;
  over_on: string | null;
  announced_on: string | null;
  /** Letter, sign, public notice on record for the present end, without letters that cannot have arrived. */
  announced_kinds: Announcement[];
  right_restricted: boolean;
}

export interface FriedhofTables {
  friedhof_settings: FriedhofSettingsTable;
  digest_sent: DigestSentTable;
  statute: StatuteTable;
  cemetery: CemeteryTable;
  section: SectionTable;
  grave_type: GraveTypeTable;
  rest_rule: RestRuleTable;
  holder_info: HolderInfoTable;
  import_run: ImportRunTable;
  grave: GraveTable;
  burial: BurialTable;
  register_correction: RegisterCorrectionTable;
  usage_right: UsageRightTable;
  usage_right_event: UsageRightEventTable;
  grave_step: GraveStepTable;
  tariff: TariffTable;
  tariff_item: TariffItemTable;
  text_template: TextTemplateTable;
  fee_notice: FeeNoticeTable;
  fee_line: FeeLineTable;
  payment: PaymentTable;
  marker: MarkerTable;
  marker_check: MarkerCheckTable;
  import_row: ImportRowTable;
  import_mapping: ImportMappingTable;
  grave_facts: GraveFactsView;
}
