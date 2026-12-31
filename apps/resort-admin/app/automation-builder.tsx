"use client";

import { DragEvent, useCallback, useEffect, useState } from "react";

type Api = <T>(
  path: string,
  method?: string,
  data?: unknown,
  extraHeaders?: Record<string, string>,
) => Promise<T>;
type NodeType = "action" | "condition" | "delay";
type WorkflowNode = {
  id: string;
  type: NodeType;
  action?: string;
  config: Record<string, unknown>;
  nextNodeId?: string;
  trueNodeId?: string;
  falseNodeId?: string;
};
type WorkflowDefinition = {
  trigger: { type: string; config: Record<string, unknown> };
  startNodeId: string;
  nodes: WorkflowNode[];
};
type Workflow = {
  id: string;
  name: string;
  description: string | null;
  triggerType: string;
  status: string;
  version: number;
  definition: WorkflowDefinition;
  updatedAt: string;
};
type Run = {
  id: string;
  workflowId: string;
  workflowVersion: number;
  status: string;
  triggerPayload: Record<string, unknown>;
  output: Record<string, unknown> | null;
  errorMessage: string | null;
  attemptCount: number;
  createdAt: string;
  completedAt: string | null;
  workflow: { id: string; name: string };
  actionExecutions: Array<{ nodeId: string; status: string; errorMessage: string | null }>;
};
type StaffTask = {
  id: string;
  title: string;
  description: string | null;
  taskType: string;
  status: string;
  createdAt: string;
  assignedTo: { displayName: string | null; email: string } | null;
  workflow: { id: string; name: string } | null;
};
type WorkflowVersion = {
  id: string;
  version: number;
  createdAt: string;
  createdByUserId: string | null;
};
type DryRun = {
  dryRun: boolean;
  sideEffectsPerformed: boolean;
  path: Array<{ nodeId: string; type: string; action?: string; outcome?: string }>;
  message: string;
};

const TRIGGERS = [
  ["new_booking", "New booking"],
  ["booking_confirmed", "Booking confirmed"],
  ["payment_received", "Payment received"],
  ["payment_failed", "Payment failed"],
  ["booking_cancelled", "Booking cancelled"],
  ["booking_modified", "Booking modified"],
  ["new_enquiry", "New enquiry"],
  ["guest_check_in", "Guest check-in"],
  ["guest_check_out", "Guest checkout"],
  ["service_request_created", "Service request created"],
  ["guest_review_received", "Guest review received"],
  ["birthday", "Birthday"],
  ["anniversary", "Anniversary"],
  ["scheduled_datetime", "Scheduled date and time"],
  ["guest_inactivity", "Guest inactivity"],
] as const;
const ACTIONS = [
  ["send_whatsapp_message", "Send WhatsApp message"],
  ["send_email", "Send email"],
  ["send_sms", "Send SMS"],
  ["create_staff_notification", "Create staff notification"],
  ["update_crm_segment", "Update CRM segment"],
  ["create_task", "Create task"],
  ["send_payment_reminder", "Send payment reminder"],
  ["send_booking_reminder", "Send booking reminder"],
  ["trigger_webhook", "Trigger webhook"],
] as const;
const OPERATORS = ["eq", "neq", "gt", "gte", "lt", "lte", "contains", "exists"];

function triggerName(value: string) {
  return TRIGGERS.find(([key]) => key === value)?.[1] ?? value;
}

function newNodeId() {
  return `node-${crypto.randomUUID()}`;
}

function copyDefinition(definition: WorkflowDefinition): WorkflowDefinition {
  return JSON.parse(JSON.stringify(definition)) as WorkflowDefinition;
}

function formatDate(value: string) {
  return new Date(value).toLocaleString();
}

