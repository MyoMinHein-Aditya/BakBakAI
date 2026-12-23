export interface DashboardSummary {
  totalEvents: number;
  totalGuests: number;
  totalCampaigns: number;
  totalCalls: number;
  completedCalls: number;
  failedCalls: number;
  confirmedRsvps: number;
  declinedRsvps: number;
  pendingRsvps: number;
}

export interface DashboardOverviewEvent {
  id: string;
  title: string;
  eventType: string | null;
  startsAt: string;
  status: string;
  updatedAt: string;
  totalGuests: number;
  attending: number;
  notAttending: number;
  pending: number;
  unclear: number;
  unreachable: number;
  campaignStatus: string | null;
  agentStatus: string;
}

export interface DashboardOverview {
  totalEvents: number;
  totalGuests: number;
  attending: number;
  notAttending: number;
  unclear: number;
  unreachable: number;
  pending: number;
  completedCalls: number;
  failedCalls: number;
  events: DashboardOverviewEvent[];
}
