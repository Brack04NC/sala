export type Status =
  | "pending"
  | "confirmed"
  | "arrived"
  | "seated"
  | "completed"
  | "cancelled";
export type Zone = "any" | "window" | "inner";
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type RoomElementKind =
  | "door"
  | "window"
  | "column"
  | "wall"
  | "fixed"
  | "passage"
  | "freezone";
export type WallSide = "north" | "east" | "south" | "west";
export interface RoomElement extends Rect {
  id: string;
  kind: RoomElementKind;
  label: string;
  side?: WallSide;
  accessDepth?: number;
}
export interface RoomPlan {
  w: number;
  h: number;
  elements: RoomElement[];
}
export interface Table extends Rect {
  id: string;
  seats: number;
  rotation: number;
  locked: boolean;
  zone: Zone;
  serviceZoneId?: string;
  waiterId?: string | null;
  manualMoveAllowed?: boolean;
  specification?: { seats?: number; width?: number; height?: number };
}
export interface Assembly {
  id: string;
  tableIds: string[];
  capacity: number;
  label: string;
}
export interface TablePose {
  id: string;
  x: number;
  y: number;
  rotation: number;
}
export interface ServiceLayout {
  positions: TablePose[];
  assemblies: Assembly[];
  inventory?: Table[];
  room?: RoomPlan;
  manualMoveIds?: string[];
  layoutFrom?: number;
}
export interface TimedLayout extends ServiceLayout {
  from: number;
}
export interface Booking {
  id: string;
  name: string;
  guests: number;
  date: string;
  time: string;
  duration: number;
  reset: number;
  status: Status;
  tables: string[];
  zone: Zone;
  notes: string;
  seatedAt?: number;
  endedAt?: number;
  issue?: string;
  resizeFrom?: string[];
  assignmentPaused?: boolean;
}
export interface Settings {
  name: string;
  clearance: number;
  duration: number;
  reset: number;
  zoneStripes?: Partial<Record<Zone, string>>;
}
export interface AppState {
  schema: 1;
  revision: number;
  retiredTables?: Table[];
  tables: Table[];
  assemblies: Assembly[];
  bookings: Booking[];
  settings: Settings;
  room?: RoomPlan;
  demoOccupancyVersion?: 1;
  layoutFrom?: number;
  layoutManualMoveIds?: string[];
  team?: Team;
  history?: HistoryEntry[];
  historyVersion?: 1;
  defaultLayout?: ServiceLayout;
  serviceLayouts?: Record<string, ServiceLayout>;
  layoutDate?: string;
  layoutNotice?: string;
  layoutTime?: number;
  serviceTimeline?: Record<string, TimedLayout[]>;
}
export interface ServiceZone {
  id: string;
  name: string;
  color: string;
  waiterId?: string;
}
export interface Waiter {
  id: string;
  name: string;
  active: boolean;
}
export interface Team {
  useZones: boolean;
  useWaiters: boolean;
  zones: ServiceZone[];
  waiters: Waiter[];
}
export interface ResourceSnapshot {
  id: string;
  seats: number;
  zoneId?: string;
  zoneName: string;
  waiterId?: string;
  waiterName: string;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
}
export interface BookingSnapshot {
  booking: Booking;
  resources: ResourceSnapshot[];
}
export interface HistoryEntry {
  id: string;
  at: number;
  effectiveAt: number;
  target: "booking" | "table";
  entityId: string;
  action: "imported" | "created" | "updated" | "deleted" | "restored";
  before?: BookingSnapshot;
  after?: BookingSnapshot;
  tableBefore?: ResourceSnapshot;
  tableAfter?: ResourceSnapshot;
}
export interface Proposal {
  revision: number;
  serviceDate: string;
  viewTime: number;
  tables: Table[];
  assemblies: Assembly[];
  bookings: Booking[];
  operations: string[];
  moved: string[];
  assigned: string[];
  unresolved: string[];
  manualMoved?: string[];
  diagnostics?: Record<string, string>;
  elapsedMs?: number;
}
export const STATUS: Record<Status, string> = {
  pending: "Da assegnare",
  confirmed: "Confermata",
  arrived: "Arrivata",
  seated: "Accomodata",
  completed: "Conclusa",
  cancelled: "Annullata",
};
export const ZONES: Record<Zone, string> = {
  any: "Nessuna preferenza",
  window: "Lato finestre",
  inner: "Sala interna",
};
