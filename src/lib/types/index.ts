export type UserRole =
  | "ADMIN"
  | "SECRETARY"
  | "DESIGNER"
  | "PRINTER"
  | "MILLING"
  | "PROCESSING"
  | "FINISH"
  | "PACKAGING"
  | "DOCTOR"
  | "OWNER"
  | "ASSISTANT"
  | "COURIER";

export type Gender = "MALE" | "FEMALE";

export type MaterialType = string;

export type WorkType = string;

export type ProductionPickCategory =
  | "DESIGNER"
  | "PRINTER"
  | "PRINT_MATERIAL"
  | "MILLING_MACHINE"
  | "MILLING_MATERIAL";

export type OrderCatalogCategory =
  | "MATERIAL"
  | "WORK_TYPE"
  | "SHADE"
  | "BILLABLE"
  | ProductionPickCategory;

export interface OrderCatalogOption {
  id: string;
  category: OrderCatalogCategory;
  code: string;
  label: string;
  color?: string | null;
  group?: string | null;
  sortOrder: number;
  isActive: boolean;
  isSystem: boolean;
  imagePath?: string | null;
  /** Signed URL for imagePath (runtime). */
  imageUrl?: string | null;
  description?: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Designer / printer / material / machine recorded on an order's production stage. */
export interface OrderProductionSelection {
  id: string;
  orderId: string;
  stage: string;
  kind: ProductionPickCategory;
  optionId?: string | null;
  label: string;
  imagePath?: string | null;
  imageUrl?: string | null;
  recordedById: string;
  recordedAt: Date;
  updatedAt: Date;
}

export interface DoctorPrice {
  id: string;
  doctorId: string;
  catalogOptionId: string;
  price: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  /** Joined from catalog when available */
  code?: string;
  label?: string;
}

export type OrderPriceLine = {
  catalogOptionId: string;
  code: string;
  nameSnapshot: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
};

export type OtherWorkKind = "REWORK_FREE" | "REPAIR_OTHER";

export type PricingMode = "REGULAR" | "ALL_IN_X" | "OTHER";

export type OrderStatus =
  | "DRAFT"
  | "PENDING_APPROVAL"
  | "RETURNED"
  | "RECEIVED"
  | "FILES_ATTACHED"
  | "DESIGN"
  | "PRINTING_3D"
  | "MILLING"
  | "PROCESSING"
  | "FINISH"
  | "PACKAGING"
  | "SHIPPED"
  | "DELIVERED"
  | "CANCELLED"
  | "DELETED";

export type InventoryType = string;

export interface InventoryCategory {
  id: string;
  name: string;
  color: string;
  isSystem: boolean;
}

/** Admin-managed splint / night-guard product catalog. */
export interface SplintType {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  sortOrder: number;
  isSystem: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type FileType =
  | "PLX"
  | "STL"
  | "OBJ"
  | "PLY"
  | "OTHER_3D"
  | "IMAGE"
  | "DOCUMENT";

export type OrderFileCategory =
  | "ClinicalPhotos"
  | "Scans"
  | "Radiographs"
  | "Prescription"
  | "Documents"
  | "CAD"
  | "Manufacturing"
  | "Delivery"
  | "Other";

export type AttendanceMethod =
  | "NFC"
  | "MANUAL"
  | "GEOFENCE_AUTO"
  | "WIFI"
  | "GPS"
  | "TRUSTED_DEVICE";

export type TrustedDeviceStatus = "ACTIVE" | "BLOCKED" | "REVOKED";

export type PaymentStatus = "PENDING" | "PARTIAL" | "PAID" | "OVERDUE";

export type SalaryType = "MONTHLY" | "HOURLY";

export type PaymentMethod = "CASH" | "CHECK" | "TRANSFER" | "CREDIT_CARD";

/** Lab settings — gate geofence for QR/NFC trusted-device attendance */
export interface LabSettings {
  labLatitude?: number | null;
  labLongitude?: number | null;
  geofenceRadiusMeters?: number | null;
  gateToken?: string | null;
}

export interface StageCompletion {
  completedBy: string;
  completedAt: Date;
  /** True when this stage was filled by an admin force-complete (not a worker click). */
  adminOverride?: boolean;
}

export interface User {
  id: string;
  username: string;
  password: string;
  email: string;
  name: string;
  phone?: string | null;
  role: UserRole;
  roles: UserRole[];
  authUserId?: string | null;
  nfcTagId?: string | null;
  address?: string | null;
  salary?: number | null;
  salaryType?: SalaryType | null;
  hourlyRate?: number | null;
  color?: string | null;
  /** Explicit grant to the "כספים — הכנסות והוצאות" area (ADMIN/OWNER have it by role). */
  financeAccess?: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface Doctor {
  id: string;
  userId?: string | null;
  name: string;
  clinic?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  balance: number;
  paymentStatus: PaymentStatus;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateDoctorInput {
  name: string;
  clinic?: string | null;
  phone?: string | null;
  email: string;
  address?: string | null;
  notes?: string | null;
  username: string;
  password: string;
  confirmPassword?: string;
}

export interface UpdateDoctorInput {
  name?: string;
  clinic?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  notes?: string | null;
  isActive?: boolean;
  username?: string;
  password?: string;
  userIsActive?: boolean;
}

export interface Courier {
  id: string;
  userId?: string | null;
  name: string;
  phone: string;
  address?: string | null;
  isActive: boolean;
}

export interface Patient {
  id: string;
  name: string;
  /** ת.ז — string (leading zeros). Redacted for production staff. */
  idNumber?: string | null;
  age?: number | null;
  gender?: Gender | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Order {
  id: string;
  serialNumber: string;
  doctorId: string | null;
  patientId: string;
  entryDate: Date;
  completionDate?: Date | null;
  shade?: string | null;
  materials: MaterialType[];
  workTypes: WorkType[];
  selectedTeeth: number[];
  /** Auto-detected contiguous FDI bridge groups, e.g. [[13,14,15]]. */
  bridgeGroups: number[][];
  /** Selected splint catalog option ids (multi-select). */
  splintTypeIds: string[];
  /** Legacy primary id — mirrors splintTypeIds[0]. */
  splintTypeId?: string | null;
  description?: string | null;
  status: OrderStatus;
  assignedDesignerId?: string | null;
  processingEmployeeId?: string | null;
  finishEmployeeId?: string | null;
  totalPrice?: number | null;
  /** Linked work CHARGE payment id (set when production completes). */
  ledgerChargeId?: string | null;
  /** Priced lines snapshot at order save (historical). */
  priceLines: OrderPriceLine[];
  /** Unit price used for calculated total (primary line when single SKU). */
  priceUnit?: number | null;
  /** Billing quantity (unique selected teeth) at save. */
  priceQuantity?: number | null;
  /** Auto total before manual override. */
  calculatedPrice?: number | null;
  /** True when totalPrice differs from calculated due to manual edit. */
  priceManuallyEdited?: boolean;
  /** REGULAR | ALL_IN_X | OTHER */
  pricingMode?: PricingMode;
  allInXType?: string | null;
  pricePerJaw?: number | null;
  jawCount?: number | null;
  /** OTHER work subtype. */
  otherWorkKind?: OtherWorkKind | null;
  /** Free-text notes / repair description for OTHER. */
  otherWorkNotes?: string | null;
  notes?: string | null;
  doctorParts: OrderDoctorPart[];
  completedStages: Partial<Record<OrderStatus, StageCompletion>>;
  deletedAt?: Date | null;
  deletedBy?: string | null;
  deleteReason?: string | null;
  statusBeforeDelete?: OrderStatus | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderDoctorPart {
  partId: string;
  name: string;
  code: string;
  unit: string;
  quantity: number;
  appliedQty: number;
  stockQuantity: number;
}

export interface OrderFileModelMeta {
  ext: string;
  vertexCount: number;
  triangleCount: number;
  bbox: { min: [number, number, number]; max: [number, number, number] };
  center: [number, number, number];
  maxDim: number;
  hasVertexColors: boolean;
  hasNormals: boolean;
  parseMs?: number;
}

export interface OrderFile {
  id: string;
  orderId: string;
  fileName: string;
  fileType: FileType;
  fileSize?: number | null;
  uploadedBy: string;
  uploadedAt: Date;
  notes?: string | null;
  dataUrl?: string | null;
  mimeType?: string | null;
  storagePath?: string | null;
  category?: OrderFileCategory;
  slotKey?: string | null;
  versionKey?: string | null;
  version?: number;
  isCurrent?: boolean;
  replacesId?: string | null;
  uploadedByName?: string | null;
  /** Parsed once at upload — bbox/center/counts for fast camera setup. */
  modelMeta?: OrderFileModelMeta | null;
  thumbnailPath?: string | null;
  /** Signed URL for stored PNG thumbnail (not Base64). */
  thumbnailUrl?: string | null;
  parsedAt?: Date | null;
}

export interface OrderStatusHistory {
  id: string;
  orderId: string;
  status: OrderStatus;
  changedBy: string;
  notes?: string | null;
  createdAt: Date;
}

export interface InventoryItem {
  id: string;
  inventoryType: InventoryType;
  name: string;
  barcode: string;
  description?: string | null;
  imageUrl?: string | null;
  purchaseCost: number;
  quantity: number;
  minQuantity: number;
  unit: string;
  location?: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface InventoryMovement {
  id: string;
  itemId: string;
  quantity: number;
  type: "IN" | "OUT" | "ADJUSTMENT" | "TRANSFER" | "CATEGORY_CHANGE" | "EDIT" | "DELETE";
  unitCost: number;
  notes?: string | null;
  orderRef?: string | null;
  reason?: string | null;
  supplier?: string | null;
  fromCategory?: string | null;
  toCategory?: string | null;
  fromLocation?: string | null;
  toLocation?: string | null;
  performedBy: string;
  createdAt: Date;
}

export interface Warehouse {
  id: string;
  name: string;
  description?: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuditLogEntry {
  id: string;
  userId: string;
  action: string;
  entityType: string;
  entityId: string;
  details?: Record<string, unknown> | null;
  createdAt: Date;
  userName?: string;
}

export interface Shipment {
  id: string;
  orderId: string;
  deliveryNote: string;
  packagedBy?: string | null;
  packagedAt?: Date | null;
  shippedAt?: Date | null;
  deliveredAt?: Date | null;
  courierName?: string | null;
  courierPhone?: string | null;
  courierId?: string | null;
  arrivedAt?: Date | null;
  arrivedByUserId?: string | null;
  arrivalPhotoPath?: string | null;
  /** Signed URL for the arrival proof photo (runtime). */
  arrivalPhotoUrl?: string | null;
  arrivalLatitude?: number | null;
  arrivalLongitude?: number | null;
  arrivalNotes?: string | null;
  deliveredByUserId?: string | null;
  deliveryPhotoPath?: string | null;
  /** Signed URL for the delivery confirmation photo (runtime). */
  deliveryPhotoUrl?: string | null;
  deliveryRecipientName?: string | null;
  deliveryNotes?: string | null;
  deliveryLatitude?: number | null;
  deliveryLongitude?: number | null;
  deliveryApprovedAt?: Date | null;
  deliveryApprovedByUserId?: string | null;
  notes?: string | null;
  createdAt: Date;
  recipientSignaturePath?: string | null;
  /** Signed URL for viewing the PNG (runtime). */
  recipientSignatureUrl?: string | null;
  recipientSignedAt?: Date | null;
  recipientSignerName?: string | null;
  recipientSignerUserId?: string | null;
  recipientSignatureIp?: string | null;
  recipientSignatureDeviceId?: string | null;
  lockedAt?: Date | null;
}

export type ShipmentSignatureInput = {
  /** PNG data URL from canvas */
  dataUrl: string;
  signerName?: string | null;
  deviceId?: string | null;
};

export type TransactionType = "PAYMENT" | "CHARGE" | "SALARY" | "ADJUSTMENT";

export interface Payment {
  id: string;
  doctorId?: string | null;
  employeeId?: string | null;
  orderId?: string | null;
  serialNumber?: string | null;
  patientName?: string | null;
  amount: number;
  type: TransactionType;
  status: PaymentStatus;
  description?: string | null;
  paidAt?: Date | null;
  paymentMethod?: PaymentMethod | null;
  referenceNumber?: string | null;
  deliveryNote?: string | null;
  createdAt: Date;
}

export interface AttendanceDeviceMeta {
  browser: string;
  os: string;
  deviceType: string;
  userAgent: string;
  screenSize: string;
  timezone: string;
}

export interface AttendanceLocationMeta {
  latitude?: number;
  longitude?: number;
  accuracy?: number;
  deviceInfo?: string;
  address?: string;
  device?: AttendanceDeviceMeta;
  trustedDeviceId?: string | null;
  ipAddress?: string | null;
}

export type AttendanceCheckInMeta = AttendanceLocationMeta;

export interface AttendanceRecord {
  id: string;
  userId: string;
  checkIn: Date;
  checkOut?: Date | null;
  method: AttendanceMethod;
  trustedDeviceId?: string | null;
  ipAddress?: string | null;
  nfcTagId?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  checkInLatitude?: number | null;
  checkInLongitude?: number | null;
  checkInAccuracy?: number | null;
  checkInAddress?: string | null;
  checkOutLatitude?: number | null;
  checkOutLongitude?: number | null;
  checkOutAccuracy?: number | null;
  checkOutAddress?: string | null;
  checkInAddressCountry?: string | null;
  checkInAddressCity?: string | null;
  checkInAddressStreet?: string | null;
  checkInAddressHouseNumber?: string | null;
  checkOutAddressCountry?: string | null;
  checkOutAddressCity?: string | null;
  checkOutAddressStreet?: string | null;
  checkOutAddressHouseNumber?: string | null;
  checkInDeviceBrowser?: string | null;
  checkInDeviceOs?: string | null;
  checkInDeviceType?: string | null;
  checkInUserAgent?: string | null;
  checkInScreenSize?: string | null;
  checkInTimezone?: string | null;
  checkOutDeviceBrowser?: string | null;
  checkOutDeviceOs?: string | null;
  checkOutDeviceType?: string | null;
  checkOutUserAgent?: string | null;
  checkOutScreenSize?: string | null;
  checkOutTimezone?: string | null;
  deviceInfo?: string | null;
  notes?: string | null;
  createdAt: Date;
}

export interface OrderWithRelations extends Order {
  doctor: Doctor | null;
  patient: Patient;
  assignedDesigner?: User | null;
  processingEmployee?: User | null;
  finishEmployee?: User | null;
  files: OrderFile[];
  statusHistory: OrderStatusHistory[];
  shipment?: Shipment | null;
  /** Primary / first selected splint (legacy). */
  splintType?: SplintType | null;
  /** All selected splint types resolved for display. */
  splintTypes?: SplintType[];
  productionSelections?: OrderProductionSelection[];
}

export interface CreateOrderInput {
  doctorId?: string;
  doctorName?: string;
  patientName?: string;
  patientIdNumber?: string | null;
  patientAge?: number;
  patientGender?: Gender;
  shade?: string;
  materials?: MaterialType[];
  workTypes?: WorkType[];
  selectedTeeth?: number[];
  bridgeGroups?: number[][];
  splintTypeIds?: string[];
  /** @deprecated Prefer splintTypeIds — still accepted for older clients. */
  splintTypeId?: string | null;
  description?: string;
  completionDate?: Date;
  totalPrice?: number;
  priceLines?: OrderPriceLine[];
  priceUnit?: number | null;
  priceQuantity?: number | null;
  calculatedPrice?: number | null;
  priceManuallyEdited?: boolean;
  pricingMode?: PricingMode;
  allInXType?: string | null;
  pricePerJaw?: number | null;
  jawCount?: number | null;
  otherWorkKind?: OtherWorkKind | null;
  otherWorkNotes?: string | null;
  doctorParts?: { partId: string; quantity: number }[];
}

export interface UpdateOrderInput {
  orderId: string;
  doctorId?: string;
  doctorName?: string;
  patientName?: string;
  patientIdNumber?: string | null;
  patientAge?: number | null;
  patientGender?: Gender | null;
  shade?: string | null;
  materials?: MaterialType[];
  workTypes?: WorkType[];
  selectedTeeth?: number[];
  bridgeGroups?: number[][];
  splintTypeIds?: string[];
  /** @deprecated Prefer splintTypeIds — still accepted for older clients. */
  splintTypeId?: string | null;
  description?: string | null;
  completionDate?: Date | null;
  totalPrice?: number | null;
  priceLines?: OrderPriceLine[];
  priceUnit?: number | null;
  priceQuantity?: number | null;
  calculatedPrice?: number | null;
  priceManuallyEdited?: boolean;
  pricingMode?: PricingMode;
  allInXType?: string | null;
  pricePerJaw?: number | null;
  jawCount?: number | null;
  otherWorkKind?: OtherWorkKind | null;
  otherWorkNotes?: string | null;
  notes?: string | null;
  doctorParts?: { partId: string; quantity: number }[];
}

export interface UpdateOrderStatusInput {
  orderId: string;
  status: OrderStatus;
  changedBy: string;
  notes?: string;
  assignedDesignerId?: string;
  processingEmployeeId?: string;
  finishEmployeeId?: string;
}

export interface CompleteStageInput {
  orderId: string;
  stage: OrderStatus;
  completedBy: string;
}

export interface UndoStageInput {
  orderId: string;
  stage: OrderStatus;
  undoneBy: string;
}

export interface DateRange {
  from: Date | null;
  to: Date | null;
}
