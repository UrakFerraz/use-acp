/** Which top-level screen the demo shows. A shared type so the sidebar's nav and the main
 * orchestrator's render branch never drift apart. */
export type DemoView =
  | "chat"
  | "observability"
  | "software-factory"
  | "kanban"
  | "newio"
  | "guardian";
