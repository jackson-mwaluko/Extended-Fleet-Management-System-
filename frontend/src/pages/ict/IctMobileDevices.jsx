import { Box } from '@mui/material';
import { PageHeader } from '../../components/common/ui.jsx';
import MobileDevices from '../MobileDevices.jsx';

/** ICT's view of the mobile app register (the same list the Activity Log shows auditors). */
export default function IctMobileDevices() {
  return (
    <Box>
      <PageHeader title="Mobile Devices" subtitle="Every phone the mobile app is installed and signed in on: what it is, who uses it and when." />
      <MobileDevices />
    </Box>
  );
}
