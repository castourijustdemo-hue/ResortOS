"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";

type OtaApi = <T>(
  path: string,
  method?: string,
  data?: unknown,
  extraHeaders?: Record<string, string>,
) => Promise<T>;

type OtaChannel = {
  id: string;
  code: string;
  name: string;
  documentationUrl: string | null;
  accessStatus: string;
  onboarding: string[];
  liveConnectorRegistered: boolean;
};

type OtaMapping = {
  id: string;
  status: string;
  externalRoomId?: string;
  externalRatePlanId?: string;
  roomType?: { name: string; code: string };
  ratePlan?: { name: string; code: string };
};

type OtaProperty = {
  id: string;
  name: string;
  externalPropertyId: string;
  status: string;
  roomMappings: OtaMapping[];
  rateMappings: OtaMapping[];
};

type OtaConnection = {
  id: string;
  name: string;
  status: string;
  hasCredentials: boolean;
  channel: { code: string; name: string };
  properties: OtaProperty[];
  syncLogs: Array<{
    id: string;
    syncType: string;
    status: string;
    startedAt: string;
    completedAt: string | null;
  }>;
};

type MappingOptions = {
  roomTypes: Array<{ id: string; name: string; code: string }>;
  ratePlans: Array<{
    id: string;
    name: string;
    code: string;
    roomType: { id: string; name: string; code: string };
  }>;
};

type OtaActivity = {
  syncLogs: Array<{
    id: string;
    syncType: string;
    status: string;
    startedAt: string;
    completedAt: string | null;
  }>;
  errors: Array<{
    id: string;
    errorType: string;
    status: string;
    errorMessage: string;
    retryCount: number;
    createdAt: string;
  }>;
  reservations: Array<{
    id: string;
    externalReservationId: string;
    status: string;
    currency: string;
    total: string | number;
    receivedAt: string;
    property: { name: string };
  }>;
  reconciliations: Array<{
    id: string;
    status: string;
    fromDate: string;
    toDate: string;
    expectedTotal: string | number;
    actualTotal: string | number;
    difference: string | number;
    currency: string;
  }>;
};

type InventorySyncDashboard = {
  generatedAt: string;
  updateGuarantee: string;
  centralInventory: Array<{
    roomTypeId: string;
    roomTypeName: string;
    date: string | null;
    total: number;
    available: number;
    sold: number;
    blocked: number;
    status: string;
  }>;
  channels: Array<{
    id: string;
    name: string;
    channel: { code: string; name: string };
    connectionStatus: string;
    availabilityStatus: string;
    lastSync: { status: string; startedAt: string; completedAt: string | null } | null;
    pendingUpdates: number;
    failedUpdates: number;
    successfulUpdates: number;
    connectorAvailable: boolean;
  }>;
  alerts: Array<{
    id: string;
    connectionId: string;
    errorType: string;
    status: string;
    errorMessage: string;
    createdAt: string;
  }>;
  conflicts: Array<{
    id: string;
    connectionId: string;
    errorType: string;
    status: string;
    errorMessage: string;
    createdAt: string;
  }>;
  reconciliations: Array<{
    id: string;
    connectionId: string;
    status: string;
    fromDate: string;
    toDate: string;
    createdAt: string;
  }>;
};

