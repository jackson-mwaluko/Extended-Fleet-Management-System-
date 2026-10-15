const dateCell = (value) => (value ? new Date(value).toLocaleDateString('en-GB') : '—');
const numCell = (value) => (value == null || value === '' ? '—' : Number(value).toLocaleString(undefined, { maximumFractionDigits: 2 }));

export const LOADING_REGISTER_COLUMNS = [
  { field: 'truck', headerName: 'TRUCK', width: 110 },
  { field: 'trailer', headerName: 'TRAILER', width: 110 },
  { field: 'driverName', headerName: 'DRIVER NAME', width: 140 },
  { field: 'clientName', headerName: 'CLIENT NAME', width: 140 },
  { field: 'route', headerName: 'ROUTE', minWidth: 160, flex: 1 },
  { field: 'direction', headerName: 'DIRECTION', width: 90 },
  { field: 'loadingPoint', headerName: 'LOADING POINT', width: 130 },
  { field: 'destination', headerName: 'DESTINATION', width: 130 },
  { field: 'cargoDescription', headerName: 'CARGO DESCRIPTION', width: 130 },
  { field: 'containerNumber', headerName: 'CONTAINER NUMBER', width: 130 },
  { field: 'containerSize', headerName: 'CONTAINER SIZE', width: 120 },
  { field: 'allocationDate', headerName: 'ALLOCATION DATE', width: 120, valueFormatter: dateCell },
  { field: 'loadingDate', headerName: 'LOADING DATE', width: 120, valueFormatter: dateCell },
  { field: 'rate', headerName: 'RATE ($)', width: 100, valueFormatter: numCell },
  { field: 'tonnage', headerName: 'TONNAGE', width: 100, valueFormatter: numCell },
  { field: 'revenue', headerName: 'REVENUE ($)', width: 110, valueFormatter: numCell },
  { field: 'subContractor', headerName: 'SUB-CON', width: 100 },
  { field: 'comment', headerName: 'COMMENT', minWidth: 120, flex: 0.6 },
];

export const OFFLOADING_REGISTER_COLUMNS = [
  { field: 'truck', headerName: 'Horse No. (Truck)', width: 120 },
  { field: 'trailer', headerName: 'Trailer No.', width: 110 },
  { field: 'driverName', headerName: 'Driver Name', width: 130 },
  { field: 'clientName', headerName: 'Client', width: 120 },
  { field: 'cargoDescription', headerName: 'Cargo Description', width: 130 },
  { field: 'loadingPoint', headerName: 'Loading Point', width: 130 },
  { field: 'offloadingPoint', headerName: 'Offloading Point / Destination', minWidth: 160, flex: 1 },
  { field: 'direction', headerName: 'Direction', width: 90 },
  { field: 'offloadedDate', headerName: 'Offloaded Date', width: 120, valueFormatter: dateCell },
  { field: 'tonnage', headerName: 'Capacity / Tonnage', width: 130, valueFormatter: numCell },
  { field: 'rate', headerName: 'Rate / PMT', width: 100, valueFormatter: numCell },
  { field: 'revenue', headerName: 'Delivered – Actual Revenue', width: 170, valueFormatter: numCell },
];
