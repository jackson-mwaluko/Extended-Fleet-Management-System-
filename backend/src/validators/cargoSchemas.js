import { z } from 'zod';

const id = z.string().min(1);
const containerSize = z.enum(['C20', 'C40', 'LOOSE']);
const direction = z.enum(['NB', 'SB']);
const dateStr = z.union([z.string().datetime(), z.string().regex(/^\d{4}-\d{2}-\d{2}/)]);

export const cargoListQuerySchema = {
  query: z.object({
    page: z.coerce.number().int().min(1).optional().default(1),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
    dateFrom: dateStr.optional(),
    dateTo: dateStr.optional(),
    clientId: id.optional(),
    cargoTypeId: id.optional(),
    direction: direction.optional(),
    loadingLocationId: id.optional(),
    destinationLocationId: id.optional(),
    vehicleId: id.optional(),
    trailerId: id.optional(),
    driverId: id.optional(),
    status: z.string().optional(),
    subContractor: z.string().optional(),
    shipmentNumber: z.string().optional(),
    truckNumber: z.string().trim().optional(),
    loadingPoint: z.string().trim().optional(),
    offloadingPoint: z.string().trim().optional(),
    awaitingOffload: z.enum(['true', 'false']).optional(),
    projectNumber: z.string().optional(),
    reviewRequired: z.enum(['true', 'false']).optional(),
    search: z.string().trim().optional(),
  }),
};

// Revenue currency: a 3-letter code (USD, TZS…); blank keeps the trip's own.
const currency = z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter code such as USD or TZS').optional().nullable().or(z.literal(''));

// A rate entered while recording loading/offloading (and its currency).
const rateFields = {
  rate: z.coerce.number().positive().optional().nullable(),
  // PER_TON: rate × tonnes; PER_CONTAINER on loose cargo: flat amount per truck.
  rateBasis: z.enum(['PER_TON', 'PER_CONTAINER', 'PER_TRIP', 'PER_KM']).optional().nullable(),
  currency,
  rateOverrideReason: z.string().trim().optional().nullable(),
};

export const allocateCargoSchema = {
  body: z.object({
    companyId: id,
    clientId: id,
    cargoTypeId: id,
    loadingLocationId: id,
    destinationLocationId: id,
    // The route picked on the form: the shipment takes its distance, stops, overstay and stage days.
    routeId: id.optional().nullable(),
    // Typed by the TC (the number in the other system); blank = numbered automatically.
    shipmentNumber: z.string().trim().max(40).optional().nullable(),
    vehicleId: id,
    trailerId: id,
    driverId: id,
    containerSize,
    containerNumber: z.string().trim().optional().nullable(),
    direction: direction.optional(),
    projectNumber: z.string().trim().optional().nullable(),
    subContractor: z.string().trim().optional().nullable(),
    comment: z.string().trim().optional().nullable(),
    allocationDate: dateStr.optional(),
    rate: z.coerce.number().positive().optional(),
    currency,
    rateOverrideReason: z.string().trim().optional().nullable(),
    driverOverrideReason: z.string().trim().optional().nullable(),
    loadingPointSnapshot: z.string().trim().optional().nullable(),
    offloadingPointSnapshot: z.string().trim().optional().nullable(),
  }),
};

export const patchCargoSchema = {
  body: z.object({
    projectNumber: z.string().trim().optional().nullable(),
    // The client's shipment / order number, used to track the load.
    referenceNumber: z.string().trim().max(80).optional().nullable(),
    // The shipment number, typed to match the company's other system.
    shipmentNumber: z.string().trim().min(1).max(40).optional(),
    subContractor: z.string().trim().optional().nullable(),
    comment: z.string().trim().optional().nullable(),
    driverId: id.optional(),
    reason: z.string().trim().min(1).optional(),
  }),
};

export const clientSchema = {
  body: z.object({
    companyId: id,
    name: z.string().trim().min(1),
    code: z.string().trim().optional().nullable(),
    phone: z.string().trim().optional().nullable(),
    email: z.union([z.string().trim().email(), z.literal('')]).optional().nullable(),
  }),
};

export const patchClientSchema = {
  body: z.object({
    name: z.string().trim().min(1).optional(),
    code: z.string().trim().optional().nullable(),
    phone: z.string().trim().optional().nullable(),
    email: z.union([z.string().trim().email(), z.literal('')]).optional().nullable(),
  }),
};

export const loadCargoSchema = {
  body: z.object({
    loadingDate: dateStr.optional(),
    actualTonnage: z.coerce.number().positive(),
    sealNumber: z.string().trim().optional().nullable(),
    loadingDocKey: z.string().trim().optional().nullable(),
    remarks: z.string().trim().optional().nullable(),
    ...rateFields,
  }),
};