export default function OtaChannelManager({
  api,
  canManage,
  canSync,
}: {
  api: OtaApi;
  canManage: boolean;
  canSync: boolean;
}) {
  const [channels, setChannels] = useState<OtaChannel[]>([]);
  const [connections, setConnections] = useState<OtaConnection[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [mappingOptions, setMappingOptions] = useState<MappingOptions>({
    roomTypes: [],
    ratePlans: [],
  });
  const [activity, setActivity] = useState<OtaActivity | null>(null);
  const [syncDashboard, setSyncDashboard] = useState<InventorySyncDashboard | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const selectedConnection = useMemo(
    () => connections.find((connection) => connection.id === selectedId) ?? null,
    [connections, selectedId],
  );

  const reload = useCallback(async () => {
    setError("");
    try {
      const [loadedChannels, loadedConnections, dashboard] = await Promise.all([
        api<OtaChannel[]>("/ota/channels"),
        api<OtaConnection[]>("/ota/connections"),
        api<InventorySyncDashboard>("/ota/inventory-sync"),
      ]);
      setChannels(loadedChannels);
      setConnections(loadedConnections);
      setSyncDashboard(dashboard);
      setSelectedId((current) =>
        current && loadedConnections.some((connection) => connection.id === current)
          ? current
          : (loadedConnections[0]?.id ?? ""),
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load OTA channel data");
    }
  }, [api]);

  useEffect(() => {
    void reload();
  }, [reload]);

  useEffect(() => {
    if (!selectedId) {
      setMappingOptions({ roomTypes: [], ratePlans: [] });
      setActivity(null);
      return;
    }
    let active = true;
    Promise.all([
      api<MappingOptions>(`/ota/connections/${selectedId}/mapping-options`),
      api<OtaActivity>(`/ota/connections/${selectedId}/activity?limit=30`),
    ])
      .then(([options, loadedActivity]) => {
        if (!active) return;
        setMappingOptions(options);
        setActivity(loadedActivity);
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : "Could not load OTA mappings");
        }
      });
    return () => {
      active = false;
    };
  }, [api, selectedId, connections]);

  async function perform(action: () => Promise<void>, successMessage: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(successMessage);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "OTA operation failed");
    } finally {
      setBusy(false);
    }
  }

  function submitForm(
    event: FormEvent<HTMLFormElement>,
    action: (form: FormData) => Promise<void>,
    successMessage: string,
  ) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    void perform(async () => {
      await action(form);
      formElement.reset();
      await reload();
    }, successMessage);
  }

  return (
    <>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      <article className="ops-card">
        <div className="ops-card-heading">
          <div>
            <p className="ops-kicker">CONNECTIVITY STATUS</p>
            <h2>OTA channel manager foundation</h2>
          </div>
        </div>
        <p>
          ResortOS has no approved live OTA connectors enabled. Connection requests and mapping
          references are setup data. Booking.com test-property checks can be run only after
          explicitly enabling them in the API environment. The transactional outbox captures central
          inventory changes, but live reservation and inventory synchronization remain unavailable
          until a provider connector is approved and enabled.
        </p>
      </article>

      <article className="ops-card">
        <div className="ops-card-heading">
          <div>
            <p className="ops-kicker">PARTNER ELIGIBILITY</p>
            <h2>Channel onboarding requirements</h2>
          </div>
        </div>
        <div className="ops-table-wrap">
          <table className="ops-table">
            <thead>
              <tr>
                <th>Channel</th>
                <th>Access status</th>
                <th>Live connector</th>
                <th>Onboarding</th>
              </tr>
            </thead>
            <tbody>
              {channels.map((channel) => (
                <tr key={channel.id}>
                  <td>{channel.name}</td>
                  <td>{channel.accessStatus.replaceAll("_", " ")}</td>
                  <td>{channel.liveConnectorRegistered ? "Registered" : "Not implemented"}</td>
                  <td>
                    <ol>
                      {channel.onboarding.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                    {channel.documentationUrl && (
                      <a href={channel.documentationUrl} target="_blank" rel="noreferrer">
                        Official information
                      </a>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </article>

      {canManage && (
        <form
          className="ops-card ops-form-grid"
          onSubmit={(event) =>
            submitForm(
              event,
              async (form) => {
                await api("/ota/connections", "POST", {
                  channelCode: form.get("channelCode"),
                  name: form.get("name"),
                });
              },
              "Partner-access request recorded. This did not connect to the OTA.",
            )
          }
        >
          <div className="ops-card-heading ops-span-all">
            <div>
              <p className="ops-kicker">SETUP REQUEST</p>
              <h2>Request a channel connection</h2>
            </div>
          </div>
          <label>
            Channel
            <select name="channelCode" required defaultValue="">
              <option value="" disabled>
                Select a channel
              </option>
              {channels.map((channel) => (
                <option key={channel.id} value={channel.code}>
                  {channel.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Connection name
            <input name="name" maxLength={120} required placeholder="Main property connection" />
          </label>
          <button className="ops-button" disabled={busy || channels.length === 0}>
            Save setup request
          </button>
        </form>
      )}

      <article className="ops-card">
        <div className="ops-card-heading">
          <div>
            <p className="ops-kicker">RESORT CONNECTIONS</p>
            <h2>Connected channels and setup requests</h2>
          </div>
        </div>
        {connections.length === 0 ? (
          <p>No OTA connection requests have been saved for this resort.</p>
        ) : (
          <>
            <label>
              Select a channel connection
              <select value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
                {connections.map((connection) => (
                  <option key={connection.id} value={connection.id}>
                    {connection.channel.name} · {connection.name} · {connection.status}
                  </option>
                ))}
              </select>
            </label>
            {selectedConnection && (
              <>
                <p>
                  Status: <strong>{selectedConnection.status.replaceAll("_", " ")}</strong>.
                  Credentials are encrypted per resort connection and are never returned by the API.
                </p>
                {canManage && selectedConnection.status === "awaiting_partner_access" && (
                  <button
                    className="ops-button quiet"
                    disabled={busy}
                    onClick={() =>
                      void perform(async () => {
                        await api(`/ota/connections/${selectedConnection.id}`, "PATCH", {
                          status: "cancelled",
                        });
                        await reload();
                      }, "Connection request cancelled.")
                    }
                  >
                    Cancel request
                  </button>
                )}
              </>
            )}
          </>
        )}
      </article>

      {canManage &&
        selectedConnection?.channel.code === "booking_com" &&
        selectedConnection.status !== "cancelled" && (
          <form
            className="ops-card ops-form-grid"
            onSubmit={(event) =>
              submitForm(
                event,
                async (form) => {
                  await api(`/ota/connections/${selectedConnection.id}/credentials`, "POST", {
                    clientId: form.get("clientId"),
                    clientSecret: form.get("clientSecret"),
                    environment: "test",
                  });
                },
                "Booking.com test credentials saved encrypted for this resort connection.",
              )
            }
          >
            <div className="ops-card-heading ops-span-all">
              <div>
                <p className="ops-kicker">TEST ACCESS</p>
                <h2>Configure Booking.com test credentials</h2>
              </div>
            </div>
            <p className="ops-span-all">
              Enter a test machine account Client ID and Client Secret from an approved Booking.com
              Connectivity Partner account. These credentials are stored per resort, encrypted at
              rest, and are not production credentials.
            </p>
            <label>
              Test machine account Client ID
              <input name="clientId" autoComplete="off" maxLength={200} required />
            </label>
            <label>
              Test machine account Client Secret
              <input
                name="clientSecret"
                type="password"
                autoComplete="new-password"
                maxLength={1000}
                required
              />
            </label>
            <button className="ops-button" disabled={busy}>
              Save encrypted test credentials
            </button>
          </form>
        )}

      {canSync &&
        selectedConnection?.channel.code === "booking_com" &&
        selectedConnection.hasCredentials &&
        selectedConnection.properties.length > 0 && (
          <form
            className="ops-card ops-form-grid"
            onSubmit={(event) =>
              submitForm(
                event,
                async (form) => {
                  await api(`/ota/connections/${selectedConnection.id}/test`, "POST", {
                    propertyId: form.get("propertyId"),
                  });
                },
                "Booking.com accepted the test credentials and property access check.",
              )
            }
          >
            <div className="ops-card-heading ops-span-all">
              <div>
                <p className="ops-kicker">READ-ONLY VERIFICATION</p>
                <h2>Test a linked Booking.com property</h2>
              </div>
            </div>
            <p className="ops-span-all">
              This sends a token request and a read-only room-details request using the Booking.com
              test API. It does not activate or synchronize a production channel.
            </p>
            <label>
              Test property reference
              <select name="propertyId" required>
                {selectedConnection.properties.map((property) => (
                  <option key={property.id} value={property.id}>
                    {property.name} · {property.externalPropertyId}
                  </option>
                ))}
              </select>
            </label>
            <button className="ops-button" disabled={busy}>
              Verify test credentials
            </button>
          </form>
        )}

      {selectedConnection && (
        <>
          {canManage && selectedConnection.status !== "cancelled" && (
            <form
              className="ops-card ops-form-grid"
              onSubmit={(event) =>
                submitForm(
                  event,
                  async (form) => {
                    await api(`/ota/connections/${selectedConnection.id}/properties`, "POST", {
                      externalPropertyId: form.get("externalPropertyId"),
                      name: form.get("name"),
                    });
                  },
                  "Unverified external property reference saved.",
                )
              }
            >
              <div className="ops-card-heading ops-span-all">
                <div>
                  <p className="ops-kicker">PROPERTY MAPPING</p>
                  <h2>Record an external property reference</h2>
                </div>
              </div>
              <p className="ops-span-all">
                Enter identifiers supplied by the OTA partner or property owner. ResortOS does not
                validate these values with the channel.
              </p>
              <label>
                External property ID
                <input name="externalPropertyId" maxLength={200} required />
              </label>
              <label>
                Property name
                <input name="name" maxLength={200} required />
              </label>
              <button className="ops-button" disabled={busy}>
                Save unverified property
              </button>
            </form>
          )}

          <article className="ops-card">
            <div className="ops-card-heading">
              <div>
                <p className="ops-kicker">ROOM AND RATE MAPPING</p>
                <h2>Local mappings</h2>
              </div>
            </div>
            {canManage && selectedConnection.properties.length > 0 && (
              <>
                <form
                  className="ops-form-grid"
                  onSubmit={(event) =>
                    submitForm(
                      event,
                      async (form) => {
                        await api(
                          `/ota/connections/${selectedConnection.id}/room-mappings`,
                          "POST",
                          {
                            propertyId: form.get("propertyId"),
                            roomTypeId: form.get("roomTypeId"),
                            externalRoomId: form.get("externalRoomId"),
                          },
                        );
                      },
                      "Unverified room mapping saved.",
                    )
                  }
                >
                  <label>
                    Property
                    <select name="propertyId" required>
                      {selectedConnection.properties.map((property) => (
                        <option key={property.id} value={property.id}>
                          {property.name} · {property.externalPropertyId}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Resort room category
                    <select name="roomTypeId" required>
                      {mappingOptions.roomTypes.map((roomType) => (
                        <option key={roomType.id} value={roomType.id}>
                          {roomType.name} ({roomType.code})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    External room ID
                    <input name="externalRoomId" maxLength={200} required />
                  </label>
                  <button
                    className="ops-button"
                    disabled={busy || !mappingOptions.roomTypes.length}
                  >
                    Save room mapping
                  </button>
                </form>
                <form
                  className="ops-form-grid"
                  onSubmit={(event) =>
                    submitForm(
                      event,
                      async (form) => {
                        await api(
                          `/ota/connections/${selectedConnection.id}/rate-mappings`,
                          "POST",
                          {
                            propertyId: form.get("propertyId"),
                            ratePlanId: form.get("ratePlanId"),
                            externalRatePlanId: form.get("externalRatePlanId"),
                          },
                        );
                      },
                      "Unverified rate mapping saved.",
                    )
                  }
                >
                  <label>
                    Property
                    <select name="propertyId" required>
                      {selectedConnection.properties.map((property) => (
                        <option key={property.id} value={property.id}>
                          {property.name} · {property.externalPropertyId}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Resort rate plan
                    <select name="ratePlanId" required>
                      {mappingOptions.ratePlans.map((ratePlan) => (
                        <option key={ratePlan.id} value={ratePlan.id}>
                          {ratePlan.name} · {ratePlan.roomType.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    External rate plan ID
                    <input name="externalRatePlanId" maxLength={200} required />
                  </label>
                  <button
                    className="ops-button"
                    disabled={busy || !mappingOptions.ratePlans.length}
                  >
                    Save rate mapping
                  </button>
                </form>
              </>
            )}
            {selectedConnection.properties.map((property) => (
              <div className="ops-table-wrap" key={property.id}>
                <h3>
                  {property.name} · {property.externalPropertyId} · {property.status}
                </h3>
                <table className="ops-table">
                  <thead>
                    <tr>
                      <th>Mapping</th>
                      <th>Resort item</th>
                      <th>External ID</th>
                      <th>Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {property.roomMappings.map((mapping) => (
                      <tr key={mapping.id}>
                        <td>Room</td>
                        <td>{mapping.roomType?.name ?? mapping.roomType?.code}</td>
                        <td>{mapping.externalRoomId}</td>
                        <td>{mapping.status}</td>
                        <td>
                          {canManage && (
                            <button
                              className="ops-button quiet"
                              disabled={busy}
                              onClick={() =>
                                void perform(async () => {
                                  await api(`/ota/room-mappings/${mapping.id}`, "DELETE");
                                  await reload();
                                }, "Room mapping removed.")
                              }
                            >
                              Remove
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {property.rateMappings.map((mapping) => (
                      <tr key={mapping.id}>
                        <td>Rate plan</td>
                        <td>{mapping.ratePlan?.name ?? mapping.ratePlan?.code}</td>
                        <td>{mapping.externalRatePlanId}</td>
                        <td>{mapping.status}</td>
                        <td>
                          {canManage && (
                            <button
                              className="ops-button quiet"
                              disabled={busy}
                              onClick={() =>
                                void perform(async () => {
                                  await api(`/ota/rate-mappings/${mapping.id}`, "DELETE");
                                  await reload();
                                }, "Rate mapping removed.")
                              }
                            >
                              Remove
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {property.roomMappings.length + property.rateMappings.length === 0 && (
                      <tr>
                        <td colSpan={5}>No mappings saved.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            ))}
            {!selectedConnection.properties.length && <p>No property references saved.</p>}
          </article>

          <article className="ops-card">
            <div className="ops-card-heading">
              <div>
                <p className="ops-kicker">SYNC AND RECONCILIATION</p>
                <h2>Synchronization status and activity</h2>
              </div>
              <div>
                {canSync &&
                  [
                    ["availability", "Push availability"],
                    ["rates", "Push rates"],
                    ["restrictions", "Push restrictions"],
                    ["reservations", "Retrieve reservations"],
                    ["reconciliation", "Reconcile inventory"],
                  ].map(([syncType, label]) => (
                    <button
                      className="ops-button quiet"
                      key={syncType}
                      disabled={busy}
                      onClick={() =>
                        void perform(async () => {
                          try {
                            await api(
                              `/ota/connections/${selectedConnection.id}/sync/${syncType}`,
                              "POST",
                              undefined,
                              { "Idempotency-Key": crypto.randomUUID() },
                            );
                          } catch (reason) {
                            await reload();
                            throw reason;
                          }
                        }, `${label} completed.`)
                      }
                    >
                      {label}
                    </button>
                  ))}
              </div>
            </div>
            <p>
              Manual provider sync remains unavailable until a channel connector is approved and
              implemented. Outbox events are retried and surfaced here, but are blocked rather than
              sent when no live connector exists. No rates, reservations or reconciliations are
              fabricated.
            </p>
            <p>
              {syncDashboard?.updateGuarantee} Dashboard refreshed{" "}
              {syncDashboard ? new Date(syncDashboard.generatedAt).toLocaleString() : "—"}.
            </p>
            <div className="ops-table-wrap">
              <h3>Channel synchronization health</h3>
              <table className="ops-table">
                <thead>
                  <tr>
                    <th>Channel</th>
                    <th>Connection</th>
                    <th>Channel availability</th>
                    <th>Connector</th>
                    <th>Pending</th>
                    <th>Failed / blocked</th>
                    <th>Last sync</th>
                  </tr>
                </thead>
                <tbody>
                  {(syncDashboard?.channels ?? []).map((channel) => (
                    <tr key={channel.id}>
                      <td>{channel.channel.name}</td>
                      <td>{channel.connectionStatus.replaceAll("_", " ")}</td>
                      <td>{channel.availabilityStatus}</td>
                      <td>{channel.connectorAvailable ? "Available" : "Not configured"}</td>
                      <td>{channel.pendingUpdates}</td>
                      <td>{channel.failedUpdates}</td>
                      <td>
                        {channel.lastSync
                          ? `${channel.lastSync.status} · ${new Date(channel.lastSync.startedAt).toLocaleString()}`
                          : "Never"}
                      </td>
                    </tr>
                  ))}
                  {!syncDashboard?.channels.length && (
                    <tr>
                      <td colSpan={7}>No channel connections available.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="ops-table-wrap">
              <h3>Central inventory snapshot</h3>
              <table className="ops-table">
                <thead>
                  <tr>
                    <th>Room category</th>
                    <th>Date</th>
                    <th>Total</th>
                    <th>Available</th>
                    <th>Sold</th>
                    <th>Blocked</th>
                  </tr>
                </thead>
                <tbody>
                  {(syncDashboard?.centralInventory ?? []).map((day) => (
                    <tr key={`${day.roomTypeId}-${day.date}`}>
                      <td>{day.roomTypeName}</td>
                      <td>{day.date ?? "—"}</td>
                      <td>{day.total}</td>
                      <td>{day.available}</td>
                      <td>{day.sold}</td>
                      <td>{day.blocked}</td>
                    </tr>
                  ))}
                  {!syncDashboard?.centralInventory.length && (
                    <tr>
                      <td colSpan={6}>No central inventory for the upcoming 30 days.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <ActivityTable
              title="Synchronization failures and blocked updates"
              empty="No synchronization alerts."
              rows={syncDashboard?.alerts ?? []}
            />
            <ActivityTable
              title="Reservation and inventory conflicts"
              empty="No conflict records. Inbound OTA reservations are not enabled."
              rows={syncDashboard?.conflicts ?? []}
            />
            <ActivityTable
              title="Latest reconciliation status"
              empty="No reconciliation has run."
              rows={syncDashboard?.reconciliations ?? []}
            />
            <ActivityTable
              title="Synchronization attempts"
              empty="No sync attempts."
              rows={activity?.syncLogs ?? []}
            />
            <ActivityTable
              title="Provider errors"
              empty="No provider errors recorded."
              rows={activity?.errors ?? []}
            />
            <ActivityTable
              title="OTA reservations"
              empty="No OTA reservations imported."
              rows={activity?.reservations ?? []}
            />
            <ActivityTable
              title="Reconciliation reports"
              empty="No reconciliation reports."
              rows={activity?.reconciliations ?? []}
            />
          </article>
        </>
      )}
    </>
  );
}

function ActivityTable<T extends { id: string }>({
  title,
  empty,
  rows,
}: {
  title: string;
  empty: string;
  rows: T[];
}) {
  return (
    <div className="ops-table-wrap">
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p>{empty}</p>
      ) : (
        <table className="ops-table">
          <thead>
            <tr>
              {Object.keys(rows[0])
                .filter((key) => key !== "id")
                .map((key) => (
                  <th key={key}>{key.replaceAll(/([A-Z])/g, " $1")}</th>
                ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                {Object.entries(row as Record<string, unknown>)
                  .filter(([key]) => key !== "id")
                  .map(([key, value]) => (
                    <td key={key}>
                      {value === null
                        ? "—"
                        : typeof value === "object"
                          ? JSON.stringify(value)
                          : String(value)}
                    </td>
                  ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