export default function AutomationBuilder({ api, canManage }: { api: Api; canManage: boolean }) {
  const [workflows, setWorkflows] = useState<Workflow[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [tasks, setTasks] = useState<StaffTask[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [editing, setEditing] = useState<Workflow | null>(null);
  const [versions, setVersions] = useState<WorkflowVersion[]>([]);
  const [draggedType, setDraggedType] = useState<NodeType | null>(null);
  const [dryRun, setDryRun] = useState<DryRun | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const selected = workflows.find((workflow) => workflow.id === selectedId) ?? null;

  const refresh = useCallback(async () => {
    setError("");
    try {
      const [loaded, history, staffTasks] = await Promise.all([
        api<Workflow[]>("/resort-operations/automation/workflows"),
        api<Run[]>("/resort-operations/automation/executions"),
        api<StaffTask[]>("/resort-operations/automation/staff-tasks"),
      ]);
      setWorkflows(loaded);
      setRuns(history);
      setTasks(staffTasks);
      if (!selectedId && loaded.length) setSelectedId(loaded[0].id);
      if (selectedId && !loaded.some((workflow) => workflow.id === selectedId)) {
        setSelectedId(loaded[0]?.id ?? "");
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not load workflow data");
    }
  }, [api, selectedId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!selected) {
      setEditing(null);
      setVersions([]);
      return;
    }
    setEditing({ ...selected, definition: copyDefinition(selected.definition) });
    void api<WorkflowVersion[]>(`/resort-operations/automation/workflows/${selected.id}/versions`)
      .then(setVersions)
      .catch((reason: unknown) => {
        setError(reason instanceof Error ? reason.message : "Could not load workflow versions");
      });
    setDryRun(null);
  }, [api, selected]);

  async function perform(action: () => Promise<void>, success: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await refresh();
      setNotice(success);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Workflow operation failed");
    } finally {
      setBusy(false);
    }
  }

  function changeDefinition(change: (definition: WorkflowDefinition) => void) {
    setEditing((current) => {
      if (!current) return current;
      const definition = copyDefinition(current.definition);
      change(definition);
      return { ...current, definition };
    });
  }

  function changeNode(nodeId: string, change: (node: WorkflowNode) => void) {
    changeDefinition((definition) => {
      const node = definition.nodes.find((entry) => entry.id === nodeId);
      if (node) change(node);
    });
  }

  function addNode(type: NodeType) {
    const id = newNodeId();
    const node: WorkflowNode =
      type === "action"
        ? { id, type, action: "send_email", config: { templateCode: "booking_confirmation" } }
        : type === "delay"
          ? { id, type, config: { minutes: 60 } }
          : {
              id,
              type,
              config: { field: "booking.paymentStatus", operator: "eq", value: "paid" },
            };
    changeDefinition((definition) => {
      definition.nodes.push(node);
      if (definition.nodes.length === 1) definition.startNodeId = id;
    });
  }

  function dropNode(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    if (draggedType) addNode(draggedType);
    setDraggedType(null);
  }

  function save() {
    if (!editing) return;
    void perform(async () => {
      const updated = await api<Workflow>(
        `/resort-operations/automation/workflows/${editing.id}`,
        "PATCH",
        {
          name: editing.name,
          description: editing.description,
          definition: editing.definition,
        },
      );
      setEditing(updated);
    }, "Workflow saved as a new draft version.");
  }

  function createWorkflow() {
    const id = newNodeId();
    void perform(async () => {
      const workflow = await api<Workflow>("/resort-operations/automation/workflows", "POST", {
        name: `New workflow ${new Date().toLocaleDateString()}`,
        description: "",
        definition: {
          trigger: { type: "new_booking", config: {} },
          startNodeId: id,
          nodes: [
            {
              id,
              type: "action",
              action: "send_email",
              config: { templateCode: "booking_confirmation" },
            },
          ],
        },
      });
      setSelectedId(workflow.id);
    }, "Workflow created.");
  }

  function runTest() {
    if (!editing) return;
    void perform(async () => {
      setDryRun(
        await api<DryRun>(`/resort-operations/automation/workflows/${editing.id}/test`, "POST", {
          triggerPayload: { bookingId: "test-booking", guestId: "test-guest" },
        }),
      );
    }, "Dry run complete. No messages or other external actions were performed.");
  }

  const nodes = editing?.definition.nodes ?? [];

  return (
    <div className="ops-automation">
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
          Workflows are isolated to this resort. Starter workflows remain drafts until reviewed and
          activated.
        </p>
        <div className="ops-automation-actions">
          <button className="ops-button quiet" onClick={() => void refresh()} disabled={busy}>
            Refresh
          </button>
          {canManage && (
            <button className="ops-button" onClick={createWorkflow} disabled={busy}>
              ＋ New workflow
            </button>
          )}
        </div>
      </div>

      <div className="ops-automation-layout">
        <aside className="ops-card ops-workflow-list">
          <div className="ops-card-heading">
            <div>
              <p className="ops-kicker">THIS RESORT</p>
              <h2>Workflows</h2>
            </div>
          </div>
          {workflows.map((workflow) => (
            <button
              className={`ops-workflow-choice ${selectedId === workflow.id ? "active" : ""}`}
              key={workflow.id}
              onClick={() => setSelectedId(workflow.id)}
            >
              <strong>{workflow.name}</strong>
              <span>
                {triggerName(workflow.triggerType)} · v{workflow.version}
              </span>
              <i className={`ops-workflow-status ${workflow.status}`}>{workflow.status}</i>
            </button>
          ))}
          {!workflows.length && <p className="ops-muted">No workflows configured.</p>}
        </aside>

        <section className="ops-card ops-workflow-editor">
          {editing ? (
            <>
              <div className="ops-card-heading ops-workflow-heading">
                <div>
                  <p className="ops-kicker">VISUAL WORKFLOW BUILDER · VERSION {editing.version}</p>
                  <h2>{editing.name}</h2>
                </div>
                <div className="ops-automation-actions">
                  <span className={`ops-badge status-${editing.status}`}>{editing.status}</span>
                  {canManage && (
                    <button className="ops-button quiet" onClick={runTest} disabled={busy}>
                      Dry run
                    </button>
                  )}
                  {canManage && (
                    <button className="ops-button" onClick={save} disabled={busy}>
                      Save draft
                    </button>
                  )}
                  {canManage && editing.status !== "active" && (
                    <button
                      className="ops-button"
                      onClick={() =>
                        void perform(async () => {
                          await api(
                            `/resort-operations/automation/workflows/${editing.id}/activate`,
                            "POST",
                          );
                        }, "Workflow activated.")
                      }
                      disabled={busy}
                    >
                      Activate
                    </button>
                  )}
                  {canManage && editing.status === "active" && (
                    <button
                      className="ops-button quiet"
                      onClick={() =>
                        void perform(async () => {
                          await api(
                            `/resort-operations/automation/workflows/${editing.id}/pause`,
                            "POST",
                          );
                        }, "Workflow paused.")
                      }
                      disabled={busy}
                    >
                      Pause
                    </button>
                  )}
                </div>
              </div>
              <div className="ops-workflow-meta">
                <label>
                  Workflow name
                  <input
                    value={editing.name}
                    maxLength={120}
                    disabled={!canManage}
                    onChange={(event) => setEditing({ ...editing, name: event.target.value })}
                  />
                </label>
                <label>
                  Description
                  <input
                    value={editing.description ?? ""}
                    maxLength={1000}
                    disabled={!canManage}
                    onChange={(event) =>
                      setEditing({ ...editing, description: event.target.value })
                    }
                  />
                </label>
                <label>
                  Trigger
                  <select
                    value={editing.definition.trigger.type}
                    disabled={!canManage}
                    onChange={(event) =>
                      changeDefinition((definition) => {
                        definition.trigger.type = event.target.value;
                        definition.trigger.config = {};
                      })
                    }
                  >
                    {TRIGGERS.map(([value, title]) => (
                      <option key={value} value={value}>
                        {title}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {editing.definition.trigger.type === "scheduled_datetime" && (
                <div className="ops-workflow-trigger-config">
                  <label>
                    Schedule type
                    <select
                      value={
                        editing.definition.trigger.config.abandonedBooking === true
                          ? "abandoned"
                          : editing.definition.trigger.config.relativeTo
                            ? "relative"
                            : "once"
                      }
                      disabled={!canManage}
                      onChange={(event) =>
                        changeDefinition((definition) => {
                          const scheduleType = event.target.value;
                          definition.trigger.config =
                            scheduleType === "abandoned"
                              ? { abandonedBooking: true }
                              : scheduleType === "relative"
                                ? { relativeTo: "booking.checkIn", offsetMinutes: -1440 }
                                : { scheduledAt: "" };
                        })
                      }
                    >
                      <option value="once">One-time date/time</option>
                      <option value="relative">Relative to check-in or checkout</option>
                      <option value="abandoned">Expired booking hold</option>
                    </select>
                  </label>
                  {editing.definition.trigger.config.relativeTo ? (
                    <>
                      <label>
                        Reference date
                        <select
                          value={String(editing.definition.trigger.config.relativeTo)}
                          disabled={!canManage}
                          onChange={(event) =>
                            changeDefinition((definition) => {
                              definition.trigger.config = {
                                ...definition.trigger.config,
                                relativeTo: event.target.value,
                              };
                            })
                          }
                        >
                          <option value="booking.checkIn">Booking check-in</option>
                          <option value="booking.checkOut">Booking checkout</option>
                        </select>
                      </label>
                      <label>
                        Offset (minutes; negative is before date)
                        <input
                          type="number"
                          value={Number(editing.definition.trigger.config.offsetMinutes ?? 0)}
                          disabled={!canManage}
                          onChange={(event) =>
                            changeDefinition((definition) => {
                              definition.trigger.config = {
                                ...definition.trigger.config,
                                offsetMinutes: Number(event.target.value),
                              };
                            })
                          }
                        />
                      </label>
                    </>
                  ) : editing.definition.trigger.config.abandonedBooking === true ? (
                    <span className="ops-muted">
                      Runs when a hold expires without creating a reservation. It only creates an
                      internal staff follow-up task.
                    </span>
                  ) : (
                    <label>
                      Run at (ISO date/time, UTC)
                      <input
                        value={String(editing.definition.trigger.config.scheduledAt ?? "")}
                        disabled={!canManage}
                        placeholder="2026-12-31T09:00:00Z"
                        onChange={(event) =>
                          changeDefinition((definition) => {
                            definition.trigger.config = { scheduledAt: event.target.value };
                          })
                        }
                      />
                    </label>
                  )}
                </div>
              )}
              {editing.definition.trigger.type === "guest_inactivity" && (
                <div className="ops-workflow-trigger-config">
                  <label>
                    Inactive days
                    <input
                      type="number"
                      min="1"
                      max="3650"
                      value={Number(editing.definition.trigger.config.inactiveDays ?? 365)}
                      disabled={!canManage}
                      onChange={(event) =>
                        changeDefinition((definition) => {
                          definition.trigger.config = {
                            ...definition.trigger.config,
                            inactiveDays: Number(event.target.value),
                          };
                        })
                      }
                    />
                  </label>
                  <label>
                    Minimum past bookings
                    <input
                      type="number"
                      min="1"
                      value={Number(editing.definition.trigger.config.minimumBookings ?? 1)}
                      disabled={!canManage}
                      onChange={(event) =>
                        changeDefinition((definition) => {
                          definition.trigger.config = {
                            ...definition.trigger.config,
                            minimumBookings: Number(event.target.value),
                          };
                        })
                      }
                    />
                  </label>
                </div>
              )}

              {canManage && (
                <div className="ops-node-palette" aria-label="Drag nodes into the workflow canvas">
                  <strong>Node palette</strong>
                  {(["action", "condition", "delay"] as NodeType[]).map((type) => (
                    <button
                      className="ops-button quiet"
                      draggable
                      key={type}
                      onDragStart={(event) => {
                        setDraggedType(type);
                        event.dataTransfer.setData("text/plain", type);
                      }}
                      onClick={() => addNode(type)}
                    >
                      ＋ {type}
                    </button>
                  ))}
                  <span>Drag a node onto the canvas, or use the buttons.</span>
                </div>
              )}
              <div
                className="ops-flow-canvas"
                onDragOver={(event) => event.preventDefault()}
                onDrop={dropNode}
                aria-label="Workflow nodes and connections"
              >
                {nodes.map((node, index) => (
                  <article className={`ops-flow-node node-${node.type}`} key={node.id}>
                    <div className="ops-flow-node-title">
                      <span className="ops-flow-node-index">{index + 1}</span>
                      <div>
                        <p className="ops-kicker">{node.type.toUpperCase()}</p>
                        <h3>
                          {node.type === "action"
                            ? (ACTIONS.find(([key]) => key === node.action)?.[1] ?? node.action)
                            : node.type === "delay"
                              ? "Wait"
                              : "Condition"}
                        </h3>
                      </div>
                      {canManage && nodes.length > 1 && (
                        <button
                          className="ops-danger quiet"
                          aria-label={`Remove node ${node.id}`}
                          onClick={() =>
                            changeDefinition((definition) => {
                              definition.nodes = definition.nodes.filter(
                                (item) => item.id !== node.id,
                              );
                              for (const item of definition.nodes) {
                                if (item.nextNodeId === node.id) item.nextNodeId = node.nextNodeId;
                                if (item.trueNodeId === node.id) item.trueNodeId = undefined;
                                if (item.falseNodeId === node.id) item.falseNodeId = undefined;
                              }
                              if (definition.startNodeId === node.id)
                                definition.startNodeId = definition.nodes[0].id;
                            })
                          }
                        >
                          Remove
                        </button>
                      )}
                    </div>
                    {node.type === "action" && (
                      <div className="ops-node-config">
                        <label>
                          Action
                          <select
                            value={node.action ?? ""}
                            disabled={!canManage}
                            onChange={(event) =>
                              changeNode(node.id, (current) => {
                                current.action = event.target.value;
                              })
                            }
                          >
                            {ACTIONS.map(([value, title]) => (
                              <option key={value} value={value}>
                                {title}
                              </option>
                            ))}
                          </select>
                        </label>
                        {[
                          "send_email",
                          "send_sms",
                          "send_whatsapp_message",
                          "send_payment_reminder",
                          "send_booking_reminder",
                        ].includes(node.action ?? "") && (
                          <>
                            <label>
                              Resort message-template code
                              <input
                                value={String(node.config.templateCode ?? "")}
                                maxLength={100}
                                disabled={!canManage}
                                onChange={(event) =>
                                  changeNode(node.id, (current) => {
                                    current.config = {
                                      ...current.config,
                                      templateCode: event.target.value,
                                    };
                                  })
                                }
                              />
                            </label>
                            {["send_payment_reminder", "send_booking_reminder"].includes(
                              node.action ?? "",
                            ) && (
                              <label>
                                Channel
                                <select
                                  value={String(node.config.channel ?? "email")}
                                  disabled={!canManage}
                                  onChange={(event) =>
                                    changeNode(node.id, (current) => {
                                      current.config = {
                                        ...current.config,
                                        channel: event.target.value,
                                      };
                                    })
                                  }
                                >
                                  {["email", "sms", "whatsapp"].map((channel) => (
                                    <option key={channel}>{channel}</option>
                                  ))}
                                </select>
                              </label>
                            )}
                          </>
                        )}
                        {node.action === "update_crm_segment" && (
                          <label>
                            Segment name
                            <input
                              value={String(node.config.segment ?? "")}
                              maxLength={80}
                              disabled={!canManage}
                              onChange={(event) =>
                                changeNode(node.id, (current) => {
                                  current.config = {
                                    ...current.config,
                                    segment: event.target.value,
                                  };
                                })
                              }
                            />
                          </label>
                        )}
                        {["create_task", "create_staff_notification"].includes(
                          node.action ?? "",
                        ) && (
                          <>
                            <label>
                              Task title
                              <input
                                value={String(node.config.title ?? "")}
                                maxLength={180}
                                disabled={!canManage}
                                onChange={(event) =>
                                  changeNode(node.id, (current) => {
                                    current.config = {
                                      ...current.config,
                                      title: event.target.value,
                                    };
                                  })
                                }
                              />
                            </label>
                            <label>
                              Description
                              <textarea
                                rows={2}
                                value={String(node.config.description ?? "")}
                                maxLength={2000}
                                disabled={!canManage}
                                onChange={(event) =>
                                  changeNode(node.id, (current) => {
                                    current.config = {
                                      ...current.config,
                                      description: event.target.value,
                                    };
                                  })
                                }
                              />
                            </label>
                            <small>
                              Use {"{{guest.firstName}}"} or {"{{booking.reference}}"} to insert
                              event values.
                            </small>
                          </>
                        )}
                        {node.action === "trigger_webhook" && (
                          <label>
                            Public HTTPS endpoint
                            <input
                              type="url"
                              value={String(node.config.url ?? "")}
                              disabled={!canManage}
                              placeholder="https://example.com/hooks/resort"
                              onChange={(event) =>
                                changeNode(node.id, (current) => {
                                  current.config = { ...current.config, url: event.target.value };
                                })
                              }
                            />
                          </label>
                        )}
                      </div>
                    )}
                    {node.type === "delay" && (
                      <label>
                        Wait duration (minutes)
                        <input
                          type="number"
                          min="1"
                          max="10080"
                          value={Number(node.config.minutes ?? 60)}
                          disabled={!canManage}
                          onChange={(event) =>
                            changeNode(node.id, (current) => {
                              current.config = {
                                ...current.config,
                                minutes: Number(event.target.value),
                              };
                            })
                          }
                        />
                      </label>
                    )}
                    {node.type === "condition" && (
                      <div className="ops-node-config">
                        <label>
                          Context field
                          <input
                            value={String(node.config.field ?? "")}
                            maxLength={120}
                            disabled={!canManage}
                            placeholder="booking.paymentStatus"
                            onChange={(event) =>
                              changeNode(node.id, (current) => {
                                current.config = { ...current.config, field: event.target.value };
                              })
                            }
                          />
                        </label>
                        <label>
                          Operator
                          <select
                            value={String(node.config.operator ?? "eq")}
                            disabled={!canManage}
                            onChange={(event) =>
                              changeNode(node.id, (current) => {
                                current.config = {
                                  ...current.config,
                                  operator: event.target.value,
                                };
                              })
                            }
                          >
                            {OPERATORS.map((operator) => (
                              <option key={operator}>{operator}</option>
                            ))}
                          </select>
                        </label>
                        <label>
                          Compare to
                          <input
                            value={String(node.config.value ?? "")}
                            disabled={!canManage}
                            onChange={(event) =>
                              changeNode(node.id, (current) => {
                                current.config = { ...current.config, value: event.target.value };
                              })
                            }
                          />
                        </label>
                      </div>
                    )}
                    {node.type === "condition" ? (
                      <div className="ops-node-links">
                        <label>
                          True branch
                          <select
                            value={node.trueNodeId ?? ""}
                            disabled={!canManage}
                            onChange={(event) =>
                              changeNode(node.id, (current) => {
                                current.trueNodeId = event.target.value || undefined;
                              })
                            }
                          >
                            {nodes
                              .filter((candidate) => candidate.id !== node.id)
                              .map((candidate) => (
                                <option key={candidate.id} value={candidate.id}>
                                  {candidate.id.slice(0, 22)}
                                </option>
                              ))}
                          </select>
                        </label>
                        <label>
                          False branch
                          <select
                            value={node.falseNodeId ?? ""}
                            disabled={!canManage}
                            onChange={(event) =>
                              changeNode(node.id, (current) => {
                                current.falseNodeId = event.target.value || undefined;
                              })
                            }
                          >
                            {nodes
                              .filter((candidate) => candidate.id !== node.id)
                              .map((candidate) => (
                                <option key={candidate.id} value={candidate.id}>
                                  {candidate.id.slice(0, 22)}
                                </option>
                              ))}
                          </select>
                        </label>
                      </div>
                    ) : (
                      <label className="ops-node-next">
                        Next node
                        <select
                          value={node.nextNodeId ?? ""}
                          disabled={!canManage}
                          onChange={(event) =>
                            changeNode(node.id, (current) => {
                              current.nextNodeId = event.target.value || undefined;
                            })
                          }
                        >
                          <option value="">End workflow</option>
                          {nodes
                            .filter((candidate) => candidate.id !== node.id)
                            .map((candidate) => (
                              <option key={candidate.id} value={candidate.id}>
                                {candidate.id.slice(0, 22)}
                              </option>
                            ))}
                        </select>
                      </label>
                    )}
                    {canManage && (
                      <label className="ops-node-start">
                        <input
                          type="radio"
                          name="workflow-start"
                          checked={editing.definition.startNodeId === node.id}
                          onChange={() =>
                            changeDefinition((definition) => {
                              definition.startNodeId = node.id;
                            })
                          }
                        />{" "}
                        Start here
                      </label>
                    )}
                  </article>
                ))}
                {!nodes.length && <p className="ops-empty">Drag a node here to start building.</p>}
              </div>

              {dryRun && (
                <div className="ops-dry-run" role="status">
                  <strong>Dry run · no side effects</strong>
                  <ol>
                    {dryRun.path.map((step, index) => (
                      <li key={`${step.nodeId}-${index}`}>
                        {step.type}
                        {step.action ? ` · ${step.action}` : ""}
                        {step.outcome ? ` · ${step.outcome}` : ""}
                      </li>
                    ))}
                  </ol>
                  <p>{dryRun.message}</p>
                </div>
              )}
              <details className="ops-version-history">
                <summary>Version history ({versions.length})</summary>
                {versions.map((version) => (
                  <p key={version.id}>
                    Version {version.version} · {formatDate(version.createdAt)}
                  </p>
                ))}
              </details>
            </>
          ) : (
            <div className="ops-empty">Select or create a workflow.</div>
          )}
        </section>
      </div>

      <section className="ops-card">
        <div className="ops-card-heading">
          <div>
            <p className="ops-kicker">OBSERVABILITY</p>
            <h2>Execution history</h2>
          </div>
        </div>
        <div className="ops-table-wrap">
          <table className="ops-table">
            <thead>
              <tr>
                <th>Workflow</th>
                <th>Version</th>
                <th>Status</th>
                <th>Started</th>
                <th>Attempts</th>
                <th>Failure</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((run) => (
                <tr key={run.id}>
                  <td>{run.workflow.name}</td>
                  <td>{run.workflowVersion}</td>
                  <td>
                    <span className={`ops-badge status-${run.status}`}>{run.status}</span>
                  </td>
                  <td>{formatDate(run.createdAt)}</td>
                  <td>{run.attemptCount}</td>
                  <td>{run.errorMessage ?? "—"}</td>
                  <td>
                    {canManage && run.status === "failed" && (
                      <button
                        className="ops-button quiet"
                        disabled={busy}
                        onClick={() =>
                          void perform(async () => {
                            await api(
                              `/resort-operations/automation/executions/${run.id}/retry`,
                              "POST",
                            );
                          }, "Execution queued for retry.")
                        }
                      >
                        Retry
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!runs.length && (
                <tr>
                  <td className="ops-empty" colSpan={7}>
                    No workflow executions yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="ops-card">
        <div className="ops-card-heading">
          <div>
            <p className="ops-kicker">STAFF FOLLOW-UP</p>
            <h2>Workflow-created tasks and notifications</h2>
          </div>
        </div>
        <div className="ops-table-wrap">
          <table className="ops-table">
            <thead>
              <tr>
                <th>Type</th>
                <th>Task</th>
                <th>Workflow</th>
                <th>Assigned to</th>
                <th>Status</th>
                <th>Created</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {tasks.map((task) => (
                <tr key={task.id}>
                  <td>{task.taskType}</td>
                  <td>
                    <strong>{task.title}</strong>
                    <small>{task.description}</small>
                  </td>
                  <td>{task.workflow?.name ?? "—"}</td>
                  <td>{task.assignedTo?.displayName || task.assignedTo?.email || "Resort team"}</td>
                  <td>{task.status}</td>
                  <td>{formatDate(task.createdAt)}</td>
                  <td>
                    {canManage && task.status === "open" && (
                      <button
                        className="ops-button quiet"
                        onClick={() =>
                          void perform(async () => {
                            await api(
                              `/resort-operations/automation/staff-tasks/${task.id}`,
                              "PATCH",
                              { status: "completed" },
                            );
                          }, "Staff task completed.")
                        }
                      >
                        Complete
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {!tasks.length && (
                <tr>
                  <td className="ops-empty" colSpan={7}>
                    No workflow tasks have been created.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
