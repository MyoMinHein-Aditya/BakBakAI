import type { Prisma } from "@prisma/client";
import type { AuthActor } from "@/modules/auth";
import type { CsvImportRowError } from "@/modules/guests/csv-import";

export interface GuestRecord {
  id: string;
  userId: string;
  eventId: string;
  name: string | null;
  phoneE164: string;
  preferredLanguage: string | null;
  isEligible: boolean;
  metadata: Prisma.JsonValue | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedGuests {
  items: GuestRecord[];
  meta: PaginationMeta;
}

export interface CreateGuestInput {
  eventId: string;
  name?: string | null;
  phoneE164: string;
  preferredLanguage?: string | null;
  isEligible?: boolean;
  metadata?: Prisma.InputJsonValue | null;
}

export interface UpdateGuestInput {
  name?: string | null;
  phoneE164?: string;
  preferredLanguage?: string | null;
  isEligible?: boolean;
  metadata?: Prisma.InputJsonValue | null;
}

export interface ListGuestsFilter {
  page: number;
  limit: number;
  eventId?: string;
  search?: string;
  isEligible?: boolean;
}

export interface ImportContactsInput {
  eventId: string;
  csvText: string;
}

export interface ImportContactsResult {
  importedCount: number;
  duplicateCount: number;
  errorCount: number;
  errors: CsvImportRowError[];
  duplicates: CsvImportRowError[];
}

export interface EventOwnershipRecord {
  id: string;
  userId: string;
}

export interface GuestRepository {
  findEventOwnership(eventId: string): Promise<EventOwnershipRecord | null>;
  findById(guestId: string): Promise<GuestRecord | null>;
  findByEventAndPhone(
    eventId: string,
    phoneE164: string,
    includeDeleted?: boolean
  ): Promise<GuestRecord | null>;
  findExistingPhonesInEvent(eventId: string, phonesE164: string[]): Promise<Set<string>>;
  create(userId: string, input: CreateGuestInput): Promise<GuestRecord>;
  restoreAndUpdate(guestId: string, input: CreateGuestInput): Promise<GuestRecord>;
  createMany(userId: string, eventId: string, rows: CreateGuestInput[]): Promise<number>;
  listByUser(userId: string, filter: ListGuestsFilter): Promise<PaginatedGuests>;
  updateById(guestId: string, input: UpdateGuestInput): Promise<GuestRecord>;
  softDeleteById(guestId: string): Promise<GuestRecord>;
}

export interface GuestService {
  createGuest(actor: AuthActor, input: CreateGuestInput): Promise<GuestRecord>;
  listGuests(actor: AuthActor, filter: ListGuestsFilter): Promise<PaginatedGuests>;
  getGuestById(actor: AuthActor, guestId: string): Promise<GuestRecord>;
  updateGuest(actor: AuthActor, guestId: string, input: UpdateGuestInput): Promise<GuestRecord>;
  deleteGuest(actor: AuthActor, guestId: string): Promise<GuestRecord>;
  importContactsCsv(actor: AuthActor, input: ImportContactsInput): Promise<ImportContactsResult>;
}
