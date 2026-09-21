import asyncHandler from '../../utils/asyncHandler.js';
import ApiError from '../../utils/ApiError.js';
import { storeFile } from '../../services/storage.service.js';

export const uploadFleetDocument = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Select a file to upload');
  const { url, key } = await storeFile({ mediaType: 'fleet-document', buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype });
  res.status(201).json({ success: true, data: { key, url, fileName: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size } });
});

// Traffic fine evidence (photo of the ticket, weighbridge slip, etc.) stored in
// the dedicated "fine-evidence" bucket. Images or PDFs only.
export const uploadFineEvidence = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Select a file to upload');
  if (!/^(image\/|application\/pdf)/i.test(req.file.mimetype || '')) throw ApiError.badRequest('Evidence must be an image or PDF');
  const { url, key } = await storeFile({ mediaType: 'fine-evidence', buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype });
  res.status(201).json({ success: true, data: { key, url, fileName: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size } });
});

// Truck / trailer photo upload — stored in the dedicated "truck-image" bucket so
// vehicle imagery is kept apart from operational documents. The returned public
// URL is saved on the vehicle/trailer record and shown on the public QR page.
export const uploadVehiclePhoto = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Select a photo to upload');
  if (!/^image\//i.test(req.file.mimetype || '')) throw ApiError.badRequest('Truck photo must be an image (PNG, JPG or WEBP)');
  const { url, key } = await storeFile({ mediaType: 'truck-image', buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype });
  res.status(201).json({ success: true, data: { key, url, fileName: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size } });
});

// Driver operational profile photo. This is separate from the HR employee photo:
// Fleet may use it on My Truck/My Fleet, while the HR master record remains authoritative.
export const uploadDriverPhoto = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Select a driver photo to upload');
  if (!/^image\//i.test(req.file.mimetype || '')) throw ApiError.badRequest('Driver photo must be an image (PNG, JPG or WEBP)');
  const { url, key } = await storeFile({ mediaType: 'driver-image', buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype });
  res.status(201).json({ success: true, data: { key, url, fileName: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size } });
});

// Public QR emergency evidence — no auth; token must match an active QR record.
export const uploadPublicEmergencyPhoto = asyncHandler(async (req, res) => {
  if (!req.file) throw ApiError.badRequest('Select a photo to upload');
  if (!/^image\//i.test(req.file.mimetype || '')) throw ApiError.badRequest('Photo must be an image (PNG, JPG or WEBP)');
  const { url, key } = await storeFile({ mediaType: 'fine-evidence', buffer: req.file.buffer, originalName: req.file.originalname, mimeType: req.file.mimetype });
  res.status(201).json({ success: true, data: { key, url, fileName: req.file.originalname, mimeType: req.file.mimetype, size: req.file.size } });
});
