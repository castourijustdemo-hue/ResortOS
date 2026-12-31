export type OtaConnectorContext = {
  resortId: string;
  connectionId: string;
  externalPropertyId: string;
  credentials: Record<string, unknown>;
  idempotencyKey?: string;
};

export type OtaExternalProperty = {
  externalPropertyId: string;
  name: string;
};

export type OtaExternalRoomType = {
  externalRoomId: string;
  name: string;
};

export type OtaExternalRatePlan = {
  externalRatePlanId: string;
  externalRoomId: string;
  name: string;
};

export type OtaRoomMapping = {
  externalRoomId: string;
  roomTypeId: string;
};

export type OtaRateMapping = {
  externalRatePlanId: string;
  ratePlanId: string;
};

export type NormalizedOtaReservation = {
  externalReservationId: string;
  externalPropertyId: string;
  changeType: "new" | "modified" | "cancelled";
  status: string;
  currency: string;
  total: number;
  checkIn: string;
  checkOut: string;
  guest: {
    firstName: string;
    lastName: string;
    email?: string | null;
    phone?: string | null;
  };
  rooms: Array<{
    externalRoomId: string;
    externalRatePlanId?: string | null;
    quantity: number;
    adults: number;
    children: number;
    total: number;
  }>;
  rawPayload: unknown;
};

export type OtaReservationEvent = {
  externalEventId: string;
  occurredAt: string;
  reservation: NormalizedOtaReservation;
};

export type OtaAvailabilityUpdate = {
  externalRoomId: string;
  date: string;
  availableCount: number;
};

export type OtaRateUpdate = {
  externalRoomId: string;
  externalRatePlanId: string;
  date: string;
  amount: number;
  currency: string;
};

export type OtaRestrictionUpdate = {
  externalRoomId: string;
  externalRatePlanId?: string | null;
  date: string;
  closed: boolean;
  closedToArrival?: boolean;
  closedToDeparture?: boolean;
  minimumLengthOfStay?: number | null;
  maximumLengthOfStay?: number | null;
};

export type OtaSyncResult = {
  accepted: number;
  rejected: number;
  completedAt: string;
  externalReference?: string | null;
};

export type OtaSynchronizationStatus = {
  status: string;
  lastSuccessfulAt?: string | null;
  lastError?: string | null;
};

export type OtaApiError = {
  code: string;
  message: string;
  retryable: boolean;
};

export interface OtaConnector {
  readonly channelCode: string;
  authenticate(context: OtaConnectorContext): Promise<void>;
  connectProperty(
    context: OtaConnectorContext,
    property: OtaExternalProperty,
  ): Promise<OtaExternalProperty>;
  retrievePropertyDetails(context: OtaConnectorContext): Promise<OtaExternalProperty>;
  retrieveRoomTypes(context: OtaConnectorContext): Promise<OtaExternalRoomType[]>;
  retrieveRatePlans(context: OtaConnectorContext): Promise<OtaExternalRatePlan[]>;
  mapExternalRooms(context: OtaConnectorContext, mappings: OtaRoomMapping[]): Promise<void>;
  mapExternalRatePlans(context: OtaConnectorContext, mappings: OtaRateMapping[]): Promise<void>;
  retrieveReservations(
    context: OtaConnectorContext,
    since?: string,
  ): Promise<OtaReservationEvent[]>;
  receiveReservationEvent(
    context: OtaConnectorContext,
    payload: unknown,
  ): Promise<OtaReservationEvent>;
  importReservation(
    context: OtaConnectorContext,
    reservation: NormalizedOtaReservation,
  ): Promise<OtaSyncResult>;
  importReservationModification(
    context: OtaConnectorContext,
    reservation: NormalizedOtaReservation,
  ): Promise<OtaSyncResult>;
  importReservationCancellation(
    context: OtaConnectorContext,
    reservation: NormalizedOtaReservation,
  ): Promise<OtaSyncResult>;
  pushAvailability(
    context: OtaConnectorContext,
    updates: OtaAvailabilityUpdate[],
  ): Promise<OtaSyncResult>;
  pushRates(context: OtaConnectorContext, updates: OtaRateUpdate[]): Promise<OtaSyncResult>;
  pushRestrictions(
    context: OtaConnectorContext,
    updates: OtaRestrictionUpdate[],
  ): Promise<OtaSyncResult>;
  reconcileInventory(
    context: OtaConnectorContext,
    fromDate: string,
    toDate: string,
  ): Promise<OtaSyncResult>;
  retrieveSynchronizationStatus(context: OtaConnectorContext): Promise<OtaSynchronizationStatus>;
  handleApiError(error: unknown): OtaApiError;
}
