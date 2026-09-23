import { z } from 'zod';
import ApiError from '../../utils/ApiError.js';

const optionalNumber = (schema) => z.preprocess((v) => v === '' || v == null ? null : v, schema.nullable());
const stopsSchema = z.array(z.object({
  locationName: z.string().trim().min(1).max(200),
  type: z.enum(['REST', 'PARKING', 'OVERNIGHT']).default('REST'),
  dayNumber: optionalNumber(z.coerce.number().int().min(1).max(365)),
  distanceFromOriginKm: optionalNumber(z.coerce.number().min(0).max(100000)),
  country: z.string().trim().max(100).default(''),
  notes: z.string().trim().max(2000).default(''),
})).max(100);

export function parseRouteRestStops(value) {
  const result = stopsSchema.safeParse(value);
  if (!result.success) throw ApiError.badRequest('Rest stops need a location, valid stop type, positive day number and non-negative distance');
  return result.data;
}
