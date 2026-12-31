import type { EventStatus } from "@prisma/client";
import type { AuthActor } from "@/modules/auth";

export type { EventStatus };

export interface EventCounts {
  guests: number;
  campaigns: number;
}

export interface EventRecord {
  id: string;
  userId: string;
  title: string;
  eventType: string | null;
  description: string | null;
  organizerName?: string | null;
  venue: string | null;
  venueAddress: string | null;
  dressCode?: string | null;
  eventTheme?: string | null;
  additionalEventDetails?: string | null;
  agentGender?: string | null;
  startsAt: Date;
  endsAt: Date | null;
  timezone: string;
  languageCode: string | null;
  scriptTemplate: string | null;
  status: EventStatus;
  defaultVoiceProfileId: string | null;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
  _count?: EventCounts;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedEvents {
  items: EventRecord[];
  meta: PaginationMeta;
}

export interface CreateEventInput {
  title: string;
  eventType?: string | null;
  description?: string | null;
  organizerName?: string | null;
  venue?: string | null;
  venueAddress?: string | null;
  dressCode?: string | null;
  eventTheme?: string | null;
  additionalEventDetails?: string | null;
  agentGender?: string | null;
  startsAt: Date;
  endsAt?: Date | null;
  timezone?: string;
  languageCode?: string | null;
  scriptTemplate?: string | null;
  status?: EventStatus;
  defaultVoiceProfileId?: string | null;
}

export interface UpdateEventInput {
  title?: string;
  eventType?: string | null;
  description?: string | null;
  organizerName?: string | null;
  venue?: string | null;
  venueAddress?: string | null;
  dressCode?: string | null;
  eventTheme?: string | null;
  additionalEventDetails?: string | null;
  agentGender?: string | null;
  startsAt?: Date;
  endsAt?: Date | null;
  timezone?: string;
  languageCode?: string | null;
  scriptTemplate?: string | null;
  status?: EventStatus;
  defaultVoiceProfileId?: string | null;
}

export interface ListEventsFilter {
  page: number;
  limit: number;
  status?: EventStatus;
  search?: string;
}

export interface EventRepository {
  create(userId: string, input: CreateEventInput): Promise<EventRecord>;
  findById(eventId: string): Promise<EventRecord | null>;
  findByIdWithCounts(eventId: string): Promise<EventRecord | null>;
  listByUser(userId: string, filter: ListEventsFilter): Promise<PaginatedEvents>;
  updateById(eventId: string, input: UpdateEventInput): Promise<EventRecord>;
  softDeleteById(eventId: string): Promise<EventRecord>;
  isVoiceProfileAccessible(userId: string, voiceProfileId: string): Promise<boolean>;
  findAccessibleVoiceSpeaker?(userId: string, voiceProfileId: string): Promise<string | null>;
}

export interface EventService {
  createEvent(actor: AuthActor, input: CreateEventInput): Promise<EventRecord>;
  listEvents(actor: AuthActor, filter: ListEventsFilter): Promise<PaginatedEvents>;
  getEventById(actor: AuthActor, eventId: string): Promise<EventRecord>;
  updateEvent(actor: AuthActor, eventId: string, input: UpdateEventInput): Promise<EventRecord>;
  deleteEvent(actor: AuthActor, eventId: string): Promise<EventRecord>;
}
