import type { CirculationBottleneck } from "./circulation";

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
export type SeatProfile = "square4" | "rectangle6";
export type AssemblySeating = "long-sides" | "long-sides-with-head";
export interface Table extends Rect {
  id: string;
  seats: number;
  rotation: number;
  locked: boolean;
  zone: Zone;
  serviceZoneId?: string;
  waiterId?: string | null;
  manualMoveAllowed?: boolean;
  seatProfile?: SeatProfile;
  specification?: {
    seats?: number;
    width?: number;
    height?: number;
    seatProfile?: SeatProfile;
  };
}
export interface Assembly {
  id: string;
  tableIds: string[];
  capacity: number;
  label: string;
  seating?: Record<string, AssemblySeating>;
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
  /** One party assigned across two complete, physically separate rows. */
  splitSeating?: true;
  keepTogether?: boolean;
  zone: Zone;
  notes: string;
  seatedAt?: number;
  endedAt?: number;
  /** Earliest recorded release before a correction, including reset. */
  previousReleaseAt?: number;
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
  tableModule?: number;
  guestPassage?: number;
  serviceAisle?: number;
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
  assemblies?: AssemblySnapshot[];
}
export interface AssemblySnapshot extends Assembly {
  tables: Array<Pick<Table, "id" | "x" | "y" | "w" | "h" | "seats" | "rotation">>;
  seatSlots: Array<{
    tableId: string;
    x: number;
    y: number;
    side: WallSide;
  }>;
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
  reflowBookingId?: string;
  diagnostics?: Record<string, string>;
  elapsedMs?: number;
  comparison?: ProposalComparison;
}
export interface ProposalComparison {
  shape?: string;
  usableSeats: number;
  guests: number;
  movedTables: number;
  availableTables: number;
  availableTableIds?: string[];
  minimumPassage?: number;
  reducedPassages?: boolean;
  guestBottleneck?: CirculationBottleneck;
  serviceBottleneck?: CirculationBottleneck;
  usableArea?: number;
  seatGroups?: Array<{ tableIds: string[]; capacity: number }>;
  footprintArea?: number;
  benefit?: string;
}
export interface ProposalSearch {
  proposals: Proposal[];
  fallback: Proposal;
  exhausted: boolean;
  canLoadMore?: boolean;
  missingShapes?: string[];
  shapeDiagnostics?: Record<string, string>;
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