export const transitCargoSchema = {
  body: z.object({ reason: z.string().trim().optional().nullable() }),
};

export const offloadCargoSchema = {
  body: z.object({
    offloadedDate: dateStr.optional(),
    offloadingLocationId: id.optional(),
    deliveredTonnage: z.coerce.number().positive(),
    podKey: z.string().trim().optional().nullable(),
    remarks: z.string().trim().optional().nullable(),
    ...rateFields,
  }),
};

export const detentionCargoSchema = {
  body: z.object({
    detentionDays: z.coerce.number().min(0),
    ratePerDay: z.coerce.number().min(0),
    discountPercent: z.coerce.number().min(0).max(100).optional().default(0),
    remarks: z.string().trim().optional().nullable(),
  }),
};

export const cancelCargoSchema = {
  body: z.object({ reason: z.string().trim().min(1) }),
};

export const closeCargoSchema = {
  body: z.object({ reason: z.string().trim().optional().nullable() }),
};

export const podCargoSchema = {
  body: z.object({ podKey: z.string().trim().optional().nullable() }),
};

export const cargoTypeSchema = {
  body: z.object({
    companyId: id,
    name: z.string().trim().min(1),
    code: z.string().trim().optional().nullable(),
    description: z.string().trim().optional().nullable(),
    isActive: z.boolean().optional(),
  }),
};

export const patchCargoTypeSchema = {
  body: z.object({
    name: z.string().trim().min(1).optional(),
    code: z.string().trim().optional().nullable(),
    description: z.string().trim().optional().nullable(),
  }),
};

export const locationSchema = {
  body: z.object({
    companyId: id,
    name: z.string().trim().min(1),
    country: z.string().trim().optional().nullable(),
    type: z.enum(['LOADING_POINT', 'OFFLOADING_POINT', 'BOTH']).optional(),
    isActive: z.boolean().optional(),
  }),
};

export const patchLocationSchema = {
  body: z.object({
    name: z.string().trim().min(1).optional(),
    country: z.string().trim().optional().nullable(),
    type: z.enum(['LOADING_POINT', 'OFFLOADING_POINT', 'BOTH']).optional(),
  }),
};

export const cargoRateSchema = {
  body: z.object({
    companyId: id,
    clientId: id,
    cargoTypeId: id,
    loadingLocationId: id,
    destinationLocationId: id,
    containerSize,
    rate: z.coerce.number().positive(),
    rateBasis: z.enum(['PER_TON', 'PER_CONTAINER', 'PER_TRIP', 'PER_KM']),
    currency: z.string().trim().length(3).optional().default('USD'),
    effectiveFrom: dateStr,
    effectiveTo: dateStr.optional().nullable(),
    priority: z.coerce.number().int().optional().default(0),
    minimumCharge: z.coerce.number().positive().optional().nullable(),
    changeReason: z.string().trim().max(500).optional().nullable(),
    isActive: z.boolean().optional().default(true),
  }),
};

export const patchCargoRateSchema = {
  body: z.object({
    clientId: id.optional(),
    cargoTypeId: id.optional(),
    loadingLocationId: id.optional(),
    destinationLocationId: id.optional(),
    containerSize: containerSize.optional(),
    rate: z.coerce.number().positive().optional(),
    rateBasis: z.enum(['PER_TON', 'PER_CONTAINER', 'PER_TRIP', 'PER_KM']).optional(),
    currency: z.string().trim().length(3).optional(),
    effectiveFrom: dateStr.optional(),
    effectiveTo: dateStr.optional().nullable(),
    priority: z.coerce.number().int().optional(),
    minimumCharge: z.coerce.number().positive().optional().nullable(),
    changeReason: z.string().trim().max(500).optional().nullable(),
  }),
};

export const clientAliasSchema = {
  body: z.object({
    companyId: id,
    clientId: id,
    alias: z.string().trim().min(1),
    sourceValue: z.string().trim().optional().nullable(),
  }),
};

export const patchClientAliasSchema = {
  body: z.object({
    clientId: id.optional(),
    alias: z.string().trim().min(1).optional(),
    sourceValue: z.string().trim().optional().nullable(),
  }),
};

export const cargoSettingsSchema = {
  body: z.object({
    defaultCurrency: z.string().trim().length(3).optional(),
    varianceTonnageThreshold: z.coerce.number().min(0).optional(),
    variancePercentThreshold: z.coerce.number().min(0).optional(),
    transitWarningDays: z.coerce.number().int().min(1).optional(),
    monthlyBudget: z.coerce.number().min(0).optional().nullable(),
  }),
};
