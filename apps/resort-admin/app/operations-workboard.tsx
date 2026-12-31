"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";

type Api = <T>(
  path: string,
  method?: string,
  data?: unknown,
  extraHeaders?: Record<string, string>,
) => Promise<T>;

type Room = {
  id: string;
  roomNumber: string;
  floor: string | null;
  status: string;
  housekeepingStatus: string;
  occupancyStatus: string;
};
type RoomType = { id: string; name: string; rooms: Room[] };
type Staff = { id: string; displayName: string | null; email: string };
type HousekeepingTask = {
  id: string;
  taskType: string;
  status: string;
  priority: string;
  scheduledFor: string | null;
  notes: string | null;
  completionNotes: string | null;
  room: { id: string; roomNumber: string; floor: string | null; housekeepingStatus: string };
  assignedTo: Staff | null;
};
type Expense = { id: string; amount: number | string; currency: string; description: string };
type Photo = { url: string; name: string; uploadedAt: string };
type MaintenanceTask = {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  scheduledFor: string | null;
  completionNotes: string | null;
  blocksRoom: boolean;
  photos: Photo[];
  room: { id: string; roomNumber: string; floor: string | null; status: string } | null;
  assignedTo: Staff | null;
  expenses: Expense[];
};
type Workboard = {
  today: string;
  arrivals: number;
  departures: number;
  roomsRequiringCleaning: number;
  roomsReadyForCheckin: number;
  pendingMaintenance: number;
  overdueTasks: number;
  staffWorkload: Array<{
    staffId: string;
    name: string;
    housekeeping: number;
    maintenance: number;
  }>;
};
type RecurringIssue = {
  issueKey: string;
  title: string;
  occurrenceCount: number;
  room: { id: string; roomNumber: string } | null;
};

const HOUSEKEEPING_STATUSES = ["pending", "assigned", "in_progress", "completed", "cancelled"];
const MAINTENANCE_STATUSES = ["open", "assigned", "in_progress", "completed", "cancelled"];
const PRIORITIES = ["low", "normal", "high", "urgent"];

function label(value: string) {
  return value.replaceAll("_", " ");
}

function localDateTime(value: string | null) {
  if (!value) return "Unscheduled";
  return new Date(value).toLocaleString();
}

