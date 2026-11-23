/*
 * The compliance documents of one truck, trailer or driver, for the pages a TC,
 * a manager or the driver uses (Truck 360, Driver 360). The server lets each of
 * them see what is theirs; Compliance sees everything. Hidden when not allowed.
 */
import { useCallback, useEffect, useState } from 'react';
import { Box, Skeleton } from '@mui/material';
import { api } from '../../api/client.js';
import { useFleetPermissions } from '../../utils/fleetPermissions.js';
import ComplianceDocumentFiles from './ComplianceDocumentFiles.jsx';

export default function AssetComplianceDocs({ ownerType, id, title, sx }) {
  const { can } = useFleetPermissions();
  const [data, setData] = useState(undefined); // undefined loading · null not allowed / failed
  const load = useCallback(() => {
    if (!id) return undefined;
    let live = true;
    Promise.resolve(api.get(`/fleet/compliance/assets/${ownerType}/${id}`, { _silent: true }))
      .then((r) => { if (live) setData(r?.data?.data || null); })
      .catch(() => { if (live) setData(null); });
    return () => { live = false; };
  }, [ownerType, id]);
  useEffect(() => load(), [load]);
  if (data === null) return null;
  const manage = can('fleet.compliance.manage');
  return (
    <Box sx={{ p: 2, borderRadius: '18px', border: '1px solid', borderColor: 'divider', bgcolor: 'background.paper', ...sx }}>
      {data === undefined
        ? <Skeleton variant="rounded" height={120} />
        : (
          <ComplianceDocumentFiles
            items={data.items || []} history={data.history || []} subject={data.asset?.registrationNumber || data.asset?.name}
            canUpload={manage} onChanged={load} heading={title}
          />
        )}
    </Box>
  );
}