export default function OperationsWorkboard({
  api,
  canHousekeeping,
  canMaintenance,
  canManageHousekeeping,
  canManageMaintenance,
  canManageRooms,
}: {
  api: Api;
  canHousekeeping: boolean;
  canMaintenance: boolean;
  canManageHousekeeping: boolean;
  canManageMaintenance: boolean;
  canManageRooms: boolean;
}) {
  const [rooms, setRooms] = useState<RoomType[]>([]);
  const [workboard, setWorkboard] = useState<Workboard | null>(null);
  const [housekeepingTasks, setHousekeepingTasks] = useState<HousekeepingTask[]>([]);
  const [housekeepingStaff, setHousekeepingStaff] = useState<Staff[]>([]);
  const [maintenanceTasks, setMaintenanceTasks] = useState<MaintenanceTask[]>([]);
  const [maintenanceStaff, setMaintenanceStaff] = useState<Staff[]>([]);
  const [recurringIssues, setRecurringIssues] = useState<RecurringIssue[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setError("");
    try {
      const requests: Promise<void>[] = [];
      if (canManageRooms || canHousekeeping || canMaintenance) {
        requests.push(api<RoomType[]>("/resort-operations/rooms").then(setRooms));
      }
      if (canHousekeeping) {
        requests.push(
          Promise.all([
            api<Workboard>("/resort-operations/housekeeping/workboard"),
            api<HousekeepingTask[]>("/resort-operations/housekeeping/tasks"),
            api<Staff[]>("/resort-operations/housekeeping/staff"),
          ]).then(([board, tasks, staff]) => {
            setWorkboard(board);
            setHousekeepingTasks(tasks);
            setHousekeepingStaff(staff);
          }),
        );
      }
      if (canMaintenance) {
        requests.push(
          Promise.all([
            api<MaintenanceTask[]>("/resort-operations/maintenance/tasks"),
            api<Staff[]>("/resort-operations/maintenance/staff"),
            api<RecurringIssue[]>("/resort-operations/maintenance/recurring"),
          ]).then(([tasks, staff, recurring]) => {
            setMaintenanceTasks(tasks);
            setMaintenanceStaff(staff);
            setRecurringIssues(recurring);
          }),
        );
      }
      await Promise.all(requests);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load operations data");
    }
  }, [api, canHousekeeping, canMaintenance, canManageRooms]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function perform(action: () => Promise<void>, success: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await refresh();
      setNotice(success);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "The operation failed");
    } finally {
      setBusy(false);
    }
  }

  function submit(
    event: FormEvent<HTMLFormElement>,
    action: (form: FormData) => Promise<void>,
    success: string,
  ) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void perform(() => action(form), success);
  }

  const allRooms = rooms.flatMap((type) =>
    type.rooms.map((room) => ({ ...room, roomTypeName: type.name })),
  );

  return (
    <div className="ops-workboard">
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
      <div className="ops-toolbar">
        <p className="ops-muted">
          Room readiness and staff tasks. Housekeeping never changes bookable room availability.
        </p>
        <button className="ops-button quiet" onClick={() => void refresh()} disabled={busy}>
          Refresh
        </button>
      </div>

      {workboard && (
        <div className="ops-metric-grid ops-workboard-metrics">
          {[
            ["Today's arrivals", workboard.arrivals],
            ["Today's departures", workboard.departures],
            ["Rooms to clean", workboard.roomsRequiringCleaning],
            ["Ready for check-in", workboard.roomsReadyForCheckin],
            ["Pending maintenance", workboard.pendingMaintenance],
            ["Overdue tasks", workboard.overdueTasks],
          ].map(([title, count]) => (
            <article className="ops-metric" key={title}>
              <div className="ops-metric-top">
                <span>{title}</span>
              </div>
              <strong>{count}</strong>
            </article>
          ))}
        </div>
      )}

      {canHousekeeping && (
        <section className="ops-card">
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">ROOM OPERATIONS</p>
              <h2>Housekeeping</h2>
            </div>
          </div>
          {canManageHousekeeping && (
            <form
              className="ops-form-grid ops-task-form"
              onSubmit={(event) =>
                submit(
                  event,
                  async (form) => {
                    await api("/resort-operations/housekeeping/tasks", "POST", {
                      roomId: form.get("roomId"),
                      taskType: form.get("taskType"),
                      priority: form.get("priority"),
                      scheduledFor: form.get("scheduledFor") || null,
                      assignedToUserId: form.get("assignedToUserId") || null,
                      notes: form.get("notes") || null,
                    });
                  },
                  "Housekeeping task created.",
                )
              }
            >
              <label>
                Room
                <select name="roomId" required defaultValue="">
                  <option value="" disabled>
                    Select room
                  </option>
                  {allRooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.roomNumber} · {room.roomTypeName}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Task type
                <select name="taskType">
                  <option value="routine">Routine cleaning</option>
                  <option value="checkin_prep">Check-in preparation</option>
                  <option value="checkout_cleaning">Checkout cleaning</option>
                  <option value="deep_clean">Deep clean</option>
                </select>
              </label>
              <label>
                Priority
                <select name="priority">
                  {PRIORITIES.map((priority) => (
                    <option key={priority}>{priority}</option>
                  ))}
                </select>
              </label>
              <label>
                Assign staff
                <select name="assignedToUserId" defaultValue="">
                  <option value="">Unassigned</option>
                  {housekeepingStaff.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.displayName || person.email}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Schedule
                <input name="scheduledFor" type="datetime-local" />
              </label>
              <label className="ops-span-all">
                Notes
                <input name="notes" maxLength={2000} />
              </label>
              <button className="ops-button" disabled={busy}>
                Create task
              </button>
            </form>
          )}
          <div className="ops-work-task-grid">
            {housekeepingTasks.map((task) => (
              <article className="ops-task-card" key={task.id}>
                <div className="ops-card-heading">
                  <div>
                    <p className="ops-kicker">
                      ROOM {task.room.roomNumber} · {label(task.taskType)}
                    </p>
                    <h3>{task.room.floor ? `Floor ${task.room.floor}` : "Room task"}</h3>
                  </div>
                  <span className={`ops-badge status-${task.status}`}>{label(task.status)}</span>
                </div>
                <p className="ops-muted">
                  Priority: {task.priority} · {localDateTime(task.scheduledFor)}
                </p>
                {task.notes && <p>{task.notes}</p>}
                <p className="ops-muted">Room state: {label(task.room.housekeepingStatus)}</p>
                {canManageHousekeeping ? (
                  <form
                    className="ops-task-edit"
                    onSubmit={(event) =>
                      submit(
                        event,
                        async (form) => {
                          await api(`/resort-operations/housekeeping/tasks/${task.id}`, "PATCH", {
                            status: form.get("status"),
                            priority: form.get("priority"),
                            assignedToUserId: form.get("assignedToUserId") || null,
                            completionNotes: form.get("completionNotes") || null,
                          });
                        },
                        "Housekeeping task updated.",
                      )
                    }
                  >
                    <label>
                      Status
                      <select name="status" defaultValue={task.status}>
                        {HOUSEKEEPING_STATUSES.map((status) => (
                          <option key={status} value={status}>
                            {label(status)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Priority
                      <select name="priority" defaultValue={task.priority}>
                        {PRIORITIES.map((priority) => (
                          <option key={priority}>{priority}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Assigned to
                      <select name="assignedToUserId" defaultValue={task.assignedTo?.id ?? ""}>
                        <option value="">Unassigned</option>
                        {housekeepingStaff.map((person) => (
                          <option key={person.id} value={person.id}>
                            {person.displayName || person.email}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="ops-span-all">
                      Completion notes
                      <input
                        name="completionNotes"
                        defaultValue={task.completionNotes ?? ""}
                        maxLength={2000}
                      />
                    </label>
                    <button className="ops-button quiet" disabled={busy}>
                      Save task
                    </button>
                  </form>
                ) : (
                  <p className="ops-muted">
                    Assigned to {task.assignedTo?.displayName || task.assignedTo?.email || "nobody"}
                  </p>
                )}
              </article>
            ))}
            {!housekeepingTasks.length && <p className="ops-empty">No housekeeping tasks.</p>}
          </div>

          <h3 className="ops-subheading">Room readiness</h3>
          <div className="ops-room-list ops-room-readiness">
            {allRooms.map((room) => (
              <div className="ops-room-state" key={room.id}>
                <span>
                  <strong>Room {room.roomNumber}</strong>
                  <small>
                    {room.roomTypeName} · {label(room.occupancyStatus)} · availability:{" "}
                    {label(room.status)}
                  </small>
                </span>
                <label>
                  Housekeeping
                  <select
                    aria-label={`Housekeeping status for room ${room.roomNumber}`}
                    value={room.housekeepingStatus}
                    disabled={!canManageHousekeeping}
                    onChange={(event) =>
                      void perform(async () => {
                        await api(
                          `/resort-operations/housekeeping/rooms/${room.id}/status`,
                          "PATCH",
                          { status: event.target.value },
                        );
                      }, "Housekeeping status updated.")
                    }
                  >
                    {["dirty", "cleaning", "clean", "inspected"].map((status) => (
                      <option key={status} value={status}>
                        {label(status)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Availability
                  <select
                    aria-label={`Availability for room ${room.roomNumber}`}
                    value={room.status}
                    disabled={!canManageRooms}
                    onChange={(event) =>
                      void perform(async () => {
                        await api(`/resort-operations/rooms/${room.id}/status`, "PATCH", {
                          status: event.target.value,
                        });
                      }, "Room availability updated.")
                    }
                  >
                    {["available", "maintenance", "out_of_order"].map((status) => (
                      <option key={status} value={status}>
                        {label(status)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ))}
          </div>
          {!!workboard?.staffWorkload.length && (
            <>
              <h3 className="ops-subheading">Staff workload</h3>
              <div className="ops-table-wrap">
                <table className="ops-table ops-workload-table">
                  <thead>
                    <tr>
                      <th>Staff member</th>
                      <th>Housekeeping</th>
                      <th>Maintenance</th>
                      <th>Total active</th>
                    </tr>
                  </thead>
                  <tbody>
                    {workboard.staffWorkload.map((person) => (
                      <tr key={person.staffId}>
                        <td>{person.name}</td>
                        <td>{person.housekeeping}</td>
                        <td>{person.maintenance}</td>
                        <td>{person.housekeeping + person.maintenance}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      )}

      {canMaintenance && (
        <section className="ops-card">
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">REPAIRS & FACILITIES</p>
              <h2>Maintenance</h2>
            </div>
          </div>
          {canManageMaintenance && (
            <form
              className="ops-form-grid ops-task-form"
              onSubmit={(event) =>
                submit(
                  event,
                  async (form) => {
                    await api("/resort-operations/maintenance/tasks", "POST", {
                      roomId: form.get("roomId") || null,
                      title: form.get("title"),
                      description: form.get("description"),
                      priority: form.get("priority"),
                      scheduledFor: form.get("scheduledFor") || null,
                      assignedToUserId: form.get("assignedToUserId") || null,
                      blocksRoom: form.get("blocksRoom") === "on",
                    });
                  },
                  "Maintenance request created.",
                )
              }
            >
              <label>
                Issue title
                <input name="title" maxLength={180} required />
              </label>
              <label>
                Room
                <select name="roomId" defaultValue="">
                  <option value="">Property-wide</option>
                  {allRooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.roomNumber} · {room.roomTypeName}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Priority
                <select name="priority">
                  {PRIORITIES.map((priority) => (
                    <option key={priority}>{priority}</option>
                  ))}
                </select>
              </label>
              <label>
                Assign staff
                <select name="assignedToUserId" defaultValue="">
                  <option value="">Unassigned</option>
                  {maintenanceStaff.map((person) => (
                    <option key={person.id} value={person.id}>
                      {person.displayName || person.email}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Schedule
                <input name="scheduledFor" type="datetime-local" />
              </label>
              <label className="ops-check-label">
                <input name="blocksRoom" type="checkbox" /> Mark room unavailable
              </label>
              <label className="ops-span-all">
                Description
                <textarea name="description" rows={3} maxLength={5000} required />
              </label>
              <button className="ops-button" disabled={busy}>
                Create maintenance request
              </button>
            </form>
          )}
          <div className="ops-work-task-grid">
            {maintenanceTasks.map((task) => (
              <article className="ops-task-card" key={task.id}>
                <div className="ops-card-heading">
                  <div>
                    <p className="ops-kicker">
                      {task.room ? `ROOM ${task.room.roomNumber}` : "PROPERTY-WIDE"} ·{" "}
                      {task.priority}
                    </p>
                    <h3>{task.title}</h3>
                  </div>
                  <span className={`ops-badge status-${task.status}`}>{label(task.status)}</span>
                </div>
                <p>{task.description}</p>
                <p className="ops-muted">
                  {localDateTime(task.scheduledFor)} ·{" "}
                  {task.blocksRoom ? "Blocks room capacity" : "Does not block room capacity"}
                </p>
                {task.photos.map((photo) => (
                  <a
                    className="ops-task-photo"
                    key={photo.url}
                    href={photo.url}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {photo.name}
                  </a>
                ))}
                {canManageMaintenance ? (
                  <>
                    <form
                      className="ops-task-edit"
                      onSubmit={(event) =>
                        submit(
                          event,
                          async (form) => {
                            await api(`/resort-operations/maintenance/tasks/${task.id}`, "PATCH", {
                              status: form.get("status"),
                              priority: form.get("priority"),
                              assignedToUserId: form.get("assignedToUserId") || null,
                              completionNotes: form.get("completionNotes") || null,
                            });
                          },
                          "Maintenance task updated.",
                        )
                      }
                    >
                      <label>
                        Status
                        <select name="status" defaultValue={task.status}>
                          {MAINTENANCE_STATUSES.map((status) => (
                            <option key={status} value={status}>
                              {label(status)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Priority
                        <select name="priority" defaultValue={task.priority}>
                          {PRIORITIES.map((priority) => (
                            <option key={priority}>{priority}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Assigned to
                        <select name="assignedToUserId" defaultValue={task.assignedTo?.id ?? ""}>
                          <option value="">Unassigned</option>
                          {maintenanceStaff.map((person) => (
                            <option key={person.id} value={person.id}>
                              {person.displayName || person.email}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="ops-span-all">
                        Completed work notes
                        <input
                          name="completionNotes"
                          defaultValue={task.completionNotes ?? ""}
                          maxLength={3000}
                        />
                      </label>
                      <button className="ops-button quiet" disabled={busy}>
                        Save task
                      </button>
                    </form>
                    <form
                      className="ops-inline-form"
                      onSubmit={(event) =>
                        submit(
                          event,
                          async (form) => {
                            const photo = form.get("file");
                            if (!(photo instanceof File) || !photo.size)
                              throw new Error("Choose a photo first");
                            const upload = new FormData();
                            upload.append("file", photo);
                            await api(
                              `/resort-operations/maintenance/tasks/${task.id}/photos`,
                              "POST",
                              upload,
                            );
                          },
                          "Maintenance photo uploaded.",
                        )
                      }
                    >
                      <input
                        name="file"
                        type="file"
                        accept="image/jpeg,image/png,image/webp"
                        required
                      />
                      <button className="ops-button quiet" disabled={busy}>
                        Upload photo
                      </button>
                    </form>
                    <form
                      className="ops-inline-form"
                      onSubmit={(event) =>
                        submit(
                          event,
                          async (form) => {
                            await api(
                              `/resort-operations/maintenance/tasks/${task.id}/expenses`,
                              "POST",
                              {
                                amount: Number(form.get("amount")),
                                description: form.get("description"),
                              },
                            );
                          },
                          "Maintenance expense recorded.",
                        )
                      }
                    >
                      <input
                        name="amount"
                        type="number"
                        min="0.01"
                        step="0.01"
                        placeholder="Amount"
                        required
                      />
                      <input
                        name="description"
                        maxLength={500}
                        placeholder="Expense details"
                        required
                      />
                      <button className="ops-button quiet" disabled={busy}>
                        Record expense
                      </button>
                    </form>
                  </>
                ) : (
                  <p className="ops-muted">
                    Assigned to {task.assignedTo?.displayName || task.assignedTo?.email || "nobody"}
                  </p>
                )}
                {!!task.expenses.length && (
                  <ul className="ops-expense-list">
                    {task.expenses.map((expense) => (
                      <li key={expense.id}>
                        {expense.description}:{" "}
                        {new Intl.NumberFormat(undefined, {
                          style: "currency",
                          currency: expense.currency,
                        }).format(Number(expense.amount))}
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            ))}
            {!maintenanceTasks.length && <p className="ops-empty">No maintenance requests.</p>}
          </div>

          <h3 className="ops-subheading">Recurring issues</h3>
          {recurringIssues.length ? (
            <div className="ops-table-wrap">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th>Issue</th>
                    <th>Room</th>
                    <th>Occurrences</th>
                  </tr>
                </thead>
                <tbody>
                  {recurringIssues.map((issue) => (
                    <tr key={issue.issueKey}>
                      <td>{issue.title}</td>
                      <td>{issue.room?.roomNumber ?? "Property-wide"}</td>
                      <td>{issue.occurrenceCount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="ops-muted">No recurring issues recorded yet.</p>
          )}
        </section>
      )}
    </div>
  );
}
